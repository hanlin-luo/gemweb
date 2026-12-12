import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const BIN = fileURLToPath(new URL("../dist/bin.js", import.meta.url));
const PKG_VERSION = (
  JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
    version: string;
  }
).version;

interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

let home = "";
let cwd = "";

function runCli(args: string[]): RunResult {
  const env: Record<string, string | undefined> = {
    ...process.env,
    GEMWEB_HOME: home,
    GEMWEB_DISABLE_WATCHDOG: "1",
  };
  delete env.GEMWEB_PROFILE;

  const res = spawnSync(process.execPath, [BIN, ...args], {
    env: env as NodeJS.ProcessEnv,
    cwd,
    encoding: "utf8",
    timeout: 60_000,
  });
  return {
    status: res.status,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

function runJson(args: string[]): { res: RunResult; payload: Record<string, unknown> } {
  const res = runCli(["--json", ...args]);
  return { res, payload: JSON.parse(res.stdout) as Record<string, unknown> };
}

function runJsonError(args: string[]): { res: RunResult; payload: Record<string, unknown> } {
  const res = runCli(["--json", ...args]);
  return { res, payload: JSON.parse(res.stderr) as Record<string, unknown> };
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "gemweb-test-home-"));
  cwd = mkdtempSync(join(tmpdir(), "gemweb-test-cwd-"));
});

afterEach(() => {
  for (const dir of [home, cwd]) {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
  home = "";
  cwd = "";
});

describe("gemweb CLI basics", () => {
  it("prints help and exits 0", () => {
    const res = runCli(["--help"]);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("Usage: gemweb");
    expect(res.stdout).toContain("Browser-native CLI and stdio MCP server for Gemini Web.");
    for (const command of ["login", "profiles", "status", "limits", "image", "music", "chat", "mcp", "skill", "doctor", "browser"]) {
      expect(res.stdout).toContain(command);
    }
    expect(res.stdout).toContain("image [options] <prompt>");
  });

  it("prints the package version for -v and --version", () => {
    for (const flag of ["-v", "--version"]) {
      const res = runCli([flag]);
      expect(res.status).toBe(0);
      expect(res.stdout.trim()).toBe(PKG_VERSION);
    }
  });

  it("never touches the real ~/.gemweb home", () => {
    runJson(["profiles", "create", "isolated"]);
    expect(existsSync(join(home, "profiles", "isolated"))).toBe(true);
    expect(resolve(home)).not.toBe(resolve(process.env.HOME ?? "", ".gemweb"));
  });
});

describe("gemweb doctor --json", () => {
  it("reports an isolated, well-formed diagnostic payload", () => {
    const { res, payload } = runJson(["doctor"]);
    expect(res.status).toBe(0);

    expect(payload.ok).toBe(true);
    expect(payload.gemwebHome).toBe(home);
    expect(payload.nodeVersion).toBe(process.version);
    expect(payload.platform).toBe(process.platform);
    expect(payload.arch).toBe(process.arch);
    expect(payload.config).toMatchObject({ activeProfile: "default" });
    expect(Array.isArray(payload.browsers)).toBe(true);
    expect(Array.isArray(payload.profiles)).toBe(true);
    expect(Array.isArray(payload.daemons)).toBe(true);
    expect(Array.isArray(payload.issues)).toBe(true);
    expect(payload.binaries).toMatchObject({
      ffmpeg: expect.any(Boolean),
      ffprobe: expect.any(Boolean),
    });
  });

  it("detects the installed Chrome browser", () => {
    const { payload } = runJson(["doctor"]);
    const browsers = payload.browsers as Array<{ name: string; executablePath: string }>;
    expect(browsers.length).toBeGreaterThan(0);
    for (const browser of browsers) {
      expect(typeof browser.name).toBe("string");
      expect(existsSync(browser.executablePath)).toBe(true);
    }
  });
});

describe("gemweb profiles lifecycle", () => {
  it("creates, lists, activates and deletes a profile", () => {
    const created = runJson(["profiles", "create", "work"]);
    expect(created.res.status).toBe(0);
    expect(created.payload.ok).toBe(true);
    expect(created.payload.profile).toMatchObject({ name: "work" });
    expect(typeof (created.payload.profile as { createdAt: string }).createdAt).toBe("string");
    expect(existsSync(join(home, "profiles", "work", "meta.json"))).toBe(true);

    const listed = runJson(["profiles", "list"]);
    expect(listed.res.status).toBe(0);
    expect(listed.payload.ok).toBe(true);
    expect(listed.payload.activeProfile).toBe("default");
    const profiles = listed.payload.profiles as Array<{ name: string; active: boolean }>;
    expect(profiles).toHaveLength(1);
    expect(profiles[0]).toMatchObject({ name: "work", active: false });

    const used = runJson(["profiles", "use", "work"]);
    expect(used.res.status).toBe(0);
    expect(used.payload.ok).toBe(true);
    expect(used.payload.activeProfile).toBe("work");
    expect(used.payload.config).toMatchObject({ activeProfile: "work" });

    const relisted = runJson(["profiles", "list"]);
    expect(relisted.payload.activeProfile).toBe("work");
    expect((relisted.payload.profiles as Array<{ active: boolean }>)[0]!.active).toBe(true);

    const deleted = runJson(["profiles", "delete", "work"]);
    expect(deleted.res.status).toBe(0);
    expect(deleted.payload).toMatchObject({
      ok: true,
      deleted: "work",
      activeProfile: "default",
    });
    expect(existsSync(join(home, "profiles", "work"))).toBe(false);

    const final = runJson(["profiles", "list"]);
    expect(final.payload.profiles).toEqual([]);
  });

  it("rejects creating a duplicate profile with exit code 5", () => {
    runJson(["profiles", "create", "dup"]);
    const { res, payload } = runJsonError(["profiles", "create", "dup"]);
    expect(res.status).toBe(5);
    expect(payload).toMatchObject({ ok: false, code: "VALIDATION_ERROR", exitCode: 5 });
    expect(String(payload.error)).toContain("already exists");
  });

  it("rejects an invalid profile name with exit code 5", () => {
    const { res, payload } = runJsonError(["profiles", "create", "bad name"]);
    expect(res.status).toBe(5);
    expect(payload.code).toBe("VALIDATION_ERROR");
    expect(String(payload.error)).toContain("Invalid profile name");
  });

  it("rejects activating a profile that does not exist", () => {
    const { res, payload } = runJsonError(["profiles", "use", "ghost"]);
    expect(res.status).toBe(5);
    expect(String(payload.error)).toContain("does not exist");
  });
});

describe("gemweb dry-run commands", () => {
  it("validates an image request without launching Chrome", () => {
    const { res, payload } = runJson(["image", "a red cat", "--dry-run"]);
    expect(res.status).toBe(0);
    expect(payload).toMatchObject({
      ok: true,
      dryRun: true,
      profile: "default",
      model: "nb3",
      thinking: "high",
      format: "png",
      refFiles: [],
    });
    const plannedOut = String(payload.plannedOut);
    expect(plannedOut.endsWith(".png")).toBe(true);
    expect(existsSync(plannedOut)).toBe(false);
    // No browser daemon may be started by a dry run.
    expect(existsSync(join(home, "runtime"))).toBe(false);
  });

  it("normalizes image aliases in a dry run", () => {
    const out = join(cwd, "cat.jpg");
    const { res, payload } = runJson([
      "image",
      "a red cat",
      "--dry-run",
      "-m",
      "nano-banana-2",
      "-t",
      "low",
      "-a",
      "square",
      "-f",
      "jpg",
      "-o",
      out,
    ]);
    expect(res.status).toBe(0);
    expect(payload).toMatchObject({
      ok: true,
      dryRun: true,
      model: "nb2",
      thinking: "low",
      aspect: "1:1",
      format: "jpeg",
      plannedOut: resolve(out),
    });
    expect(existsSync(out)).toBe(false);
  });

  it("validates a music request without launching Chrome", () => {
    const out = join(cwd, "x.mp3");
    const { res, payload } = runJson(["music", "calm piano", "-o", out, "--dry-run"]);
    expect(res.status).toBe(0);
    expect(payload).toMatchObject({
      ok: true,
      dryRun: true,
      profile: "default",
      model: "neon",
      thinking: "high",
      length: "Standard",
      vocals: "Instrumental",
      format: "mp3",
      out: resolve(out),
      timeoutSec: 600,
    });
    expect(existsSync(out)).toBe(false);
    expect(existsSync(join(home, "runtime"))).toBe(false);
  });

  it("normalizes music options in a dry run", () => {
    const out = join(cwd, "track.mp4");
    const { res, payload } = runJson([
      "music",
      "calm piano",
      "-o",
      out,
      "--dry-run",
      "-L",
      "short",
      "-V",
      "vocals",
      "-g",
      "lofi",
      "-m",
      "flash-lite",
    ]);
    expect(res.status).toBe(0);
    expect(payload).toMatchObject({
      ok: true,
      dryRun: true,
      model: "lite",
      length: "Short",
      vocals: "Vocals on",
      genre: "Lo-fi",
      format: "mp4",
      out: resolve(out),
    });
  });

  it("allows template-only music dry runs without a prompt", () => {
    const out = join(cwd, "tmpl.mp3");
    const { res, payload } = runJson(["music", "-T", "Soundscape", "-o", out, "--dry-run"]);
    expect(res.status).toBe(0);
    expect(payload).toMatchObject({
      ok: true,
      dryRun: true,
      template: "Soundscape",
      format: "mp3",
      out: resolve(out),
    });
  });

  it("validates a chat request without launching Chrome", () => {
    const { res, payload } = runJson(["chat", "hello", "--dry-run"]);
    expect(res.status).toBe(0);
    expect(payload).toMatchObject({
      ok: true,
      dryRun: true,
      profile: "default",
      model: "neon",
      thinking: "high",
      files: [],
    });
    expect(payload.cid).toBeUndefined();
    expect(existsSync(join(home, "runtime"))).toBe(false);
  });

  it("requires a music output path with a .mp3/.mp4 extension", () => {
    const missingOut = runJsonError(["music", "calm piano", "--dry-run"]);
    expect(missingOut.res.status).toBe(5);
    expect(String(missingOut.payload.error)).toContain("--out");

    const badExt = runJsonError(["music", "calm piano", "-o", join(cwd, "x.wav"), "--dry-run"]);
    expect(badExt.res.status).toBe(5);
    expect(String(badExt.payload.error)).toContain(".mp3");
  });
});

describe("gemweb CLI error handling", () => {
  it("exits 5 with a JSON error for an invalid global or subcommand flag", () => {
    const { res, payload } = runJsonError(["--bogus-flag"]);
    expect(res.status).toBe(5);
    expect(res.stdout.trim()).toBe("");
    expect(payload).toMatchObject({ ok: false, code: "VALIDATION_ERROR", exitCode: 5 });
    expect(String(payload.error)).toContain("unknown option '--bogus-flag'");

    const sub = runJsonError(["image", "a red cat", "--bogus-flag"]);
    expect(sub.res.status).toBe(5);
    expect(sub.res.stdout.trim()).toBe("");
    expect(sub.payload).toMatchObject({ ok: false, code: "VALIDATION_ERROR", exitCode: 5 });
    expect(String(sub.payload.error)).toContain("unknown option '--bogus-flag'");
  });

  it("exits 5 with a JSON error for an unknown subcommand", () => {
    const { res, payload } = runJsonError(["nosuchcommand"]);
    expect(res.status).toBe(5);
    expect(payload).toMatchObject({ ok: false, code: "VALIDATION_ERROR", exitCode: 5 });
    expect(String(payload.error)).toContain("unknown command 'nosuchcommand'");
  });

  it("exits 5 with a JSON error for an unknown model", () => {
    const { res, payload } = runJsonError(["image", "a red cat", "-m", "nope", "--dry-run"]);
    expect(res.status).toBe(5);
    expect(res.stdout.trim()).toBe("");
    expect(payload).toMatchObject({ ok: false, code: "VALIDATION_ERROR", exitCode: 5 });
    expect(String(payload.error)).toContain("Unknown model 'nope'");
  });

  it("exits 5 with a JSON error for a model incompatible with the tool", () => {
    const { res, payload } = runJsonError(["image", "a red cat", "-m", "lite", "--dry-run"]);
    expect(res.status).toBe(5);
    expect(String(payload.error)).toContain("not supported for image generation");
  });

  it("exits 5 with a JSON error for a missing --ref file", () => {
    const missing = join(cwd, "does-not-exist.png");
    const { res, payload } = runJsonError([
      "image",
      "a red cat",
      "-r",
      missing,
      "--dry-run",
    ]);
    expect(res.status).toBe(5);
    expect(res.stdout.trim()).toBe("");
    expect(payload).toMatchObject({ ok: false, code: "VALIDATION_ERROR", exitCode: 5 });
    expect(String(payload.error)).toContain("Reference file not found");
    expect(String(payload.error)).toContain(missing);
  });

  it("exits 5 with a JSON error for an invalid --timeout", () => {
    const { res, payload } = runJsonError(["image", "a red cat", "--timeout", "0", "--dry-run"]);
    expect(res.status).toBe(5);
    expect(payload.code).toBe("VALIDATION_ERROR");
    expect(String(payload.error)).toContain("--timeout");
  });

  it("prints a human-readable error when --json is omitted", () => {
    const res = runCli(["image", "a red cat", "-m", "nope", "--dry-run"]);
    expect(res.status).toBe(5);
    expect(res.stdout.trim()).toBe("");
    expect(res.stderr).toMatch(/Error \[VALIDATION_ERROR\]: Unknown model 'nope'/);
  });
});

describe("gemweb skill commands", () => {
  it("prints the bundled SKILL.md", () => {
    const res = runCli(["skill", "show"]);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("name: gemweb");
    expect(res.stdout.length).toBeGreaterThan(500);
  });

  it("prints the bundled SKILL.md as JSON", () => {
    const { res, payload } = runJson(["skill", "show"]);
    expect(res.status).toBe(0);
    expect(payload.ok).toBe(true);
    expect(String(payload.content)).toContain("name: gemweb");
  });

  it("installs the skill into a custom directory", () => {
    const target = join(cwd, "skills");
    const { res, payload } = runJson(["skill", "install", "--target", "path", "--dir", target]);
    expect(res.status).toBe(0);
    expect(payload).toMatchObject({ ok: true, target: "path" });
    expect(payload.installedPath).toBe(join(target, "gemweb", "SKILL.md"));
    expect(Number(payload.bytes)).toBeGreaterThan(0);

    const installedPath = String(payload.installedPath);
    expect(existsSync(installedPath)).toBe(true);
    expect(statSync(installedPath).size).toBe(Number(payload.bytes));
    expect(readFileSync(installedPath, "utf8")).toContain("name: gemweb");
  });

  it("rejects --target path without --dir", () => {
    const { res, payload } = runJsonError(["skill", "install", "--target", "path"]);
    expect(res.status).toBe(5);
    expect(payload.code).toBe("VALIDATION_ERROR");
    expect(String(payload.error)).toContain("--dir");
  });

  it("rejects an unknown install target", () => {
    const { res, payload } = runJsonError(["skill", "install", "--target", "nowhere"]);
    expect(res.status).toBe(5);
    expect(String(payload.error)).toContain("Unknown skill install target");
  });
});
