import { type SkillTarget } from "./skill.js";
export type SetupClientId = "claude" | "cursor" | "codex" | "antigravity" | "claude-desktop" | "windsurf";
export type SetupConfigFormat = "json" | "toml";
export interface McpServerEntry {
    command: string;
    args: string[];
}
export interface SetupEnvOptions {
    homeDir?: string;
    platform?: NodeJS.Platform;
    env?: NodeJS.ProcessEnv;
}
export interface ResolveMcpServerEntryOptions {
    useNpx?: boolean;
    command?: string;
    hasGemwebOnPath?: boolean;
    binPath?: string;
}
export interface SetupClientStatus {
    id: SetupClientId;
    name: string;
    format: SetupConfigFormat;
    configPath: string;
    detected: boolean;
    configured: boolean;
    command?: string;
    skillTarget: SkillTarget | null;
    skillInstalled: boolean;
}
export interface SetupListResult {
    ok: true;
    clients: SetupClientStatus[];
}
export interface SetupAddOptions extends SetupEnvOptions {
    withSkill?: boolean;
    useNpx?: boolean;
    command?: string;
    dryRun?: boolean;
}
export interface SetupConfiguredEntry {
    client: SetupClientId;
    name: string;
    format: SetupConfigFormat;
    configPath: string;
    changed: boolean;
    command: string;
    args: string[];
}
export interface SetupSkillEntry {
    target: SkillTarget;
    installedPath: string;
    bytes?: number;
    dryRun?: boolean;
}
export interface SetupAddResult {
    ok: true;
    dryRun: boolean;
    server: McpServerEntry;
    configured: SetupConfiguredEntry[];
    skills: SetupSkillEntry[];
}
export interface SetupRemoveOptions extends SetupEnvOptions {
    dryRun?: boolean;
}
export interface SetupRemovedEntry {
    client: SetupClientId;
    name: string;
    format: SetupConfigFormat;
    configPath: string;
    removed: boolean;
}
export interface SetupRemoveResult {
    ok: true;
    dryRun: boolean;
    results: SetupRemovedEntry[];
}
export declare function parseSetupTargets(raw: string): {
    all: boolean;
    clients: SetupClientId[];
};
export declare function resolveMcpServerEntry(opts?: ResolveMcpServerEntryOptions): Promise<McpServerEntry>;
export declare function inspectJsonMcpServer(raw: string, configPath: string): {
    configured: boolean;
    command?: string;
};
export declare function upsertJsonMcpServer(raw: string, entry: McpServerEntry, configPath: string): {
    content: string;
    changed: boolean;
};
export declare function removeJsonMcpServer(raw: string, configPath: string): {
    content: string;
    removed: boolean;
};
export declare function inspectTomlMcpServer(raw: string): {
    configured: boolean;
    command?: string;
};
export declare function upsertTomlMcpServer(raw: string, entry: McpServerEntry): {
    content: string;
    changed: boolean;
};
export declare function removeTomlMcpServer(raw: string): {
    content: string;
    removed: boolean;
};
export declare function listSetupClients(opts?: SetupEnvOptions): SetupListResult;
export declare function setupAddClients(target: string, opts?: SetupAddOptions): Promise<SetupAddResult>;
export declare function setupRemoveClients(target: string, opts?: SetupRemoveOptions): SetupRemoveResult;
