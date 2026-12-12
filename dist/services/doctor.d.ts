import type { BrowserCandidate, RuntimeState } from "../browser/types.js";
import { type GemwebConfig, type ProfileInfo } from "../config/profiles.js";
import { type ProfileStatusResult } from "./auth.js";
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
export declare function runDoctor(opts?: DoctorOptions): Promise<DoctorResult>;
