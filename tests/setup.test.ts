import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ValidationError } from "../src/errors.js";
import {
  inspectJsonMcpServer,
  inspectTomlMcpServer,
  listSetupClients,
  parseSetupTargets,
  removeJsonMcpServer,
  removeTomlMcpServer,
  resolveMcpServerEntry,
  setupAddClients,
  setupRemoveClients,
  upsertJsonMcpServer,
  upsertTomlMcpServer,
} from "../src/services/setup.js";

const BIN = fileURLToPath(new URL("../dist/bin.js", import.meta.url));

let fakeHome = "";
let fakeGemwebHome = "";
let fakeCwd = "";

beforeEach(() => {
  fakeHome = mkdtempSync(join(tmpdir(), "gemweb-setup-home-"));
  fakeGemwebHome = mkdtempSync(join(tmpdir(), "gemweb-setup-data-"));
  fakeCwd = mkdtempSync(join(tmpdir(), "gemweb-setup-cwd-"));
});

afterEach(() => {
  for (const dir of [fakeHome, fakeGemwebHome, fakeCwd]) {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
  fakeHome = "";
  fakeGemwebHome = "";
  fakeCwd = "";
});

function runCliWithFakeHome(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const env: Record<string, string | undefined> = {
    ...process.env,
    HOME: fakeHome,
    USERPROFILE: fakeHome,
    XDG_CONFIG_HOME: join(fakeHome, ".config"),
    APPDATA: join(fakeHome, "AppData", "Roaming"),
    GEMWEB_HOME: fakeGemwebHome,
    GEMWEB_DISABLE_WATCHDOG: "1",
  };
  delete env.GEMWEB_PROFILE;

  const res = spawnSync(process.execPath, [BIN, ...args], {
    env: env as NodeJS.ProcessEnv,
    cwd: fakeCwd,
    encoding: "utf8",
    timeout: 60_000,
  });

  return {
    status: res.status,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

describe("parseSetupTargets", () => {
  it("parses `all`, aliases, and comma-separated lists with deduplication", () => {
    expect(parseSetupTargets("all").all).toBe(true);
    expect(parseSetupTargets("claude-code")).toEqual({ all: false, clients: ["claude"] });
    expect(parseSetupTargets("agy")).toEqual({ all: false, clients: ["antigravity"] });
    expect(parseSetupTargets("cursor, claude-code, cursor, agy")).toEqual({
      all: false,
      clients: ["cursor", "claude", "antigravity"],
    });
  });

  it("rejects empty or unknown targets with ValidationError", () => {
    expect(() => parseSetupTargets("   ")).toThrow(ValidationError);
    expect(() => parseSetupTargets("vscode-magic")).toThrow(ValidationError);
  });
});

describe("resolveMcpServerEntry", () => {
  it("prioritizes --npx, custom --command, PATH gemweb, local bin, and npx fallback", async () => {
    expect(await resolveMcpServerEntry({ useNpx: true })).toEqual({
      command: "npx",
      args: ["-y", "gemweb", "mcp"],
    });
    expect(await resolveMcpServerEntry({ command: "/usr/local/bin/gemweb" })).toEqual({
      command: "/usr/local/bin/gemweb",
      args: ["mcp"],
    });
    expect(await resolveMcpServerEntry({ hasGemwebOnPath: true })).toEqual({
      command: "gemweb",
      args: ["mcp"],
    });
    expect(
      await resolveMcpServerEntry({
        hasGemwebOnPath: false,
        binPath: BIN,
      }),
    ).toEqual({
      command: process.execPath,
      args: [BIN, "mcp"],
    });
    expect(
      await resolveMcpServerEntry({
        hasGemwebOnPath: false,
        binPath: "/tmp/_npx/123/node_modules/gemweb/dist/bin.js",
      }),
    ).toEqual({
      command: "npx",
      args: ["-y", "gemweb", "mcp"],
    });
  });
});

describe("JSON setup config helpers", () => {
  const samplePath = "/tmp/fake-mcp.json";
  const entry = { command: "npx", args: ["-y", "gemweb", "mcp"] };

  it("upserts cleanly into empty or existing config while preserving keys and being idempotent", () => {
    const initial = JSON.stringify(
      {
        theme: "dark",
        mcpServers: {
          other: { command: "other-bin", args: ["serve"] },
          gemweb: { command: "old-gemweb", args: ["mcp"], env: { FOO: "bar" } },
        },
      },
      null,
      2,
    );

    const first = upsertJsonMcpServer(initial, entry, samplePath);
    expect(first.changed).toBe(true);
    const parsed = JSON.parse(first.content) as Record<string, unknown>;
    expect(parsed.theme).toBe("dark");
    expect((parsed.mcpServers as Record<string, unknown>).other).toEqual({
      command: "other-bin",
      args: ["serve"],
    });
    expect((parsed.mcpServers as Record<string, unknown>).gemweb).toEqual({
      command: "npx",
      args: ["-y", "gemweb", "mcp"],
      env: { FOO: "bar" },
    });

    const second = upsertJsonMcpServer(first.content, entry, samplePath);
    expect(second.changed).toBe(false);
    expect(inspectJsonMcpServer(first.content, samplePath)).toEqual({
      configured: true,
      command: "npx",
    });
  });

  it("throws ValidationError on malformed JSON without silently overwriting", () => {
    expect(() => upsertJsonMcpServer("{ invalid json", entry, samplePath)).toThrow(ValidationError);
    expect(() => inspectJsonMcpServer("[1, 2, 3]", samplePath)).toThrow(ValidationError);
  });

  it("removes only gemweb and preserves sibling mcpServers", () => {
    const raw = JSON.stringify(
      {
        mcpServers: {
          keep: { command: "keep-mcp", args: [] },
          gemweb: { command: "gemweb", args: ["mcp"] },
        },
      },
      null,
      2,
    );
    const res = removeJsonMcpServer(raw, samplePath);
    expect(res.removed).toBe(true);
    expect(inspectJsonMcpServer(res.content, samplePath)).toEqual({ configured: false });
    const parsed = JSON.parse(res.content) as { mcpServers: Record<string, unknown> };
    expect(parsed.mcpServers.keep).toEqual({ command: "keep-mcp", args: [] });

    const noop = removeJsonMcpServer(res.content, samplePath);
    expect(noop.removed).toBe(false);
  });
});

describe("TOML setup config helpers (Codex)", () => {
  const entry = { command: "gemweb", args: ["mcp"] };

  it("appends, updates multi-line args, preserves comments and nested env, and is idempotent", () => {
    const existing = [
      "# Top comment",
      'model = "gpt-5"',
      "",
      "[mcp_servers.other]",
      'command = "other"',
      'args = ["serve"]',
      "",
      '[mcp_servers."gemweb"] # existing quoted table',
      'command = "old-bin"',
      "args = [",
      '  "old-arg",',
      "]",
      "startup_timeout_sec = 20",
      "",
      "[mcp_servers.gemweb.env]",
      'GEMWEB_PROFILE = "work"',
      "",
    ].join("\n");

    const updated = upsertTomlMcpServer(existing, entry);
    expect(updated.changed).toBe(true);
    expect(updated.content).toContain("# Top comment");
    expect(updated.content).toContain('[mcp_servers.other]\ncommand = "other"\nargs = ["serve"]');
    expect(updated.content).toContain('command = "gemweb"\nargs = ["mcp"]\nstartup_timeout_sec = 20');
    expect(updated.content).toContain('[mcp_servers.gemweb.env]\nGEMWEB_PROFILE = "work"');
    expect(inspectTomlMcpServer(updated.content)).toEqual({
      configured: true,
      command: "gemweb",
    });

    const again = upsertTomlMcpServer(updated.content, entry);
    expect(again.changed).toBe(false);
  });

  it("removes gemweb and nested gemweb.env while preserving sibling servers and header comments", () => {
    const raw = [
      "[mcp_servers.gemweb]",
      'command = "gemweb"',
      'args = ["mcp"]',
      "",
      "[mcp_servers.gemweb.env]",
      'FOO = "1"',
      "",
      "# Sibling server comment",
      "[mcp_servers.playwright]",
      'command = "npx"',
      'args = ["@playwright/mcp"]',
      "",
    ].join("\n");

    const removed = removeTomlMcpServer(raw);
    expect(removed.removed).toBe(true);
    expect(removed.content).not.toContain("mcp_servers.gemweb");
    expect(removed.content).toContain("# Sibling server comment\n[mcp_servers.playwright]");
    expect(inspectTomlMcpServer(removed.content)).toEqual({ configured: false });

    const noop = removeTomlMcpServer(removed.content);
    expect(noop.removed).toBe(false);
  });
});

describe("setup service with isolated homeDir", () => {
  it("detects clients accurately across macOS/Linux paths and wires `all` without touching undetected apps", async () => {
    mkdirSync(join(fakeHome, ".claude"), { recursive: true });
    mkdirSync(join(fakeHome, ".codex"), { recursive: true });
    mkdirSync(join(fakeHome, ".gemini", "config"), { recursive: true });
    writeFileSync(join(fakeHome, ".codex", "config.toml"), 'model = "o3"\n', "utf8");

    const before = listSetupClients({ homeDir: fakeHome, platform: "darwin" });
    const byId = new Map(before.clients.map((c) => [c.id, c]));
    expect(byId.get("claude")?.detected).toBe(true);
    expect(byId.get("codex")?.detected).toBe(true);
    expect(byId.get("antigravity")?.detected).toBe(true);
    expect(byId.get("cursor")?.detected).toBe(false);
    expect(byId.get("windsurf")?.detected).toBe(false);
    expect(byId.get("claude-desktop")?.configPath).toBe(
      join(fakeHome, "Library", "Application Support", "Claude", "claude_desktop_config.json"),
    );

    const dry = await setupAddClients("all", {
      homeDir: fakeHome,
      platform: "darwin",
      useNpx: true,
      dryRun: true,
    });
    expect(dry.dryRun).toBe(true);
    expect(dry.configured.map((c) => c.client)).toEqual(["claude", "codex", "antigravity"]);
    expect(existsSync(join(fakeHome, ".claude.json"))).toBe(false);
    expect(existsSync(join(fakeHome, ".claude", "skills", "gemweb", "SKILL.md"))).toBe(false);

    const added = await setupAddClients("all", {
      homeDir: fakeHome,
      platform: "darwin",
      useNpx: true,
    });
    expect(added.dryRun).toBe(false);
    expect(added.configured.map((c) => c.client)).toEqual(["claude", "codex", "antigravity"]);
    expect(existsSync(join(fakeHome, ".claude.json"))).toBe(true);
    expect(existsSync(join(fakeHome, ".claude", "skills", "gemweb", "SKILL.md"))).toBe(true);
    expect(existsSync(join(fakeHome, ".codex", "skills", "gemweb", "SKILL.md"))).toBe(true);
    expect(existsSync(join(fakeHome, ".agents", "skills", "gemweb", "SKILL.md"))).toBe(true);
    expect(existsSync(join(fakeHome, ".cursor"))).toBe(false);

    const after = listSetupClients({ homeDir: fakeHome, platform: "darwin" });
    const afterById = new Map(after.clients.map((c) => [c.id, c]));
    expect(afterById.get("claude")?.configured).toBe(true);
    expect(afterById.get("claude")?.skillInstalled).toBe(true);
    expect(afterById.get("codex")?.configured).toBe(true);
    expect(afterById.get("antigravity")?.configured).toBe(true);

    const removed = setupRemoveClients("all", { homeDir: fakeHome, platform: "darwin" });
    expect(removed.results.filter((r) => r.removed).map((r) => r.client)).toEqual([
      "claude",
      "codex",
      "antigravity",
    ]);
    expect(readFileSync(join(fakeHome, ".codex", "config.toml"), "utf8")).toContain('model = "o3"');
  });

  it("supports explicit client with --no-skill and Linux XDG config path", async () => {
    const res = await setupAddClients("claude-desktop", {
      homeDir: fakeHome,
      platform: "linux",
      env: { XDG_CONFIG_HOME: join(fakeHome, ".xdg") },
      withSkill: false,
      useNpx: true,
    });
    expect(res.skills).toEqual([]);
    expect(res.configured[0]?.configPath).toBe(
      join(fakeHome, ".xdg", "Claude", "claude_desktop_config.json"),
    );
    expect(existsSync(join(fakeHome, ".xdg", "Claude", "claude_desktop_config.json"))).toBe(true);
  });
});

describe("CLI `gemweb setup` subprocess tests (isolated HOME)", () => {
  it("runs setup list, add cursor --npx, codex --dry-run, and remove cursor cleanly", () => {
    const listBefore = runCliWithFakeHome(["--json", "setup", "list"]);
    expect(listBefore.status).toBe(0);
    const listPayload = JSON.parse(listBefore.stdout) as { ok: boolean; clients: unknown[] };
    expect(listPayload.ok).toBe(true);
    expect(listPayload.clients.length).toBe(6);

    const addCursor = runCliWithFakeHome(["--json", "setup", "add", "cursor", "--npx"]);
    expect(addCursor.status).toBe(0);
    const addPayload = JSON.parse(addCursor.stdout) as {
      ok: boolean;
      configured: Array<{ client: string; configPath: string; changed: boolean }>;
      skills: Array<{ target: string; installedPath: string }>;
    };
    expect(addPayload.ok).toBe(true);
    expect(addPayload.configured[0]?.client).toBe("cursor");
    expect(addPayload.configured[0]?.changed).toBe(true);
    expect(existsSync(join(fakeHome, ".cursor", "mcp.json"))).toBe(true);
    expect(existsSync(join(fakeHome, ".cursor", "skills", "gemweb", "SKILL.md"))).toBe(true);

    const dryCodex = runCliWithFakeHome(["--json", "setup", "add", "codex", "--dry-run"]);
    expect(dryCodex.status).toBe(0);
    expect(existsSync(join(fakeHome, ".codex", "config.toml"))).toBe(false);

    const removeCursor = runCliWithFakeHome(["--json", "setup", "remove", "cursor"]);
    expect(removeCursor.status).toBe(0);
    const remPayload = JSON.parse(removeCursor.stdout) as {
      ok: boolean;
      results: Array<{ client: string; removed: boolean }>;
    };
    expect(remPayload.ok).toBe(true);
    expect(remPayload.results[0]).toMatchObject({ client: "cursor", removed: true });
  });
});
