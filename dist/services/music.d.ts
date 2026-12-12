import type { AudioProbeResult, LoudnessResult } from "../browser/types.js";
import { type ThinkingLevel } from "../constants.js";
export interface GenerateMusicOptions {
    prompt?: string;
    out: string;
    wav?: string;
    length?: string;
    vocals?: string;
    genre?: string;
    template?: string;
    model?: string;
    thinking?: string;
    overwrite?: boolean;
    profile?: string;
    headed?: boolean;
    noDaemon?: boolean;
    timeoutSec?: number;
    dryRun?: boolean;
    browserPath?: string;
    verbose?: boolean;
}
export interface GenerateMusicDryRunResult {
    ok: true;
    dryRun: true;
    profile: string;
    model: string;
    thinking: ThinkingLevel;
    length: "Short" | "Standard";
    vocals: string;
    genre?: string;
    template?: string;
    format: "mp3" | "mp4";
    out: string;
    wav?: string;
    timeoutSec: number;
}
export interface GenerateMusicResult extends Partial<AudioProbeResult>, Partial<LoudnessResult> {
    ok: true;
    profile: string;
    model: string;
    thinking: ThinkingLevel;
    length: "Short" | "Standard";
    vocals: string;
    genre?: string;
    template?: string;
    trackTitle?: string;
    out: string;
    wav?: string;
    durationSec: number;
    elapsedSec: number;
}
export declare function generateMusic(opts: GenerateMusicOptions): Promise<GenerateMusicResult | GenerateMusicDryRunResult>;
