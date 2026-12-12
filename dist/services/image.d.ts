import { type ImageAspect, type ImageFormat, type ThinkingLevel } from "../constants.js";
export interface GenerateImageOptions {
    prompt: string;
    model?: string;
    thinking?: string;
    aspect?: string;
    format?: string;
    ref?: string[];
    out?: string;
    outDir?: string;
    overwrite?: boolean;
    profile?: string;
    headed?: boolean;
    noDaemon?: boolean;
    timeoutSec?: number;
    dryRun?: boolean;
    browserPath?: string;
    verbose?: boolean;
}
export interface GenerateImageDryRunResult {
    ok: true;
    dryRun: true;
    profile: string;
    model: string;
    thinking: ThinkingLevel;
    aspect?: ImageAspect;
    format: ImageFormat;
    refFiles: string[];
    plannedOut: string;
}
export interface GenerateImageResult {
    ok: true;
    profile: string;
    model: string;
    thinking: ThinkingLevel;
    aspect?: ImageAspect;
    format: ImageFormat;
    files: string[];
    dimensions: string[];
    cid?: string;
    text: string;
    elapsedSec: number;
}
export declare function generateImage(opts: GenerateImageOptions): Promise<GenerateImageResult | GenerateImageDryRunResult>;
