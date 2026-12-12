import { type ThinkingLevel } from "../constants.js";
export interface ChatOptions {
    prompt: string;
    model?: string;
    thinking?: string;
    files?: string[];
    cid?: string;
    profile?: string;
    headed?: boolean;
    noDaemon?: boolean;
    timeoutSec?: number;
    dryRun?: boolean;
    browserPath?: string;
    verbose?: boolean;
}
export interface ChatDryRunResult {
    ok: true;
    dryRun: true;
    profile: string;
    model: string;
    thinking: ThinkingLevel;
    files: string[];
    cid?: string;
}
export interface ChatResult {
    ok: true;
    profile: string;
    model: string;
    thinking: ThinkingLevel;
    text: string;
    cid?: string;
    url: string;
    elapsedSec: number;
}
export declare function chatWithGemini(opts: ChatOptions): Promise<ChatResult | ChatDryRunResult>;
