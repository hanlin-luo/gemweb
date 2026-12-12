import type { BrowserCandidate } from "./types.js";
export declare function getBrowserVersion(execPath: string): string | undefined;
export declare function detectBrowsers(preferredPath?: string): BrowserCandidate[];
export declare function resolveBrowserExecutable(preferredPath?: string): BrowserCandidate;
