export type SkillTarget = "agents" | "claude" | "codex" | "cursor" | "path";
export interface InstallSkillOptions {
    target?: SkillTarget;
    customDir?: string;
    homeDir?: string;
}
export interface InstallSkillResult {
    ok: true;
    target: SkillTarget;
    sourcePath: string;
    installedPath: string;
    bytes: number;
}
export declare function getBundledSkillPath(): string;
export declare function readBundledSkill(): string;
export declare function resolveSkillInstallPath(opts?: InstallSkillOptions): {
    target: SkillTarget;
    destPath: string;
};
export declare function installSkill(opts?: InstallSkillOptions): InstallSkillResult;
