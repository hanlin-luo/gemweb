import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ValidationError } from "../errors.js";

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

const VALID_TARGETS: readonly SkillTarget[] = ["agents", "claude", "codex", "cursor", "path"];

export function getBundledSkillPath(): string {
  return fileURLToPath(new URL("../../skill/SKILL.md", import.meta.url));
}

export function readBundledSkill(): string {
  const skillPath = getBundledSkillPath();
  if (!existsSync(skillPath)) {
    throw new ValidationError(
      `Bundled skill file not found at ${skillPath}.`,
      "Ensure the package includes `skill/SKILL.md`.",
    );
  }
  return readFileSync(skillPath, "utf8");
}

export function resolveSkillInstallPath(opts: InstallSkillOptions = {}): {
  target: SkillTarget;
  destPath: string;
} {
  const target = opts.target ?? "agents";
  if (!VALID_TARGETS.includes(target)) {
    throw new ValidationError(
      `Unknown skill install target '${String(target)}'. Valid targets: ${VALID_TARGETS.join(", ")}`,
    );
  }

  const home = opts.homeDir ?? homedir();
  switch (target) {
    case "agents":
      return { target, destPath: join(home, ".agents", "skills", "gemweb", "SKILL.md") };
    case "claude":
      return { target, destPath: join(home, ".claude", "skills", "gemweb", "SKILL.md") };
    case "codex":
      return { target, destPath: join(home, ".codex", "skills", "gemweb", "SKILL.md") };
    case "cursor":
      return { target, destPath: join(home, ".cursor", "skills", "gemweb", "SKILL.md") };
    case "path": {
      const custom = opts.customDir?.trim();
      if (!custom) {
        throw new ValidationError(
          "Target 'path' requires `--dir <path>` (or `customDir`).",
        );
      }
      const resolved = resolve(custom);
      const destPath = resolved.toLowerCase().endsWith(".md")
        ? resolved
        : join(resolved, "gemweb", "SKILL.md");
      return { target, destPath };
    }
  }
}

export function installSkill(opts: InstallSkillOptions = {}): InstallSkillResult {
  const sourcePath = getBundledSkillPath();
  const content = readBundledSkill();
  const { target, destPath } = resolveSkillInstallPath(opts);

  mkdirSync(dirname(destPath), { recursive: true });
  const tmpPath = `${destPath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, content, "utf8");
  renameSync(tmpPath, destPath);

  return {
    ok: true,
    target,
    sourcePath,
    installedPath: destPath,
    bytes: Buffer.byteLength(content, "utf8"),
  };
}
