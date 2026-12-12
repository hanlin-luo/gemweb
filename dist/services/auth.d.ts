export interface LoginOptions {
    profile?: string;
    timeoutSec?: number;
    browserPath?: string;
    verbose?: boolean;
}
export interface LoginResult {
    ok: true;
    profile: string;
    email: string;
}
export interface ProfileStatusOptions {
    profile?: string;
    all?: boolean;
    offline?: boolean;
    headed?: boolean;
    noDaemon?: boolean;
    browserPath?: string;
    verbose?: boolean;
}
export interface ProfileStatusEntry {
    profile: string;
    active: boolean;
    signedIn: boolean | null;
    email?: string;
    createdAt?: string;
    lastVerifiedAt?: string;
    hasBrowserData: boolean;
    error?: string;
}
export interface ProfileStatusResult {
    ok: true;
    offline: boolean;
    profiles: ProfileStatusEntry[];
}
export declare function loginProfile(opts?: LoginOptions): Promise<LoginResult>;
export declare function checkProfileStatus(opts?: ProfileStatusOptions): Promise<ProfileStatusResult>;
