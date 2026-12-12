import { accessSync, constants as fsConstants, realpathSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { loadConfig } from "../config/profiles.js";
import { BrowserError } from "../errors.js";
function expandHome(inputPath) {
    if (inputPath === "~")
        return homedir();
    if (inputPath.startsWith("~/") || inputPath.startsWith("~\\")) {
        return join(homedir(), inputPath.slice(2));
    }
    return inputPath;
}
function isExecutableFile(filePath) {
    try {
        const stats = statSync(filePath);
        if (!stats.isFile())
            return false;
        if (process.platform === "win32")
            return true;
        accessSync(filePath, fsConstants.X_OK);
        return true;
    }
    catch {
        return false;
    }
}
function canonicalPath(filePath) {
    try {
        return realpathSync(filePath);
    }
    catch {
        return resolve(filePath);
    }
}
function whichBinarySync(command) {
    const tool = process.platform === "win32" ? "where" : "which";
    try {
        const output = execFileSync(tool, [command], {
            encoding: "utf8",
            timeout: 2000,
            stdio: ["ignore", "pipe", "ignore"],
        });
        const firstLine = output
            .split(/\r?\n/)
            .map((line) => line.trim())
            .find((line) => line.length > 0);
        if (firstLine && isExecutableFile(firstLine)) {
            return firstLine;
        }
        return undefined;
    }
    catch {
        return undefined;
    }
}
function inferBrowserNameFromPath(execPath) {
    const lower = execPath.toLowerCase();
    if (lower.includes("canary") || lower.includes("chrome sxs"))
        return "Google Chrome Canary";
    if (lower.includes("brave"))
        return "Brave Browser";
    if (lower.includes("edge") || lower.includes("msedge"))
        return "Microsoft Edge";
    if (lower.includes("chromium"))
        return "Chromium";
    if (lower.includes("chrome"))
        return "Google Chrome";
    return basename(execPath);
}
function getPlatformCandidates() {
    const platform = process.platform;
    const specs = [];
    if (platform === "darwin") {
        const appRoots = ["/Applications", join(homedir(), "Applications")];
        const macBrowsers = [
            {
                name: "Google Chrome",
                aliases: ["chrome", "google-chrome", "google chrome"],
                relPath: "Google Chrome.app/Contents/MacOS/Google Chrome",
            },
            {
                name: "Google Chrome Canary",
                aliases: ["canary", "chrome-canary", "google-chrome-canary", "chrome canary"],
                relPath: "Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
            },
            {
                name: "Brave Browser",
                aliases: ["brave", "brave-browser", "brave browser"],
                relPath: "Brave Browser.app/Contents/MacOS/Brave Browser",
            },
            {
                name: "Microsoft Edge",
                aliases: ["edge", "msedge", "microsoft-edge", "microsoft edge"],
                relPath: "Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            },
            {
                name: "Chromium",
                aliases: ["chromium", "chromium-browser"],
                relPath: "Chromium.app/Contents/MacOS/Chromium",
            },
        ];
        for (const root of appRoots) {
            for (const entry of macBrowsers) {
                specs.push({
                    name: entry.name,
                    aliases: entry.aliases,
                    executablePath: join(root, entry.relPath),
                });
            }
        }
        return specs;
    }
    if (platform === "win32") {
        const roots = [
            process.env.ProgramFiles,
            process.env["ProgramFiles(x86)"],
            process.env.LocalAppData,
        ].filter((value) => Boolean(value && value.trim()));
        const winBrowsers = [
            {
                name: "Google Chrome",
                aliases: ["chrome", "google-chrome", "google chrome"],
                relPath: join("Google", "Chrome", "Application", "chrome.exe"),
            },
            {
                name: "Google Chrome Canary",
                aliases: ["canary", "chrome-canary", "chrome canary"],
                relPath: join("Google", "Chrome SxS", "Application", "chrome.exe"),
            },
            {
                name: "Brave Browser",
                aliases: ["brave", "brave-browser", "brave browser"],
                relPath: join("BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
            },
            {
                name: "Microsoft Edge",
                aliases: ["edge", "msedge", "microsoft-edge", "microsoft edge"],
                relPath: join("Microsoft", "Edge", "Application", "msedge.exe"),
            },
            {
                name: "Chromium",
                aliases: ["chromium", "chromium-browser"],
                relPath: join("Chromium", "Application", "chrome.exe"),
            },
        ];
        for (const root of roots) {
            for (const entry of winBrowsers) {
                specs.push({
                    name: entry.name,
                    aliases: entry.aliases,
                    executablePath: join(root, entry.relPath),
                });
            }
        }
        return specs;
    }
    const linuxCommands = [
        {
            name: "Google Chrome",
            aliases: ["chrome", "google-chrome", "google-chrome-stable", "google chrome"],
            commands: ["google-chrome", "google-chrome-stable"],
            paths: ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable"],
        },
        {
            name: "Chromium",
            aliases: ["chromium", "chromium-browser"],
            commands: ["chromium", "chromium-browser"],
            paths: ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium"],
        },
        {
            name: "Brave Browser",
            aliases: ["brave", "brave-browser", "brave browser"],
            commands: ["brave-browser", "brave"],
            paths: ["/usr/bin/brave-browser", "/usr/bin/brave", "/snap/bin/brave"],
        },
        {
            name: "Microsoft Edge",
            aliases: ["edge", "msedge", "microsoft-edge", "microsoft-edge-stable", "microsoft edge"],
            commands: ["microsoft-edge", "microsoft-edge-stable"],
            paths: ["/usr/bin/microsoft-edge", "/usr/bin/microsoft-edge-stable"],
        },
    ];
    for (const entry of linuxCommands) {
        for (const cmd of entry.commands) {
            const resolvedCmd = whichBinarySync(cmd);
            if (resolvedCmd) {
                specs.push({
                    name: entry.name,
                    aliases: entry.aliases,
                    executablePath: resolvedCmd,
                });
            }
        }
        for (const stdPath of entry.paths) {
            specs.push({
                name: entry.name,
                aliases: entry.aliases,
                executablePath: stdPath,
            });
        }
    }
    return specs;
}
function matchesPreferenceName(spec, pref) {
    const normalized = pref.trim().toLowerCase();
    if (!normalized)
        return false;
    if (spec.name.toLowerCase() === normalized)
        return true;
    if (spec.aliases?.some((alias) => alias === normalized))
        return true;
    if (spec.name.toLowerCase().includes(normalized))
        return true;
    return basename(spec.executablePath).toLowerCase() === normalized;
}
export function getBrowserVersion(execPath) {
    try {
        const raw = execFileSync(execPath, ["--version"], {
            encoding: "utf8",
            timeout: 2500,
            stdio: ["ignore", "pipe", "ignore"],
        });
        const trimmed = raw.trim();
        if (!trimmed)
            return undefined;
        const firstLine = trimmed.split(/\r?\n/)[0]?.trim();
        return firstLine || undefined;
    }
    catch {
        return undefined;
    }
}
function getConfigBrowserPreference() {
    try {
        return loadConfig().browser;
    }
    catch {
        return undefined;
    }
}
export function detectBrowsers(preferredPath) {
    const preferences = [
        preferredPath?.trim(),
        process.env.GEMWEB_BROWSER?.trim(),
        getConfigBrowserPreference()?.trim(),
    ].filter((value) => Boolean(value));
    const platformSpecs = getPlatformCandidates();
    const availablePlatformSpecs = [];
    const seenPlatform = new Set();
    for (const spec of platformSpecs) {
        if (!isExecutableFile(spec.executablePath))
            continue;
        const key = canonicalPath(spec.executablePath);
        if (seenPlatform.has(key))
            continue;
        seenPlatform.add(key);
        availablePlatformSpecs.push(spec);
    }
    const orderedSpecs = [];
    const seenFinal = new Set();
    const pushUnique = (spec) => {
        if (!isExecutableFile(spec.executablePath))
            return;
        const key = canonicalPath(spec.executablePath);
        if (seenFinal.has(key))
            return;
        seenFinal.add(key);
        orderedSpecs.push(spec);
    };
    for (const pref of preferences) {
        const expanded = expandHome(pref);
        if (isExecutableFile(expanded)) {
            pushUnique({
                name: inferBrowserNameFromPath(expanded),
                aliases: [],
                executablePath: expanded,
            });
            continue;
        }
        if (!pref.includes("/") && !pref.includes("\\")) {
            for (const spec of availablePlatformSpecs) {
                if (matchesPreferenceName(spec, pref)) {
                    pushUnique(spec);
                }
            }
            const fromPath = whichBinarySync(pref);
            if (fromPath) {
                pushUnique({
                    name: inferBrowserNameFromPath(fromPath),
                    aliases: [pref.toLowerCase()],
                    executablePath: fromPath,
                });
            }
        }
    }
    for (const spec of availablePlatformSpecs) {
        pushUnique(spec);
    }
    return orderedSpecs.map((spec) => {
        const version = getBrowserVersion(spec.executablePath);
        return {
            name: spec.name,
            executablePath: spec.executablePath,
            ...(version ? { version } : {}),
        };
    });
}
export function resolveBrowserExecutable(preferredPath) {
    const candidates = detectBrowsers(preferredPath);
    const selected = candidates[0];
    if (!selected) {
        throw new BrowserError("No Chromium-based browser (Chrome, Brave, Edge, or Chromium) was found on this system.", "Install Google Chrome (https://www.google.com/chrome/) or pass a browser path via `--browser <path>` or `GEMWEB_BROWSER`.");
    }
    return selected;
}
