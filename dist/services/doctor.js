import { getBrowserDaemonStatus } from "../browser/daemon.js";
import { detectBrowsers } from "../browser/detector.js";
import { hasBinary } from "../browser/media.js";
import { getGemwebHome, listProfiles, loadConfig, resolveProfileName, } from "../config/profiles.js";
import { checkProfileStatus } from "./auth.js";
export async function runDoctor(opts = {}) {
    const config = loadConfig();
    const preferredBrowser = opts.browserPath ?? config.browser;
    const browsers = detectBrowsers(preferredBrowser);
    const [ffmpeg, ffprobe] = await Promise.all([hasBinary("ffmpeg"), hasBinary("ffprobe")]);
    const profiles = listProfiles();
    const daemonNames = Array.from(new Set([...profiles.map((p) => p.name), resolveProfileName(opts.profile)]));
    const daemons = [];
    for (const name of daemonNames) {
        const status = await getBrowserDaemonStatus(name);
        daemons.push({
            profile: name,
            running: status.running,
            responsive: status.responsive,
            state: status.state,
        });
    }
    let authCheck;
    if (opts.deep) {
        authCheck = await checkProfileStatus({
            profile: opts.profile,
            offline: false,
            headed: opts.headed,
            noDaemon: opts.noDaemon,
            browserPath: preferredBrowser,
        });
    }
    const issues = [];
    if (browsers.length === 0) {
        issues.push("No Chromium/Chrome browser detected. Install Google Chrome or pass `--browser <path>`.");
    }
    if (!ffmpeg || !ffprobe) {
        issues.push("Optional `ffmpeg`/`ffprobe` missing; music loudness/probe metadata and `--wav` transcoding are unavailable.");
    }
    if (profiles.length === 0) {
        issues.push("No profiles configured yet. Run `gemweb login` to authenticate.");
    }
    if (authCheck) {
        for (const entry of authCheck.profiles) {
            if (!entry.signedIn) {
                issues.push(`Profile '${entry.profile}' is not signed in${entry.error ? `: ${entry.error}` : "."}`);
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
