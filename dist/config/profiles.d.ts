import type { RuntimeState } from "../browser/types.js";
export interface GemwebConfig {
    activeProfile: string;
    browser?: string;
    idleTimeoutSec: number;
}
export interface ProfileMeta {
    name: string;
    email?: string;
    createdAt: string;
    lastVerifiedAt?: string;
}
export interface ProfileInfo {
    name: string;
    active: boolean;
    email?: string;
    createdAt?: string;
    lastVerifiedAt?: string;
    chromeProfileDir: string;
    hasBrowserData: boolean;
}
export declare function getGemwebHome(): string;
export declare function getProfilesRoot(): string;
export declare function getRuntimeDir(): string;
export declare function getLocksDir(): string;
export declare function getConfigPath(): string;
export declare function validateProfileName(name: string): string;
export declare function getProfileDir(name: string): string;
export declare function getChromeProfileDir(name: string): string;
export declare function getProfileMetaPath(name: string): string;
export declare function getRuntimeStatePath(name: string): string;
export declare function loadConfig(): GemwebConfig;
export declare function saveConfig(config: GemwebConfig): void;
export declare function resolveProfileName(override?: string): string;
export declare function ensureProfile(name: string): ProfileMeta;
export declare function createProfile(name: string): ProfileMeta;
export declare function updateProfileMeta(name: string, patch: Partial<Omit<ProfileMeta, "name">>): ProfileMeta;
export declare function setActiveProfile(name: string): GemwebConfig;
export declare function deleteProfile(name: string): void;
export declare function listProfiles(): ProfileInfo[];
export declare function isPidAlive(pid: number): boolean;
export declare function readRuntimeState(name: string): RuntimeState | null;
export declare function writeRuntimeState(name: string, state: RuntimeState): void;
export declare function clearRuntimeState(name: string): void;
export declare function withProfileLock<T>(name: string, fn: () => Promise<T>, timeoutMs?: number): Promise<T>;
