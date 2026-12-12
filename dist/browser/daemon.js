import { spawn } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { clearRuntimeState, ensureProfile, getChromeProfileDir, isPidAlive, loadConfig, readRuntimeState, validateProfileName, withProfileLock, writeRuntimeState, } from "../config/profiles.js";
import { BrowserError } from "../errors.js";
import { resolveBrowserExecutable } from "./detector.js";
const SINGLETON_FILES = ["SingletonLock", "SingletonSocket", "SingletonCookie"];
const CDP_POLL_TIMEOUT_MS = 15_000;
const CDP_POLL_INTERVAL_MS = 200;
const WATCHDOG_POLL_INTERVAL_MS = 15_000;
function logVerbose(verbose, message) {
    if (verbose) {
        console.error(`[gemweb:daemon] ${message}`);
    }
}
function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
async function fetchCdpVersion(port, timeoutMs = 1500) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(`http://127.0.0.1:${port}/json/version`, {
            signal: controller.signal,
        });
        if (!res.ok)
            return false;
        const data = (await res.json());
        return typeof data?.webSocketDebuggerUrl === "string" && data.webSocketDebuggerUrl.length > 0;
    }
    catch {
        return false;
    }
    finally {
        clearTimeout(timer);
    }
}
async function fetchCdpTargetsCount(port, timeoutMs = 1500) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(`http://127.0.0.1:${port}/json`, {
            signal: controller.signal,
        });
        if (!res.ok)
            return null;
        const list = (await res.json());
        return Array.isArray(list) ? list.length : null;
    }
    catch {
        return null;
    }
    finally {
        clearTimeout(timer);
    }
}
async function waitForCdpReady(port, pid, timeoutMs = CDP_POLL_TIMEOUT_MS) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (!isPidAlive(pid))
            return false;
        if (await fetchCdpVersion(port, 1000))
            return true;
        await sleep(CDP_POLL_INTERVAL_MS);
    }
    return false;
}
function findFreePort() {
    return new Promise((resolve, reject) => {
        const server = createServer();
        server.unref();
        server.on("error", reject);
        server.listen(0, "127.0.0.1", () => {
            const addr = server.address();
            if (!addr || typeof addr === "string") {
                server.close(() => reject(new BrowserError("Failed to allocate an ephemeral localhost port.")));
                return;
            }
            const port = addr.port;
            server.close((closeErr) => {
                if (closeErr)
                    reject(closeErr);
                else
                    resolve(port);
            });
        });
    });
}
function cleanupSingletonLocks(chromeDir) {
    for (const name of SINGLETON_FILES) {
        const target = join(chromeDir, name);
        try {
            rmSync(target, { force: true });
        }
        catch {
            // Ignore missing or busy lock entries
        }
    }
}
async function terminatePid(pid, waitMs = 3000) {
    if (!isPidAlive(pid))
        return false;
    try {
        process.kill(pid, "SIGTERM");
    }
    catch {
        if (!isPidAlive(pid))
            return true;
    }
    const deadline = Date.now() + waitMs;
    while (Date.now() < deadline) {
        if (!isPidAlive(pid))
            return true;
        await sleep(100);
    }
    try {
        process.kill(pid, "SIGKILL");
    }
    catch {
        // Process may have exited between checks
    }
    const killDeadline = Date.now() + 1500;
    while (Date.now() < killDeadline) {
        if (!isPidAlive(pid))
            return true;
        await sleep(100);
    }
    return !isPidAlive(pid);
}
function spawnIdleWatchdog(params) {
    let binPath;
    try {
        binPath = fileURLToPath(new URL("../bin.js", import.meta.url));
    }
    catch {
        return;
    }
    if (!existsSync(binPath)) {
        logVerbose(params.verbose, `Watchdog skipped because ${binPath} does not exist yet.`);
        return;
    }
    try {
        const child = spawn(process.execPath, [
            binPath,
            "_watchdog",
            "--profile",
            params.profile,
            "--pid",
            String(params.pid),
            "--port",
            String(params.port),
            "--idle-sec",
            String(params.idleSec),
        ], {
            detached: true,
            stdio: "ignore",
        });
        child.unref();
        logVerbose(params.verbose, `Spawned idle watchdog (pid=${child.pid ?? "?"}) for profile '${params.profile}' (${params.idleSec}s).`);
    }
    catch (err) {
        logVerbose(params.verbose, `Failed to spawn idle watchdog: ${String(err)}`);
    }
}
function createSessionHandle(params) {
    let currentState = { ...params.state };
    let released = false;
    const touchActivity = () => {
        const latest = readRuntimeState(currentState.profile);
        if (latest && latest.pid === currentState.pid && latest.port === currentState.port) {
            currentState = { ...latest, lastActivityAt: Date.now() };
        }
        else {
            currentState = { ...currentState, lastActivityAt: Date.now() };
        }
        try {
            writeRuntimeState(currentState.profile, currentState);
        }
        catch {
            // Best-effort state update
        }
    };
    const heartbeat = !params.noDaemon
        ? setInterval(() => {
            touchActivity();
        }, 30_000)
        : undefined;
    heartbeat?.unref();
    const newPage = async () => {
        const page = await params.context.newPage();
        page.setDefaultTimeout(30_000);
        page.setDefaultNavigationTimeout(45_000);
        touchActivity();
        return page;
    };
    const release = async () => {
        if (released)
            return;
        released = true;
        if (heartbeat) {
            clearInterval(heartbeat);
        }
        await params.browser.close().catch(() => { });
        if (params.noDaemon) {
            logVerbose(params.verbose, `Stopping non-daemon Chrome PID ${currentState.pid}.`);
            await terminatePid(currentState.pid);
            cleanupSingletonLocks(params.chromeDir);
            const latest = readRuntimeState(currentState.profile);
            if (!latest || (latest.pid === currentState.pid && latest.port === currentState.port)) {
                clearRuntimeState(currentState.profile);
            }
        }
        else {
            touchActivity();
        }
    };
    return {
        browser: params.browser,
        context: params.context,
        port: currentState.port,
        pid: currentState.pid,
        profile: currentState.profile,
        headed: currentState.headed,
        newPage,
        touchActivity,
        release,
    };
}
export async function acquireBrowserSession(opts) {
    const profile = validateProfileName(opts.profile);
    const headed = Boolean(opts.headed);
    const noDaemon = Boolean(opts.noDaemon);
    ensureProfile(profile);
    const chromeDir = getChromeProfileDir(profile);
    return withProfileLock(profile, async () => {
        const existing = readRuntimeState(profile);
        if (existing) {
            const alive = isPidAlive(existing.pid);
            const versionOk = alive ? await fetchCdpVersion(existing.port) : false;
            const modeMatches = Boolean(existing.headed) === headed;
            if (alive && versionOk && modeMatches && !noDaemon) {
                try {
                    const targetsCount = await fetchCdpTargetsCount(existing.port);
                    if (targetsCount !== null && targetsCount >= 0) {
                        const browser = await chromium.connectOverCDP(`http://127.0.0.1:${existing.port}`);
                        const context = browser.contexts()[0] ?? (await browser.newContext());
                        const updatedState = {
                            ...existing,
                            lastActivityAt: Date.now(),
                        };
                        writeRuntimeState(profile, updatedState);
                        logVerbose(opts.verbose, `Reused Chrome daemon (pid=${existing.pid}, port=${existing.port}, headed=${existing.headed}).`);
                        return createSessionHandle({
                            browser,
                            context,
                            state: updatedState,
                            noDaemon: false,
                            chromeDir,
                            verbose: opts.verbose,
                        });
                    }
                }
                catch (err) {
                    logVerbose(opts.verbose, `Existing daemon on port ${existing.port} failed CDP reconnect: ${String(err)}`);
                }
            }
            if (alive) {
                logVerbose(opts.verbose, `Stopping stale/conflicting Chrome daemon (pid=${existing.pid}, headed=${existing.headed}, requestedHeaded=${headed}, noDaemon=${noDaemon}).`);
                await terminatePid(existing.pid);
            }
            clearRuntimeState(profile);
        }
        cleanupSingletonLocks(chromeDir);
        const candidate = resolveBrowserExecutable(opts.browserPath);
        const port = await findFreePort();
        const chromeArgs = [
            `--remote-debugging-port=${port}`,
            `--user-data-dir=${chromeDir}`,
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-extensions",
            "--disable-blink-features=AutomationControlled",
            "--lang=en-US",
            "--window-size=1440,960",
            "--remote-allow-origins=*",
        ];
        if (!headed) {
            chromeArgs.push("--headless=new");
        }
        logVerbose(opts.verbose, `Launching ${candidate.name} (${candidate.executablePath}) on 127.0.0.1:${port} (headed=${headed}).`);
        const child = spawn(candidate.executablePath, chromeArgs, {
            detached: true,
            stdio: "ignore",
        });
        const pid = child.pid;
        if (!pid) {
            throw new BrowserError(`Failed to spawn browser executable '${candidate.executablePath}'.`);
        }
        if (!noDaemon) {
            child.unref();
        }
        const ready = await waitForCdpReady(port, pid, CDP_POLL_TIMEOUT_MS);
        if (!ready) {
            await terminatePid(pid);
            cleanupSingletonLocks(chromeDir);
            throw new BrowserError(`Chrome did not expose CDP on 127.0.0.1:${port} within ${Math.round(CDP_POLL_TIMEOUT_MS / 1000)}s.`, "Verify no other Chrome instance is locking this profile and run `gemweb doctor`.");
        }
        let browser;
        let context;
        try {
            browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
            context = browser.contexts()[0] ?? (await browser.newContext());
        }
        catch (err) {
            await terminatePid(pid);
            cleanupSingletonLocks(chromeDir);
            throw new BrowserError(`Failed to connect over CDP to 127.0.0.1:${port}.`, undefined, err);
        }
        const now = Date.now();
        const runtimeState = {
            profile,
            pid,
            port,
            headed,
            executablePath: candidate.executablePath,
            startedAt: now,
            lastActivityAt: now,
        };
        writeRuntimeState(profile, runtimeState);
        const configuredIdleSec = opts.idleTimeoutSec ?? loadConfig().idleTimeoutSec;
        if (!noDaemon &&
            !headed &&
            configuredIdleSec > 0 &&
            process.env.GEMWEB_DISABLE_WATCHDOG !== "1") {
            spawnIdleWatchdog({
                profile,
                pid,
                port,
                idleSec: configuredIdleSec,
                verbose: opts.verbose,
            });
        }
        return createSessionHandle({
            browser,
            context,
            state: runtimeState,
            noDaemon,
            chromeDir,
            verbose: opts.verbose,
        });
    });
}
export async function getBrowserDaemonStatus(profile) {
    const validProfile = validateProfileName(profile);
    const state = readRuntimeState(validProfile);
    if (!state) {
        return { running: false, responsive: false, state: null };
    }
    const running = isPidAlive(state.pid);
    if (!running) {
        return { running: false, responsive: false, state };
    }
    const responsive = await fetchCdpVersion(state.port);
    return { running, responsive, state };
}
export async function stopBrowserDaemon(profile) {
    const validProfile = validateProfileName(profile);
    const chromeDir = getChromeProfileDir(validProfile);
    return withProfileLock(validProfile, async () => {
        const state = readRuntimeState(validProfile);
        let stopped = false;
        if (state && isPidAlive(state.pid)) {
            stopped = await terminatePid(state.pid);
        }
        cleanupSingletonLocks(chromeDir);
        clearRuntimeState(validProfile);
        return stopped;
    });
}
export async function runIdleWatchdog(opts) {
    const profile = validateProfileName(opts.profile);
    const idleMs = Math.max(1, Math.floor(opts.idleSec)) * 1000;
    while (true) {
        await sleep(WATCHDOG_POLL_INTERVAL_MS);
        if (!isPidAlive(opts.pid)) {
            const latest = readRuntimeState(profile);
            if (latest && latest.pid === opts.pid && latest.port === opts.port) {
                clearRuntimeState(profile);
            }
            return;
        }
        const state = readRuntimeState(profile);
        if (!state || state.pid !== opts.pid || state.port !== opts.port) {
            return;
        }
        if (Date.now() - state.lastActivityAt >= idleMs) {
            let stopped = false;
            await withProfileLock(profile, async () => {
                const latest = readRuntimeState(profile);
                if (!latest || latest.pid !== opts.pid || latest.port !== opts.port) {
                    return;
                }
                if (Date.now() - latest.lastActivityAt < idleMs) {
                    return;
                }
                if (isPidAlive(latest.pid)) {
                    await terminatePid(latest.pid);
                }
                cleanupSingletonLocks(getChromeProfileDir(profile));
                clearRuntimeState(profile);
                stopped = true;
            });
            if (stopped) {
                return;
            }
        }
    }
}
