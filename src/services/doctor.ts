import { getBrowserDaemonStatus } from "../browser/daemon.js";
import { detectBrowsers } from "../browser/detector.js";
import { hasBinary } from "../browser/media.js";
import type { BrowserCandidate, RuntimeState } from "../browser/types.js";
import {
  getGemwebHome,
  listProfiles,
  loadConfig,
  resolveProfileName,
  type GemwebConfig,
  type ProfileInfo,
} from "../config/profiles.js";
import { checkProfileStatus, type ProfileStatusResult } from "./auth.js";

export interface DoctorOptions {
  deep?: boolean;
  profile?: string;
  headed?: boolean;
  noDaemon?: boolean;
  browserPath?: string;
}

export interface DaemonDoctorEntry {
  profile: string;
  running: boolean;
  responsive: boolean;
  state: RuntimeState | null;
}

export interface DoctorResult {
  ok: true;
  nodeVersion: string;
  platform: NodeJS.Platform;
  arch: string;
  gemwebHome: string;
  config: GemwebConfig;
  browsers: BrowserCandidate[];
  binaries: {
    ffmpeg: boolean;
    ffprobe: boolean;
  };
  profiles: ProfileInfo[];
  daemons: DaemonDoctorEntry[];
  authCheck?: ProfileStatusResult;
  issues: string[];
}

export async function runDoctor(opts: DoctorOptions = {}): Promise<DoctorResult> {
  const config = loadConfig();
  const preferredBrowser = opts.browserPath ?? config.browser;
  const browsers = detectBrowsers(preferredBrowser);
  const [ffmpeg, ffprobe] = await Promise.all([hasBinary("ffmpeg"), hasBinary("ffprobe")]);
  const profiles = listProfiles();

  const daemonNames = Array.from(
    new Set([...profiles.map((p) => p.name), resolveProfileName(opts.profile)]),
  );

  const daemons: DaemonDoctorEntry[] = [];
  for (const name of daemonNames) {
    const status = await getBrowserDaemonStatus(name);
    daemons.push({
      profile: name,
      running: status.running,
      responsive: status.responsive,
      state: status.state,
    });
  }

  let authCheck: ProfileStatusResult | undefined;
  if (opts.deep) {
    authCheck = await checkProfileStatus({
      profile: opts.profile,
      offline: false,
      headed: opts.headed,
      noDaemon: opts.noDaemon,
      browserPath: preferredBrowser,
    });
  }

  const issues: string[] = [];
  if (browsers.length === 0) {
    issues.push(
      "No Chromium/Chrome browser detected. Install Google Chrome or pass `--browser <path>`.",
    );
  }
  if (!ffmpeg || !ffprobe) {
    issues.push(
      "Optional `ffmpeg`/`ffprobe` missing; music loudness/probe metadata and `--wav` transcoding are unavailable.",
    );
  }
  if (profiles.length === 0) {
    issues.push("No profiles configured yet. Run `gemweb login` to authenticate.");
  }
  if (authCheck) {
    for (const entry of authCheck.profiles) {
      if (!entry.signedIn) {
        issues.push(
          `Profile '${entry.profile}' is not signed in${entry.error ? `: ${entry.error}` : "."}`,
        );
      }
    }
  }

  return {
    ok: true,
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
    gemwebHome: getGemwebHome(),
    config,
    browsers,
    binaries: { ffmpeg, ffprobe },
    profiles,
    daemons,
    ...(authCheck ? { authCheck } : {}),
    issues,
  };
}
