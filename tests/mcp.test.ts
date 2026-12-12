import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const BIN = fileURLToPath(new URL("../dist/bin.js", import.meta.url));
const PROTOCOL_VERSION = "2024-11-05";

interface JsonRpcMessage {
  jsonrpc: string;
  id?: number | string | null;
  method?: string;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

let home = "";
let child: ChildProcess | null = null;
let pending = "";
let stderrBuf = "";
const stdoutLines: string[] = [];
let initResponse: JsonRpcMessage;

function send(message: unknown): void {
  if (!child || !child.stdin) throw new Error("MCP server process is not running");
  child.stdin.write(`${JSON.stringify(message)}\n`);
}

async function waitForResponse(id: number, timeoutMs = 20_000): Promise<JsonRpcMessage> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const line of stdoutLines) {
      let parsed: JsonRpcMessage;
      try {
        parsed = JSON.parse(line) as JsonRpcMessage;
      } catch {
        continue;
      }
      if (parsed.id === id) return parsed;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(
    `Timed out waiting for JSON-RPC response id=${id}.\nstdout=${JSON.stringify(stdoutLines)}\nstderr=${stderrBuf}`,
  );
}

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), "gemweb-test-mcp-"));
  const env: Record<string, string | undefined> = {
    ...process.env,
    GEMWEB_HOME: home,
    GEMWEB_DISABLE_WATCHDOG: "1",
  };
  delete env.GEMWEB_PROFILE;

  child = spawn(process.execPath, [BIN, "mcp"], {
    env: env as NodeJS.ProcessEnv,
    stdio: ["pipe", "pipe", "pipe"],
  });

  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => {
    pending += chunk;
    let idx = pending.indexOf("\n");
    while (idx !== -1) {
      const line = pending.slice(0, idx).trim();
      pending = pending.slice(idx + 1);
      if (line) stdoutLines.push(line);
      idx = pending.indexOf("\n");
    }
  });

  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => {
    stderrBuf += chunk;
  });

  send({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "test", version: "1.0.0" },
    },
  });
  initResponse = await waitForResponse(1);

  send({ jsonrpc: "2.0", method: "notifications/initialized" });
  // Give the server a moment to consume the notification before the next request.
  await new Promise((resolve) => setTimeout(resolve, 250));
}, 60_000);

afterAll(async () => {
  const proc = child;
  child = null;
  if (proc) {
    try {
      proc.stdin?.end();
    } catch {
      // Ignore already-closed stdin
    }
    const exited = new Promise<void>((resolve) => proc.once("exit", () => resolve()));
    proc.kill("SIGKILL");
    await Promise.race([exited, new Promise<void>((resolve) => setTimeout(resolve, 2000))]);
  }
  if (home) {
    rmSync(home, { recursive: true, force: true });
    home = "";
  }
});

describe("gemweb stdio MCP server", () => {
  it("completes the JSON-RPC 2.0 initialize handshake", () => {
    expect(initResponse.jsonrpc).toBe("2.0");
    expect(initResponse.id).toBe(1);
    expect(initResponse.error).toBeUndefined();

    const result = initResponse.result!;
    expect(result.protocolVersion).toBe(PROTOCOL_VERSION);
    expect((result.serverInfo as { name: string }).name).toBe("gemweb");
    expect(typeof (result.serverInfo as { version: string }).version).toBe("string");
    expect(result.capabilities).toBeDefined();
    expect((result.capabilities as { tools?: unknown }).tools).toBeDefined();
  });

  it("lists all 5 tools with Zod-derived object input schemas", async () => {
    send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    const response = await waitForResponse(2);
    expect(response.error).toBeUndefined();

    const tools = response.result!.tools as Array<{
      name: string;
      description: string;
      inputSchema: {
        type: string;
        properties: Record<string, { description?: string; type?: string; enum?: string[] }>;
        required?: string[];
      };
    }>;

    expect(Array.isArray(tools)).toBe(true);
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "gemweb_chat",
      "gemweb_image",
      "gemweb_limits",
      "gemweb_music",
      "gemweb_profiles",
    ]);

    for (const tool of tools) {
      expect(typeof tool.description, `${tool.name}.description`).toBe("string");
      expect(tool.description.length, `${tool.name}.description`).toBeGreaterThan(0);
      expect(tool.inputSchema.type, `${tool.name}.inputSchema.type`).toBe("object");
      expect(typeof tool.inputSchema.properties, `${tool.name}.properties`).toBe("object");
      const propertyNames = Object.keys(tool.inputSchema.properties);
      expect(propertyNames.length, `${tool.name}.properties`).toBeGreaterThan(0);
      for (const name of propertyNames) {
        const property = tool.inputSchema.properties[name]!;
        expect(typeof property.description, `${tool.name}.${name}.description`).toBe("string");
        expect((property.description ?? "").length, `${tool.name}.${name}.description`).toBeGreaterThan(
          0,
        );
      }
    }

    const byName = new Map(tools.map((tool) => [tool.name, tool]));

    const image = byName.get("gemweb_image")!;
    expect(image.inputSchema.required).toContain("prompt");
    expect(image.inputSchema.properties.model!.type).toBe("string");
    expect(image.inputSchema.properties.thinking!.enum).toEqual(["low", "medium", "high"]);
    expect(image.inputSchema.properties.ref!.type).toBe("array");

    const music = byName.get("gemweb_music")!;
    expect(music.inputSchema.required).toContain("out");
    expect(music.inputSchema.properties.length!.enum).toEqual(["short", "standard"]);

    const chat = byName.get("gemweb_chat")!;
    expect(chat.inputSchema.required).toContain("prompt");

    const limits = byName.get("gemweb_limits")!;
    expect(limits.inputSchema.properties.all!.type).toBe("boolean");

    const profiles = byName.get("gemweb_profiles")!;
    expect(profiles.inputSchema.required).toContain("action");
    expect(profiles.inputSchema.properties.action!.enum).toEqual(["list", "status", "use"]);
  });

  it("calls gemweb_profiles list and returns a JSON payload", async () => {
    send({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "gemweb_profiles", arguments: { action: "list" } },
    });
    const response = await waitForResponse(3);
    expect(response.error).toBeUndefined();

    const result = response.result as {
      isError?: boolean;
      content: Array<{ type: string; text: string }>;
    };
    expect(result.isError).not.toBe(true);
    expect(Array.isArray(result.content)).toBe(true);
    expect(result.content[0]!.type).toBe("text");

    const payload = JSON.parse(result.content[0]!.text) as {
      ok: boolean;
      activeProfile: string;
      profiles: unknown[];
    };
    expect(payload.ok).toBe(true);
    expect(Array.isArray(payload.profiles)).toBe(true);
    expect(payload.activeProfile).toBe("default");
  });

  it("surfaces tool errors as isError payloads instead of protocol errors", async () => {
    send({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "gemweb_profiles", arguments: { action: "use" } },
    });
    const response = await waitForResponse(4);
    expect(response.error).toBeUndefined();

    const result = response.result as {
      isError?: boolean;
      content: Array<{ type: string; text: string }>;
    };
    expect(result.isError).toBe(true);
    const payload = JSON.parse(result.content[0]!.text) as {
      ok: boolean;
      code: string;
      exitCode: number;
      error: string;
    };
    expect(payload.ok).toBe(false);
    expect(payload.code).toBe("VALIDATION_ERROR");
    expect(payload.exitCode).toBe(5);
    expect(payload.error).toContain("profile");
  });

  it("emits only valid JSON-RPC messages on stdout (no stray logs)", async () => {
    // Allow any late output to land before the audit.
    await new Promise((resolve) => setTimeout(resolve, 250));

    expect(stdoutLines.length).toBeGreaterThanOrEqual(4);
    const messages = stdoutLines.map((line) => JSON.parse(line) as JsonRpcMessage);
    for (const message of messages) {
      expect(message.jsonrpc).toBe("2.0");
      expect("id" in message || "method" in message).toBe(true);
      expect("result" in message || "error" in message || "method" in message).toBe(true);
    }
    // No partial/unterminated trailing output.
    expect(pending.trim()).toBe("");
    // The server must still be running.
    expect(child?.exitCode).toBeNull();
    expect(child?.signalCode).toBeNull();
  });
});
