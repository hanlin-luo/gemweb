import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  clearRuntimeState,
  createProfile,
  deleteProfile,
  ensureProfile,
  getChromeProfileDir,
  getConfigPath,
  getGemwebHome,
  getLocksDir,
  getProfileDir,
  getProfileMetaPath,
  getProfilesRoot,
  getRuntimeDir,
  getRuntimeStatePath,
  isPidAlive,
  listProfiles,
  loadConfig,
  readRuntimeState,
  resolveProfileName,
  saveConfig,
  setActiveProfile,
  updateProfileMeta,
  validateProfileName,
  withProfileLock,
  writeRuntimeState,
} from "../src/config/profiles.js";
import { BrowserError, ValidationError } from "../src/errors.js";

const ORIGINAL_HOME = process.env.GEMWEB_HOME;
const ORIGINAL_PROFILE = process.env.GEMWEB_PROFILE;
const ORIGINAL_WATCHDOG = process.env.GEMWEB_DISABLE_WATCHDOG;

let tmpHome = "";

beforeEach(() => {
  tmpHome = mkdtempSync(join(tmpdir(), "gemweb-test-"));
  process.env.GEMWEB_HOME = tmpHome;
  process.env.GEMWEB_DISABLE_WATCHDOG = "1";
  delete process.env.GEMWEB_PROFILE;
});

afterEach(() => {
  if (ORIGINAL_HOME === undefined) delete process.env.GEMWEB_HOME;
  else process.env.GEMWEB_HOME = ORIGINAL_HOME;
  if (ORIGINAL_PROFILE === undefined) delete process.env.GEMWEB_PROFILE;
  else process.env.GEMWEB_PROFILE = ORIGINAL_PROFILE;
  if (ORIGINAL_WATCHDOG === undefined) delete process.env.GEMWEB_DISABLE_WATCHDOG;
  else process.env.GEMWEB_DISABLE_WATCHDOG = ORIGINAL_WATCHDOG;
  if (tmpHome) {
    rmSync(tmpHome, { recursive: true, force: true });
    tmpHome = "";
  }
});

describe("GEMWEB_HOME isolation", () => {
  it("derives every path from the isolated GEMWEB_HOME", () => {
    expect(getGemwebHome()).toBe(tmpHome);
    expect(getProfilesRoot()).toBe(join(tmpHome, "profiles"));
    expect(getRuntimeDir()).toBe(join(tmpHome, "runtime"));
    expect(getLocksDir()).toBe(join(tmpHome, "locks"));
    expect(getConfigPath()).toBe(join(tmpHome, "config.json"));
  });
});

describe("validateProfileName", () => {
  it("accepts valid names", () => {
    for (const name of ["default", "work_1", "a.b-c", "A", "0", "..a", "a.."]) {
      expect(validateProfileName(name)).toBe(name);
    }
  });

  it("trims surrounding whitespace", () => {
    expect(validateProfileName("  work  ")).toBe("work");
  });

  it("accepts exactly 64 characters", () => {
    const name = "a".repeat(64);
    expect(validateProfileName(name)).toBe(name);
  });

  it("rejects empty and whitespace-only names", () => {
    expect(() => validateProfileName("")).toThrow(ValidationError);
    expect(() => validateProfileName("   ")).toThrow(ValidationError);
  });

  it("rejects path traversal segments", () => {
    expect(() => validateProfileName(".")).toThrow(ValidationError);
    expect(() => validateProfileName("..")).toThrow(ValidationError);
  });

  it("rejects path separators and other illegal characters", () => {
    for (const name of ["a/b", "a\\b", "bad space", "a:b", "a*b", "名字", "a\tb"]) {
      expect(() => validateProfileName(name)).toThrow(ValidationError);
    }
  });

  it("rejects names longer than 64 characters", () => {
    expect(() => validateProfileName("a".repeat(65))).toThrow(ValidationError);
    expect(() => validateProfileName("a".repeat(65))).toThrow(/Invalid profile name/);
  });
});

describe("profile lifecycle", () => {
  it("lists nothing before any profile exists", () => {
    expect(listProfiles()).toEqual([]);
  });

  it("creates a profile with private dirs and a meta.json", () => {
    const meta = createProfile("work");
    expect(meta.name).toBe("work");
    expect(typeof meta.createdAt).toBe("string");
    expect(Number.isNaN(Date.parse(meta.createdAt))).toBe(false);

    expect(existsSync(getProfileDir("work"))).toBe(true);
    expect(existsSync(getChromeProfileDir("work"))).toBe(true);
    expect(existsSync(getProfileMetaPath("work"))).toBe(true);

    const onDisk = JSON.parse(readFileSync(getProfileMetaPath("work"), "utf8"));
    expect(onDisk.name).toBe("work");
  });

  it("rejects creating a duplicate profile", () => {
    createProfile("work");
    expect(() => createProfile("work")).toThrow(ValidationError);
    expect(() => createProfile("work")).toThrow(/already exists/);
  });

  it("rejects creating a profile with an invalid name", () => {
    expect(() => createProfile("../escape")).toThrow(ValidationError);
    expect(() => createProfile("bad space")).toThrow(ValidationError);
  });

  it("lists created profiles sorted by name and marks the active one", () => {
    createProfile("zeta");
    createProfile("alpha");
    const profiles = listProfiles();
    expect(profiles.map((p) => p.name)).toEqual(["alpha", "zeta"]);
    for (const p of profiles) {
      expect(p.active).toBe(false);
      expect(p.chromeProfileDir).toBe(getChromeProfileDir(p.name));
      expect(p.hasBrowserData).toBe(false);
    }
  });

  it("ensureProfile is idempotent and keeps the original createdAt", () => {
    const first = ensureProfile("idem");
    const second = ensureProfile("idem");
    expect(second).toEqual(first);
  });

  it("updateProfileMeta persists email and lastVerifiedAt", () => {
    createProfile("work");
    const updated = updateProfileMeta("work", {
      email: "user@example.com",
      lastVerifiedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(updated.name).toBe("work");
    expect(updated.email).toBe("user@example.com");

    const listed = listProfiles().find((p) => p.name === "work");
    expect(listed?.email).toBe("user@example.com");
    expect(listed?.lastVerifiedAt).toBe("2026-01-01T00:00:00.000Z");
  });

  it("setActiveProfile requires the profile to exist", () => {
    expect(() => setActiveProfile("ghost")).toThrow(ValidationError);
    expect(() => setActiveProfile("ghost")).toThrow(/does not exist/);
  });

  it("setActiveProfile persists to config.json and flips the active flag", () => {
    createProfile("work");
    const cfg = setActiveProfile("work");
    expect(cfg.activeProfile).toBe("work");
    expect(loadConfig().activeProfile).toBe("work");

    const listed = listProfiles().find((p) => p.name === "work");
    expect(listed?.active).toBe(true);
  });

  it("deleteProfile requires the profile to exist", () => {
    expect(() => deleteProfile("ghost")).toThrow(ValidationError);
    expect(() => deleteProfile("ghost")).toThrow(/does not exist/);
  });

  it("deleteProfile removes the directory and resets the active profile to default", () => {
    createProfile("work");
    setActiveProfile("work");
    expect(resolveProfileName()).toBe("work");

    deleteProfile("work");

    expect(existsSync(getProfileDir("work"))).toBe(false);
    expect(loadConfig().activeProfile).toBe("default");
    expect(resolveProfileName()).toBe("default");
    expect(listProfiles()).toEqual([]);
  });

  it("deleteProfile keeps an unrelated active profile untouched", () => {
    createProfile("keep");
    createProfile("drop");
    setActiveProfile("keep");

    deleteProfile("drop");

    expect(loadConfig().activeProfile).toBe("keep");
    expect(listProfiles().map((p) => p.name)).toEqual(["keep"]);
  });

  it("deleteProfile refuses while a live browser daemon owns the profile", () => {
    createProfile("busy");
    writeRuntimeState("busy", {
      profile: "busy",
      pid: process.pid,
      port: 65530,
      headed: false,
      executablePath: "/usr/bin/true",
      startedAt: Date.now(),
      lastActivityAt: Date.now(),
    });
    expect(isPidAlive(process.pid)).toBe(true);

    expect(() => deleteProfile("busy")).toThrow(BrowserError);
    expect(() => deleteProfile("busy")).toThrow(/while its browser daemon/);
    expect(existsSync(getProfileDir("busy"))).toBe(true);

    clearRuntimeState("busy");
    expect(readRuntimeState("busy")).toBeNull();
  });
});

describe("resolveProfileName precedence", () => {
  it("falls back to `default` when nothing is configured", () => {
    expect(resolveProfileName()).toBe("default");
    expect(resolveProfileName("")).toBe("default");
    expect(resolveProfileName("   ")).toBe("default");
  });

  it("uses config.activeProfile when set", () => {
    createProfile("cfg");
    setActiveProfile("cfg");
    expect(resolveProfileName()).toBe("cfg");
  });

  it("prefers GEMWEB_PROFILE over config.activeProfile", () => {
    createProfile("cfg");
    createProfile("envp");
    setActiveProfile("cfg");

    process.env.GEMWEB_PROFILE = "envp";
    expect(resolveProfileName()).toBe("envp");
  });

  it("prefers an explicit override over GEMWEB_PROFILE and config", () => {
    createProfile("cfg");
    createProfile("envp");
    createProfile("ovr");
    setActiveProfile("cfg");
    process.env.GEMWEB_PROFILE = "envp";

    expect(resolveProfileName("ovr")).toBe("ovr");
    expect(resolveProfileName("  ovr  ")).toBe("ovr");
    // A blank override falls through to GEMWEB_PROFILE.
    expect(resolveProfileName("  ")).toBe("envp");
  });

  it("validates the resolved name", () => {
    expect(() => resolveProfileName("bad name")).toThrow(ValidationError);
    process.env.GEMWEB_PROFILE = "../escape";
    expect(() => resolveProfileName()).toThrow(ValidationError);
  });
});

describe("config and runtime state", () => {
  it("round-trips the config file", () => {
    saveConfig({ activeProfile: "work", idleTimeoutSec: 42, browser: "/bin/echo" });
    expect(loadConfig()).toEqual({
      activeProfile: "work",
      idleTimeoutSec: 42,
      browser: "/bin/echo",
    });
  });

  it("falls back to defaults for a missing or malformed config", () => {
    expect(loadConfig()).toEqual({ activeProfile: "default", idleTimeoutSec: 180 });

    writeFileSync(getConfigPath(), "{not json", "utf8");
    expect(loadConfig()).toEqual({ activeProfile: "default", idleTimeoutSec: 180 });
  });

  it("ignores out-of-range idleTimeoutSec values", () => {
    saveConfig({ activeProfile: "default", idleTimeoutSec: -5 });
    expect(loadConfig().idleTimeoutSec).toBe(180);
  });

  it("round-trips runtime state and clears it", () => {
    const state = {
      profile: "work",
      pid: 424242,
      port: 9333,
      headed: true,
      executablePath: "/bin/echo",
      startedAt: 1,
      lastActivityAt: 2,
    };
    writeRuntimeState("work", state);
    expect(existsSync(getRuntimeStatePath("work"))).toBe(true);
    expect(readRuntimeState("work")).toEqual(state);

    clearRuntimeState("work");
    expect(readRuntimeState("work")).toBeNull();
    // Clearing twice must not throw.
    expect(() => clearRuntimeState("work")).not.toThrow();
  });

  it("reports dead and invalid PIDs as not alive", () => {
    expect(isPidAlive(process.pid)).toBe(true);
    expect(isPidAlive(0)).toBe(false);
    expect(isPidAlive(-1)).toBe(false);
    expect(isPidAlive(1.5)).toBe(false);
    expect(isPidAlive(999999)).toBe(false);
  });
});

describe("withProfileLock", () => {
  it("runs the callback and returns its value", async () => {
    const result = await withProfileLock("solo", async () => "done");
    expect(result).toBe("done");
  });

  it("removes the lock file after the callback resolves", async () => {
    const lockPath = join(getLocksDir(), "cleanup.lock");
    await withProfileLock("cleanup", async () => {
      expect(existsSync(lockPath)).toBe(true);
    });
    expect(existsSync(lockPath)).toBe(false);
  });

  it("removes the lock file when the callback rejects", async () => {
    const lockPath = join(getLocksDir(), "boom.lock");
    await expect(
      withProfileLock("boom", async () => {
        throw new Error("callback failed");
      }),
    ).rejects.toThrow("callback failed");
    expect(existsSync(lockPath)).toBe(false);
  });

  it("serializes concurrent callbacks for the same profile", async () => {
    const events: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;

    const task = (label: string): Promise<void> =>
      withProfileLock("serial", async () => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        events.push(`enter:${label}`);
        await new Promise((resolve) => setTimeout(resolve, 150));
        events.push(`exit:${label}`);
        inFlight -= 1;
      });

    await Promise.all([task("a"), task("b"), task("c")]);

    expect(maxInFlight).toBe(1);
    expect(events).toHaveLength(6);
    for (let i = 0; i < events.length; i += 2) {
      expect(events[i]!.startsWith("enter:")).toBe(true);
      expect(events[i + 1]!.startsWith("exit:")).toBe(true);
      expect(events[i]!.slice("enter:".length)).toBe(events[i + 1]!.slice("exit:".length));
    }
    expect(existsSync(join(getLocksDir(), "serial.lock"))).toBe(false);
  });

  it("does not block different profiles", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const task = (name: string): Promise<void> =>
      withProfileLock(name, async () => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 120));
        inFlight -= 1;
      });

    await Promise.all([task("one"), task("two")]);
    expect(maxInFlight).toBe(2);
  });

  it("recovers a stale lockfile whose PID is dead", async () => {
    const locksDir = getLocksDir();
    mkdirSync(locksDir, { recursive: true });
    const lockPath = join(locksDir, "stale.lock");
    const deadPid = 999999;
    expect(isPidAlive(deadPid)).toBe(false);

    writeFileSync(lockPath, JSON.stringify({ pid: deadPid, createdAt: Date.now() }), "utf8");
    expect(existsSync(lockPath)).toBe(true);

    const result = await withProfileLock("stale", async () => "acquired");
    expect(result).toBe("acquired");
    expect(existsSync(lockPath)).toBe(false);
  });

  it("times out on a fresh unparseable lockfile (owner PID unknown)", async () => {
    const locksDir = getLocksDir();
    mkdirSync(locksDir, { recursive: true });
    const lockPath = join(locksDir, "corrupt.lock");
    writeFileSync(lockPath, "not-json", "utf8");

    // No readable PID and a fresh mtime: the lock is not considered stale.
    await expect(withProfileLock("corrupt", async () => "never", 300)).rejects.toThrow(BrowserError);
    expect(existsSync(lockPath)).toBe(true);
    unlinkSync(lockPath);
  });

  it("recovers an unparseable lockfile older than the stale threshold", async () => {
    const locksDir = getLocksDir();
    mkdirSync(locksDir, { recursive: true });
    const lockPath = join(locksDir, "ancient.lock");
    writeFileSync(lockPath, "not-json", "utf8");
    const past = new Date(Date.now() - 121_000);
    utimesSync(lockPath, past, past);

    const result = await withProfileLock("ancient", async () => "acquired");
    expect(result).toBe("acquired");
    expect(existsSync(lockPath)).toBe(false);
  });

  it("times out while a live PID holds the lock", async () => {
    const locksDir = getLocksDir();
    mkdirSync(locksDir, { recursive: true });
    const lockPath = join(locksDir, "busy.lock");
    writeFileSync(
      lockPath,
      JSON.stringify({ pid: process.pid, createdAt: Date.now() }),
      "utf8",
    );

    await expect(withProfileLock("busy", async () => "never", 300)).rejects.toThrow(BrowserError);
    // The foreign lock must survive the timeout.
    expect(existsSync(lockPath)).toBe(true);
    unlinkSync(lockPath);
  });

  it("validates the profile name before touching the filesystem", async () => {
    await expect(withProfileLock("../escape", async () => "x")).rejects.toThrow(ValidationError);
  });

  it("skips stray directories with invalid names in listProfiles", () => {
    createProfile("valid");
    mkdirSync(join(getProfilesRoot(), "bad name"), { recursive: true });
    expect(listProfiles().map((p) => p.name)).toEqual(["valid"]);
  });
});
