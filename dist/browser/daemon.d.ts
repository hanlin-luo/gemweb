import type { BrowserSessionHandle, RuntimeState, SessionOptions } from "./types.js";
export declare function acquireBrowserSession(opts: SessionOptions): Promise<BrowserSessionHandle>;
export declare function getBrowserDaemonStatus(profile: string): Promise<{
    running: boolean;
    responsive: boolean;
    state: RuntimeState | null;
}>;
export declare function stopBrowserDaemon(profile: string): Promise<boolean>;
export declare function runIdleWatchdog(opts: {
    profile: string;
    pid: number;
    port: number;
    idleSec: number;
}): Promise<void>;
