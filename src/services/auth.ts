import { existsSync } from "node:fs";
import type { Page } from "playwright-core";
import { acquireBrowserSession } from "../browser/daemon.js";
import { checkPageAuth, openGeminiApp } from "../browser/gemini-page.js";
import {
  ensureProfile,
  getChromeProfileDir,
  getProfileDir,
  listProfiles,
  resolveProfileName,
  updateProfileMeta,
} from "../config/profiles.js";
import { AuthError, TimeoutError, ValidationError, toGemwebError } from "../errors.js";

export interface LoginOptions {
  profile?: string;
  timeoutSec?: number;
  browserPath?: string;
  verbose?: boolean;
}

export interface LoginResult {
  ok: true;
  profile: string;
  email: string;
}

export interface ProfileStatusOptions {
  profile?: string;
  all?: boolean;
  offline?: boolean;
  headed?: boolean;
  noDaemon?: boolean;
  browserPath?: string;
  verbose?: boolean;
}

export interface ProfileStatusEntry {
  profile: string;
  active: boolean;
  signedIn: boolean | null;
  email?: string;
  createdAt?: string;
  lastVerifiedAt?: string;
  hasBrowserData: boolean;
  error?: string;
}

export interface ProfileStatusResult {
  ok: true;
  offline: boolean;
  profiles: ProfileStatusEntry[];
}

const LOGIN_POLL_INTERVAL_MS = 1500;
const DEFAULT_LOGIN_TIMEOUT_SEC = 300;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientPollError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes("Execution context was destroyed") ||
    msg.includes("Cannot find context") ||
    msg.includes("Target closed") ||
    msg.includes("Navigation")
  );
}

export async function loginProfile(opts: LoginOptions = {}): Promise<LoginResult> {
  const profile = resolveProfileName(opts.profile);
  const timeoutSec = opts.timeoutSec ?? DEFAULT_LOGIN_TIMEOUT_SEC;
  if (!Number.isFinite(timeoutSec) || timeoutSec <= 0) {
    throw new ValidationError(`Invalid timeout '${opts.timeoutSec}'. Must be a positive number of seconds.`);
  }

  ensureProfile(profile);

  const session = await acquireBrowserSession({
    profile,
    headed: true,
    noDaemon: true,
    browserPath: opts.browserPath,
    verbose: opts.verbose,
  });

  let page: Page | undefined;
  try {
    const activePage: Page = await session.newPage();
    page = activePage;
    await openGeminiApp(activePage);

    const deadline = Date.now() + timeoutSec * 1000;
    while (Date.now() < deadline) {
      if (activePage.isClosed()) {
        throw new AuthError(
          `Login browser tab was closed before sign-in completed for profile '${profile}'.`,
        );
      }

      try {
        const auth = await checkPageAuth(activePage);
        session.touchActivity();
        const email = auth.email?.trim() ?? "";
        const snlm0e = auth.snlm0e?.trim() ?? "";
        if (auth.signedIn && email && snlm0e) {
          updateProfileMeta(profile, {
            email,
            lastVerifiedAt: new Date().toISOString(),
          });
          return {
            ok: true,
            profile,
            email,
          };
        }
      } catch (err) {
        if (!isTransientPollError(err)) {
          throw err;
        }
      }

      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      await sleep(Math.min(LOGIN_POLL_INTERVAL_MS, remaining));
    }

    throw new TimeoutError(
      `Timed out after ${timeoutSec}s waiting for Google sign-in on profile '${profile}'.`,
      "Complete Google sign-in in the opened browser window or retry with a larger `--timeout`.",
    );
  } finally {
    if (page) {
      try {
        await page.close();
      } catch {
        // Ignore close errors
      }
    }
    await session.release();
  }
}

export async function checkProfileStatus(
  opts: ProfileStatusOptions = {},
): Promise<ProfileStatusResult> {
  const offline = Boolean(opts.offline);
  const existingProfiles = listProfiles();
  const activeName = resolveProfileName();

  let targets = existingProfiles;
  if (!opts.all) {
    const targetName = resolveProfileName(opts.profile);
    const found = existingProfiles.find((entry) => entry.name === targetName);
    targets = found
      ? [found]
      : [
          {
            name: targetName,
            active: targetName === activeName,
            chromeProfileDir: getChromeProfileDir(targetName),
            hasBrowserData: false,
          },
        ];
  }

  const results: ProfileStatusEntry[] = [];

  for (const info of targets) {
    if (offline) {
      results.push({
        profile: info.name,
        active: info.active,
        signedIn: null,
        ...(info.email ? { email: info.email } : {}),
        ...(info.createdAt ? { createdAt: info.createdAt } : {}),
        ...(info.lastVerifiedAt ? { lastVerifiedAt: info.lastVerifiedAt } : {}),
        hasBrowserData: info.hasBrowserData,
      });
      continue;
    }

    let session: Awaited<ReturnType<typeof acquireBrowserSession>> | undefined;
    let page: Page | undefined;
    try {
      session = await acquireBrowserSession({
        profile: info.name,
        headed: opts.headed,
        noDaemon: opts.noDaemon,
        browserPath: opts.browserPath,
        verbose: opts.verbose,
      });
      const activePage: Page = await session.newPage();
      page = activePage;
      await openGeminiApp(activePage);
      const auth = await checkPageAuth(activePage);
      session.touchActivity();

      const email = auth.email?.trim() || info.email;
      let lastVerifiedAt = info.lastVerifiedAt;
      if (auth.signedIn && existsSync(getProfileDir(info.name))) {
        lastVerifiedAt = new Date().toISOString();
        updateProfileMeta(info.name, {
          ...(email ? { email } : {}),
          lastVerifiedAt,
        });
      }

      results.push({
        profile: info.name,
        active: info.active,
        signedIn: auth.signedIn,
        ...(email ? { email } : {}),
        ...(info.createdAt ? { createdAt: info.createdAt } : {}),
        ...(lastVerifiedAt ? { lastVerifiedAt } : {}),
        hasBrowserData: true,
      });
    } catch (err) {
      const gErr = toGemwebError(err);
      results.push({
        profile: info.name,
        active: info.active,
        signedIn: false,
        ...(info.email ? { email: info.email } : {}),
        ...(info.createdAt ? { createdAt: info.createdAt } : {}),
        ...(info.lastVerifiedAt ? { lastVerifiedAt: info.lastVerifiedAt } : {}),
        hasBrowserData: info.hasBrowserData,
        error: gErr.message,
      });
    } finally {
      if (page) {
        try {
          await page.close();
        } catch {
          // Ignore close errors
        }
      }
      if (session) {
        try {
          await session.release();
        } catch {
          // Ignore release errors
        }
      }
    }
  }

  return {
    ok: true,
    offline,
    profiles: results,
  };
}
