import {
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DEFAULT_IDLE_TIMEOUT_SEC, DEFAULT_PROFILE_NAME } from "../constants.js";
import { BrowserError, ValidationError } from "../errors.js";
import type { RuntimeState } from "../browser/types.js";

export interface GemwebConfig {
  activeProfile: string;
  browser?: string;
  idleTimeoutSec: number;
}

export interface ProfileMeta {
  name: string;
  email?: string;
  createdAt: string;
  lastVerifiedAt?: string;
}

export interface ProfileInfo {
  name: string;
  active: boolean;
  email?: string;
  createdAt?: string;
  lastVerifiedAt?: string;
  chromeProfileDir: string;
  hasBrowserData: boolean;
}

const PROFILE_NAME_RE = /^[A-Za-z0-9._-]+$/;

export function getGemwebHome(): string {
  return process.env.GEMWEB_HOME?.trim() || join(homedir(), ".gemweb");
}

export function getProfilesRoot(): string {
  return join(getGemwebHome(), "profiles");
}

export function getRuntimeDir(): string {
  return join(getGemwebHome(), "runtime");
}

export function getLocksDir(): string {
  return join(getGemwebHome(), "locks");
}

export function getConfigPath(): string {
  return join(getGemwebHome(), "config.json");
}

export function validateProfileName(name: string): string {
  const trimmed = name.trim();
  if (
    !trimmed ||
    trimmed === "." ||
    trimmed === ".." ||
    trimmed.length > 64 ||
    !PROFILE_NAME_RE.test(trimmed)
  ) {
    throw new ValidationError(
      `Invalid profile name '${name}'. Use 1-64 characters of letters, digits, '.', '_', or '-'.`,
    );
  }
  return trimmed;
}

function ensurePrivateDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    // Best-effort on filesystems without POSIX permissions
  }
}

function writeJsonAtomic(filePath: string, data: unknown, mode = 0o600): void {
  ensurePrivateDir(dirname(filePath));
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, { encoding: "utf8", mode });
  renameSync(tmpPath, filePath);
  try {
    chmodSync(filePath, mode);
  } catch {
    // Best-effort
  }
}

function readJsonSafe<T>(filePath: string): T | null {
  try {
    const raw = readFileSync(filePath, "utf8");
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function getProfileDir(name: string): string {
  return join(getProfilesRoot(), validateProfileName(name));
}

export function getChromeProfileDir(name: string): string {
  return join(getProfileDir(name), "chrome");
}

export function getProfileMetaPath(name: string): string {
  return join(getProfileDir(name), "meta.json");
}

export function getRuntimeStatePath(name: string): string {
  return join(getRuntimeDir(), `${validateProfileName(name)}.json`);
}

export function loadConfig(): GemwebConfig {
  const raw = readJsonSafe<Partial<GemwebConfig>>(getConfigPath());
  const activeProfile =
    typeof raw?.activeProfile === "string" && raw.activeProfile.trim()
      ? validateProfileName(raw.activeProfile)
      : DEFAULT_PROFILE_NAME;
  const idleTimeoutSec =
    typeof raw?.idleTimeoutSec === "number" && Number.isFinite(raw.idleTimeoutSec) && raw.idleTimeoutSec >= 0
      ? Math.floor(raw.idleTimeoutSec)
      : DEFAULT_IDLE_TIMEOUT_SEC;
  const browser = typeof raw?.browser === "string" && raw.browser.trim() ? raw.browser.trim() : undefined;
  return {
    activeProfile,
    idleTimeoutSec,
    ...(browser ? { browser } : {}),
  };
}

export function saveConfig(config: GemwebConfig): void {
  writeJsonAtomic(getConfigPath(), config, 0o600);
}

export function resolveProfileName(override?: string): string {
  const raw = override?.trim() || process.env.GEMWEB_PROFILE?.trim() || loadConfig().activeProfile;
  return validateProfileName(raw || DEFAULT_PROFILE_NAME);
}

export function ensureProfile(name: string): ProfileMeta {
  const valid = validateProfileName(name);
  const profileDir = getProfileDir(valid);
  const chromeDir = getChromeProfileDir(valid);
  ensurePrivateDir(profileDir);
  ensurePrivateDir(chromeDir);
  const metaPath = getProfileMetaPath(valid);
  const existing = readJsonSafe<ProfileMeta>(metaPath);
  if (existing && existing.name === valid) return existing;
  const created: ProfileMeta = {
    name: valid,
    createdAt: new Date().toISOString(),
  };
  writeJsonAtomic(metaPath, created, 0o600);
  return created;
}

export function createProfile(name: string): ProfileMeta {
  const valid = validateProfileName(name);
  const dir = getProfileDir(valid);
  if (existsSync(dir)) {
    throw new ValidationError(`Profile '${valid}' already exists.`);
  }
  return ensureProfile(valid);
}

export function updateProfileMeta(name: string, patch: Partial<Omit<ProfileMeta, "name">>): ProfileMeta {
  const valid = validateProfileName(name);
  const current = ensureProfile(valid);
  const next: ProfileMeta = {
    ...current,
    ...patch,
    name: valid,
  };
  writeJsonAtomic(getProfileMetaPath(valid), next, 0o600);
  return next;
}

export function setActiveProfile(name: string): GemwebConfig {
  const valid = validateProfileName(name);
  if (!existsSync(getProfileDir(valid))) {
    throw new ValidationError(`Profile '${valid}' does not exist. Create or log in first.`);
  }
  const cfg = loadConfig();
  const next: GemwebConfig = { ...cfg, activeProfile: valid };
  saveConfig(next);
  return next;
}

export function deleteProfile(name: string): void {
  const valid = validateProfileName(name);
  const dir = getProfileDir(valid);
  if (!existsSync(dir)) {
    throw new ValidationError(`Profile '${valid}' does not exist.`);
  }
  const rt = readRuntimeState(valid);
  if (rt && isPidAlive(rt.pid)) {
    throw new BrowserError(
      `Cannot delete profile '${valid}' while its browser daemon (PID ${rt.pid}) is running.`,
      `Run \`gemweb browser stop -p ${valid}\` first.`,
    );
  }
  clearRuntimeState(valid);
  rmSync(dir, { recursive: true, force: true });
  const cfg = loadConfig();
  if (cfg.activeProfile === valid) {
    saveConfig({ ...cfg, activeProfile: DEFAULT_PROFILE_NAME });
  }
}

export function listProfiles(): ProfileInfo[] {
  const root = getProfilesRoot();
  const active = resolveProfileName();
  if (!existsSync(root)) return [];
  const entries = readdirSync(root, { withFileTypes: true })
    .filter(
      (d) =>
        d.isDirectory() &&
        d.name !== "." &&
        d.name !== ".." &&
        d.name.length <= 64 &&
        PROFILE_NAME_RE.test(d.name),
    )
    .map((d) => d.name)
    .sort();
  return entries.map((name) => {
    const meta = readJsonSafe<ProfileMeta>(getProfileMetaPath(name));
    const chromeDir = getChromeProfileDir(name);
    let hasBrowserData = false;
    try {
      hasBrowserData = existsSync(chromeDir) && readdirSync(chromeDir).length > 0;
    } catch {
      hasBrowserData = false;
    }
    return {
      name,
      active: name === active,
      email: meta?.email,
      createdAt: meta?.createdAt,
      lastVerifiedAt: meta?.lastVerifiedAt,
      chromeProfileDir: chromeDir,
      hasBrowserData,
    };
  });
}

export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    return code === "EPERM";
  }
}

export function readRuntimeState(name: string): RuntimeState | null {
  return readJsonSafe<RuntimeState>(getRuntimeStatePath(name));
}

export function writeRuntimeState(name: string, state: RuntimeState): void {
  writeJsonAtomic(getRuntimeStatePath(name), state, 0o600);
}

export function clearRuntimeState(name: string): void {
  try {
    unlinkSync(getRuntimeStatePath(name));
  } catch {
    // Ignore missing state file
  }
}

const LOCK_STALE_MS = 120_000;

export async function withProfileLock<T>(
  name: string,
  fn: () => Promise<T>,
  timeoutMs = 30_000,
): Promise<T> {
  const valid = validateProfileName(name);
  const locksDir = getLocksDir();
  ensurePrivateDir(locksDir);
  const lockPath = join(locksDir, `${valid}.lock`);
  const deadline = Date.now() + timeoutMs;

  while (true) {
    try {
      const fd = openSync(lockPath, "wx", 0o600);
      try {
        writeFileSync(fd, JSON.stringify({ pid: process.pid, createdAt: Date.now() }), "utf8");
      } finally {
        closeSync(fd);
      }
      break;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== "EEXIST") throw err;

      const lockInfo = readJsonSafe<{ pid?: number; createdAt?: number }>(lockPath);
      let isStale = false;
      if (lockInfo?.pid && !isPidAlive(lockInfo.pid)) {
        isStale = true;
      } else {
        try {
          const st = statSync(lockPath);
          if (Date.now() - st.mtimeMs > LOCK_STALE_MS && (!lockInfo?.pid || !isPidAlive(lockInfo.pid))) {
            isStale = true;
          }
        } catch {
          isStale = true;
        }
      }

      if (isStale) {
        try {
          unlinkSync(lockPath);
          continue;
        } catch {
          // Another waiter unlinked it first
        }
      }

      if (Date.now() >= deadline) {
        throw new BrowserError(
          `Timed out waiting for profile lock on '${valid}'.`,
          `Wait for the concurrent job to finish or stop the daemon with \`gemweb browser stop -p ${valid}\`.`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  try {
    return await fn();
  } finally {
    try {
      unlinkSync(lockPath);
    } catch {
      // Ignore if already removed
    }
  }
}
