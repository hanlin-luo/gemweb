export interface BatchExecuteFrame {
    rpcId: string;
    data: unknown;
    raw: unknown;
}
export interface FeatureLimitItem {
    featureId: number;
    feature: string;
    usedPct: number | null;
    limit: number | null;
    remaining: number | null;
    resetEpochSec: number | null;
    resetAt: string | null;
    resetInSeconds: number | null;
    exhausted: boolean;
}
export interface FetchLimitsOptions {
    profile?: string;
    all?: boolean;
    headed?: boolean;
    noDaemon?: boolean;
    browserPath?: string;
    verbose?: boolean;
}
export interface SingleProfileLimitsResult {
    ok: true;
    profile: string;
    email: string;
    limits: FeatureLimitItem[];
}
export type ProfileLimitsEntry = SingleProfileLimitsResult | {
    ok: false;
    profile: string;
    error: string;
    code: string;
};
export interface AllProfilesLimitsResult {
    ok: true;
    profiles: ProfileLimitsEntry[];
}
export type FetchLimitsResult = SingleProfileLimitsResult | AllProfilesLimitsResult;
export declare function stripJsonpPrefix(text: string): string;
export declare function parseLengthPrefixedFrames(text: string): unknown[];
export declare function parseBatchexecuteFrames(text: string): BatchExecuteFrame[];
export declare function parseLimitsFromBatchResponse(text: string): FeatureLimitItem[];
export declare function fetchLimits(opts?: FetchLimitsOptions): Promise<FetchLimitsResult>;
