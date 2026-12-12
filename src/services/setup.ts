import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { hasBinary } from "../browser/media.js";
import { ValidationError } from "../errors.js";
import { installSkill, resolveSkillInstallPath, type SkillTarget } from "./skill.js";

export type SetupClientId =
  | "claude"
  | "cursor"
  | "codex"
  | "antigravity"
  | "claude-desktop"
  | "windsurf";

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

interface ClientDescriptor {
  id: SetupClientId;
  name: string;
  format: SetupConfigFormat;
  skillTarget: SkillTarget | null;
  resolvePaths: (ctx: {
    home: string;
    platform: NodeJS.Platform;
    env: NodeJS.ProcessEnv;
  }) => {
    configPath: string;
    detected: boolean;
  };
}

const ALL_CLIENT_IDS: readonly SetupClientId[] = [
  "claude",
  "cursor",
  "codex",
  "antigravity",
  "claude-desktop",
  "windsurf",
];

const CLIENT_ALIASES: Record<string, SetupClientId> = {
  claude: "claude",
  "claude-code": "claude",
  claudecode: "claude",
  cursor: "cursor",
  codex: "codex",
  antigravity: "antigravity",
  agy: "antigravity",
  "claude-desktop": "claude-desktop",
  claudedesktop: "claude-desktop",
  windsurf: "windsurf",
};

const CLIENT_DESCRIPTORS: readonly ClientDescriptor[] = [
  {
    id: "claude",
    name: "Claude Code",
    format: "json",
    skillTarget: "claude",
    resolvePaths: ({ home }) => {
      const configPath = join(home, ".claude.json");
      const detected = existsSync(configPath) || existsSync(join(home, ".claude"));
      return { configPath, detected };
    },
  },
  {
    id: "cursor",
    name: "Cursor",
    format: "json",
    skillTarget: "cursor",
    resolvePaths: ({ home }) => {
      const dir = join(home, ".cursor");
      const configPath = join(dir, "mcp.json");
      const detected = existsSync(dir) || existsSync(configPath);
      return { configPath, detected };
    },
  },
  {
    id: "codex",
    name: "Codex",
    format: "toml",
    skillTarget: "codex",
    resolvePaths: ({ home }) => {
      const dir = join(home, ".codex");
      const configPath = join(dir, "config.toml");
      const detected = existsSync(dir) || existsSync(configPath);
      return { configPath, detected };
    },
  },
  {
    id: "antigravity",
    name: "Antigravity",
    format: "json",
    skillTarget: "agents",
    resolvePaths: ({ home }) => {
      const dir = join(home, ".gemini", "config");
      const configPath = join(dir, "mcp_config.json");
      const detected = existsSync(dir) || existsSync(configPath);
      return { configPath, detected };
    },
  },
  {
    id: "claude-desktop",
    name: "Claude Desktop",
    format: "json",
    skillTarget: null,
    resolvePaths: ({ home, platform, env }) => {
      let baseDir: string;
      if (platform === "darwin") {
        baseDir = join(home, "Library", "Application Support", "Claude");
      } else if (platform === "win32") {
        const appData = env.APPDATA?.trim() || join(home, "AppData", "Roaming");
        baseDir = join(appData, "Claude");
      } else {
        const xdg = env.XDG_CONFIG_HOME?.trim() || join(home, ".config");
        baseDir = join(xdg, "Claude");
      }
      const configPath = join(baseDir, "claude_desktop_config.json");
      const detected = existsSync(baseDir) || existsSync(configPath);
      return { configPath, detected };
    },
  },
  {
    id: "windsurf",
    name: "Windsurf",
    format: "json",
    skillTarget: null,
    resolvePaths: ({ home }) => {
      const dir = join(home, ".codeium", "windsurf");
      const configPath = join(dir, "mcp_config.json");
      const detected = existsSync(dir) || existsSync(configPath);
      return { configPath, detected };
    },
  },
];

const DESCRIPTOR_BY_ID = new Map<SetupClientId, ClientDescriptor>(
  CLIENT_DESCRIPTORS.map((descriptor) => [descriptor.id, descriptor]),
);

function atomicWriteText(targetPath: string, content: string): void {
  const dir = dirname(targetPath);
  mkdirSync(dir, { recursive: true });

  let mode = 0o600;
  if (existsSync(targetPath)) {
    try {
      mode = statSync(targetPath).mode & 0o777;
    } catch {
      mode = 0o600;
    }
  }

  const tmpPath = join(dir, `.${basename(targetPath)}.${process.pid}.${Date.now()}.tmp`);
  try {
    writeFileSync(tmpPath, content, { encoding: "utf8", mode });
    renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup failures
    }
    throw err;
  }
}

export function parseSetupTargets(raw: string): { all: boolean; clients: SetupClientId[] } {
  const normalized = raw.trim().toLowerCase();
  if (!normalized) {
    throw new ValidationError(
      "Missing setup target. Specify `all` or one of: claude, cursor, codex, antigravity, claude-desktop, windsurf.",
    );
  }

  if (normalized === "all") {
    return { all: true, clients: [...ALL_CLIENT_IDS] };
  }

  const parts = normalized
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  if (parts.length === 0) {
    throw new ValidationError(
      "Missing setup target. Specify `all` or one of: claude, cursor, codex, antigravity, claude-desktop, windsurf.",
    );
  }

  const resolved: SetupClientId[] = [];
  const seen = new Set<SetupClientId>();

  for (const part of parts) {
    if (part === "all") {
      return { all: true, clients: [...ALL_CLIENT_IDS] };
    }
    const client = CLIENT_ALIASES[part];
    if (!client) {
      throw new ValidationError(
        `Unknown setup target '${part}'. Valid targets: all, claude, cursor, codex, antigravity, claude-desktop, windsurf.`,
      );
    }
    if (!seen.has(client)) {
      seen.add(client);
      resolved.push(client);
    }
  }

  return { all: false, clients: resolved };
}

export async function resolveMcpServerEntry(
  opts: ResolveMcpServerEntryOptions = {},
): Promise<McpServerEntry> {
  if (opts.useNpx) {
    return { command: "npx", args: ["-y", "gemweb", "mcp"] };
  }

  const explicitCmd = opts.command?.trim();
  if (explicitCmd) {
    return { command: explicitCmd, args: ["mcp"] };
  }

  const onPath = opts.hasGemwebOnPath ?? (await hasBinary("gemweb"));
  if (onPath) {
    return { command: "gemweb", args: ["mcp"] };
  }

  const binPath = opts.binPath ?? fileURLToPath(new URL("../bin.js", import.meta.url));
  if (
    existsSync(binPath) &&
    !binPath.includes(`${sep}_npx${sep}`) &&
    !binPath.includes("/_npx/")
  ) {
    return { command: process.execPath, args: [binPath, "mcp"] };
  }

  return { command: "npx", args: ["-y", "gemweb", "mcp"] };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJsonConfigObject(raw: string, configPath: string): Record<string, unknown> {
  if (raw.trim() === "") {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new ValidationError(
      `Invalid JSON in '${configPath}': ${err instanceof Error ? err.message : String(err)}`,
      undefined,
      err,
    );
  }
  if (!isPlainObject(parsed)) {
    throw new ValidationError(`Expected top-level JSON object in '${configPath}'.`);
  }
  return parsed;
}

export function inspectJsonMcpServer(
  raw: string,
  configPath: string,
): { configured: boolean; command?: string } {
  const root = parseJsonConfigObject(raw, configPath);
  const servers = root.mcpServers;
  if (servers === undefined) {
    return { configured: false };
  }
  if (!isPlainObject(servers)) {
    throw new ValidationError(`Expected 'mcpServers' to be an object in '${configPath}'.`);
  }
  const entry = servers.gemweb;
  if (!isPlainObject(entry)) {
    return { configured: false };
  }
  return {
    configured: true,
    ...(typeof entry.command === "string" ? { command: entry.command } : {}),
  };
}

export function upsertJsonMcpServer(
  raw: string,
  entry: McpServerEntry,
  configPath: string,
): { content: string; changed: boolean } {
  const root = parseJsonConfigObject(raw, configPath);
  if (root.mcpServers !== undefined && !isPlainObject(root.mcpServers)) {
    throw new ValidationError(`Expected 'mcpServers' to be an object in '${configPath}'.`);
  }

  const servers: Record<string, unknown> = isPlainObject(root.mcpServers)
    ? { ...root.mcpServers }
    : {};
  const existingEntry = isPlainObject(servers.gemweb) ? { ...servers.gemweb } : {};

  servers.gemweb = {
    ...existingEntry,
    command: entry.command,
    args: [...entry.args],
  };

  const nextRoot: Record<string, unknown> = {
    ...root,
    mcpServers: servers,
  };

  const nextContent = `${JSON.stringify(nextRoot, null, 2)}\n`;
  return {
    content: nextContent,
    changed: raw !== nextContent,
  };
}

export function removeJsonMcpServer(
  raw: string,
  configPath: string,
): { content: string; removed: boolean } {
  const root = parseJsonConfigObject(raw, configPath);
  const servers = root.mcpServers;
  if (servers === undefined) {
    return { content: raw, removed: false };
  }
  if (!isPlainObject(servers)) {
    throw new ValidationError(`Expected 'mcpServers' to be an object in '${configPath}'.`);
  }
  if (!Object.prototype.hasOwnProperty.call(servers, "gemweb")) {
    return { content: raw, removed: false };
  }

  const nextServers = { ...servers };
  delete nextServers.gemweb;

  const nextRoot: Record<string, unknown> = {
    ...root,
    mcpServers: nextServers,
  };
  const nextContent = `${JSON.stringify(nextRoot, null, 2)}\n`;
  return {
    content: nextContent,
    removed: true,
  };
}

function stripTomlInlineComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (inDouble) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (inSingle) {
      if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (ch === '"') {
      inDouble = true;
    } else if (ch === "'") {
      inSingle = true;
    } else if (ch === "#") {
      return line.slice(0, i);
    }
  }

  return line;
}

function parseTomlHeaderSegments(line: string): string[] | null {
  const trimmed = stripTomlInlineComment(line).trim();
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) {
    return null;
  }
  // Ignore [[array_of_tables]] headers.
  if (trimmed.startsWith("[[")) {
    return null;
  }

  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return null;

  const segments: string[] = [];
  let i = 0;

  while (i < inner.length) {
    while (i < inner.length && /\s/.test(inner[i]!)) i += 1;
    if (i >= inner.length) break;

    const ch = inner[i]!;
    if (ch === '"') {
      i += 1;
      let seg = "";
      let closed = false;
      while (i < inner.length) {
        const c = inner[i]!;
        if (c === "\\" && i + 1 < inner.length) {
          seg += inner[i + 1]!;
          i += 2;
          continue;
        }
        if (c === '"') {
          closed = true;
          i += 1;
          break;
        }
        seg += c;
        i += 1;
      }
      if (!closed) return null;
      segments.push(seg);
    } else if (ch === "'") {
      i += 1;
      let seg = "";
      let closed = false;
      while (i < inner.length) {
        const c = inner[i]!;
        if (c === "'") {
          closed = true;
          i += 1;
          break;
        }
        seg += c;
        i += 1;
      }
      if (!closed) return null;
      segments.push(seg);
    } else {
      let seg = "";
      while (i < inner.length && /[A-Za-z0-9_-]/.test(inner[i]!)) {
        seg += inner[i]!;
        i += 1;
      }
      if (!seg) return null;
      segments.push(seg);
    }

    while (i < inner.length && /\s/.test(inner[i]!)) i += 1;
    if (i < inner.length) {
      if (inner[i] !== ".") return null;
      i += 1;
    }
  }

  return segments.length > 0 ? segments : null;
}

function isTomlHeaderLine(line: string): boolean {
  const trimmed = stripTomlInlineComment(line).trim();
  return trimmed.startsWith("[") && trimmed.endsWith("]");
}

function isGemwebBaseSegments(segments: readonly string[] | null): boolean {
  return segments !== null && segments.length === 2 && segments[0] === "mcp_servers" && segments[1] === "gemweb";
}

function isGemwebSubtableSegments(segments: readonly string[] | null): boolean {
  return segments !== null && segments.length > 2 && segments[0] === "mcp_servers" && segments[1] === "gemweb";
}

function splitLinesPreserveEol(raw: string): { lines: string[]; eol: string } {
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  if (raw === "") return { lines: [], eol };
  const normalized = raw.replace(/\r\n/g, "\n");
  const lines = normalized.endsWith("\n")
    ? normalized.slice(0, -1).split("\n")
    : normalized.split("\n");
  return { lines, eol };
}

function extractTomlStringLiteral(rhs: string): string | undefined {
  const clean = stripTomlInlineComment(rhs).trim();
  if (clean.startsWith('"') && clean.endsWith('"') && clean.length >= 2) {
    try {
      const parsed = JSON.parse(clean) as unknown;
      return typeof parsed === "string" ? parsed : undefined;
    } catch {
      return clean.slice(1, -1);
    }
  }
  if (clean.startsWith("'") && clean.endsWith("'") && clean.length >= 2) {
    return clean.slice(1, -1);
  }
  return undefined;
}

export function inspectTomlMcpServer(raw: string): { configured: boolean; command?: string } {
  const { lines } = splitLinesPreserveEol(raw);
  let inGemweb = false;
  let configured = false;
  let command: string | undefined;

  for (const line of lines) {
    if (isTomlHeaderLine(line)) {
      inGemweb = isGemwebBaseSegments(parseTomlHeaderSegments(line));
      if (inGemweb) {
        configured = true;
      }
      continue;
    }
    if (!inGemweb) continue;
    const stripped = stripTomlInlineComment(line).trim();
    const match = /^command\s*=\s*(.+)$/.exec(stripped);
    if (match?.[1]) {
      command = extractTomlStringLiteral(match[1]) ?? command;
    }
  }

  return {
    configured,
    ...(command !== undefined ? { command } : {}),
  };
}

function countBracketDelta(lineWithoutComment: string): number {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  let delta = 0;

  for (let i = 0; i < lineWithoutComment.length; i += 1) {
    const ch = lineWithoutComment[i]!;
    if (inDouble) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (ch === '"') inDouble = true;
    else if (ch === "'") inSingle = true;
    else if (ch === "[") delta += 1;
    else if (ch === "]") delta -= 1;
  }

  return delta;
}

export function upsertTomlMcpServer(
  raw: string,
  entry: McpServerEntry,
): { content: string; changed: boolean } {
  const { lines, eol } = splitLinesPreserveEol(raw);
  const commandLine = `command = ${JSON.stringify(entry.command)}`;
  const argsLine = `args = ${JSON.stringify(entry.args)}`;

  let baseStart = -1;
  let baseEnd = lines.length;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (!isTomlHeaderLine(line)) continue;
    const segs = parseTomlHeaderSegments(line);
    if (baseStart === -1) {
      if (isGemwebBaseSegments(segs)) {
        baseStart = i;
      }
    } else {
      baseEnd = i;
      break;
    }
  }

  if (baseStart !== -1) {
    const preservedBody: string[] = [];
    let i = baseStart + 1;
    while (i < baseEnd) {
      const line = lines[i]!;
      const stripped = stripTomlInlineComment(line).trim();
      if (/^(?:command|args)\s*=/.test(stripped)) {
        let depth = countBracketDelta(stripped);
        i += 1;
        while (depth > 0 && i < baseEnd) {
          depth += countBracketDelta(stripTomlInlineComment(lines[i]!));
          i += 1;
        }
        continue;
      }
      preservedBody.push(line);
      i += 1;
    }

    // Strip leading empty lines inside section so command/args sit neatly under the header.
    while (preservedBody.length > 0 && preservedBody[0]!.trim() === "") {
      preservedBody.shift();
    }

    const updatedSection = [lines[baseStart]!, commandLine, argsLine, ...preservedBody];
    const nextLines = [...lines.slice(0, baseStart), ...updatedSection, ...lines.slice(baseEnd)];
    const nextContent = `${nextLines.join(eol)}${eol}`;
    return {
      content: nextContent,
      changed: raw !== nextContent,
    };
  }

  const nextLines = [...lines];
  while (nextLines.length > 0 && nextLines[nextLines.length - 1]!.trim() === "") {
    nextLines.pop();
  }
  if (nextLines.length > 0) {
    nextLines.push("");
  }
  nextLines.push("[mcp_servers.gemweb]", commandLine, argsLine);

  const nextContent = `${nextLines.join(eol)}${eol}`;
  return {
    content: nextContent,
    changed: raw !== nextContent,
  };
}

export function removeTomlMcpServer(raw: string): { content: string; removed: boolean } {
  const { lines, eol } = splitLinesPreserveEol(raw);
  const kept: string[] = [];
  let skippingGemweb = false;
  let removed = false;

  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (isTomlHeaderLine(line)) {
      const segs = parseTomlHeaderSegments(line);
      if (isGemwebBaseSegments(segs) || isGemwebSubtableSegments(segs)) {
        skippingGemweb = true;
        removed = true;
        i += 1;
        continue;
      }
      skippingGemweb = false;
      kept.push(line);
      i += 1;
      continue;
    }

    if (skippingGemweb) {
      // Preserve comment blocks that directly preface the next non-gemweb table header.
      if (line.trim().startsWith("#")) {
        let j = i;
        while (j < lines.length && lines[j]!.trim().startsWith("#")) {
          j += 1;
        }
        if (j < lines.length && isTomlHeaderLine(lines[j]!)) {
          const nextSegs = parseTomlHeaderSegments(lines[j]!);
          if (!isGemwebBaseSegments(nextSegs) && !isGemwebSubtableSegments(nextSegs)) {
            if (kept.length > 0 && kept[kept.length - 1]!.trim() !== "") {
              kept.push("");
            }
            for (let k = i; k < j; k += 1) {
              kept.push(lines[k]!);
            }
            skippingGemweb = false;
            i = j;
            continue;
          }
        }
      }
      i += 1;
      continue;
    }

    kept.push(line);
    i += 1;
  }

  if (!removed) {
    return { content: raw, removed: false };
  }

  const collapsed: string[] = [];
  let prevBlank = true;
  for (const line of kept) {
    const isBlank = line.trim() === "";
    if (isBlank && prevBlank) continue;
    collapsed.push(line);
    prevBlank = isBlank;
  }
  while (collapsed.length > 0 && collapsed[collapsed.length - 1]!.trim() === "") {
    collapsed.pop();
  }

  const nextContent = collapsed.length > 0 ? `${collapsed.join(eol)}${eol}` : "";
  return {
    content: nextContent,
    removed: true,
  };
}

function getEnvContext(opts: SetupEnvOptions): {
  home: string;
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
} {
  return {
    home: opts.homeDir ?? homedir(),
    platform: opts.platform ?? process.platform,
    env: opts.env ?? process.env,
  };
}

function inspectClientStatus(descriptor: ClientDescriptor, opts: SetupEnvOptions): SetupClientStatus {
  const ctx = getEnvContext(opts);
  const { configPath, detected } = descriptor.resolvePaths(ctx);

  let configured = false;
  let command: string | undefined;

  if (existsSync(configPath)) {
    const raw = readFileSync(configPath, "utf8");
    if (descriptor.format === "json") {
      try {
        const res = inspectJsonMcpServer(raw, configPath);
        configured = res.configured;
        command = res.command;
      } catch {
        configured = false;
      }
    } else {
      const res = inspectTomlMcpServer(raw);
      configured = res.configured;
      command = res.command;
    }
  }

  let skillInstalled = false;
  if (descriptor.skillTarget) {
    const { destPath } = resolveSkillInstallPath({
      target: descriptor.skillTarget,
      homeDir: ctx.home,
    });
    skillInstalled = existsSync(destPath);
  }

  return {
    id: descriptor.id,
    name: descriptor.name,
    format: descriptor.format,
    configPath,
    detected,
    configured,
    ...(command !== undefined ? { command } : {}),
    skillTarget: descriptor.skillTarget,
    skillInstalled,
  };
}

export function listSetupClients(opts: SetupEnvOptions = {}): SetupListResult {
  const clients = CLIENT_DESCRIPTORS.map((descriptor) => inspectClientStatus(descriptor, opts));
  return { ok: true, clients };
}

export async function setupAddClients(
  target: string,
  opts: SetupAddOptions = {},
): Promise<SetupAddResult> {
  const parsed = parseSetupTargets(target);
  const ctx = getEnvContext(opts);
  const dryRun = Boolean(opts.dryRun);
  const withSkill = opts.withSkill !== false;

  const targetIds: SetupClientId[] = parsed.all
    ? CLIENT_DESCRIPTORS.filter((d) => d.resolvePaths(ctx).detected).map((d) => d.id)
    : parsed.clients;

  const server = await resolveMcpServerEntry({
    useNpx: opts.useNpx,
    command: opts.command,
  });

  const configured: SetupConfiguredEntry[] = [];
  for (const id of targetIds) {
    const descriptor = DESCRIPTOR_BY_ID.get(id)!;
    const { configPath } = descriptor.resolvePaths(ctx);
    const existingRaw = existsSync(configPath) ? readFileSync(configPath, "utf8") : "";

    const updated =
      descriptor.format === "json"
        ? upsertJsonMcpServer(existingRaw, server, configPath)
        : upsertTomlMcpServer(existingRaw, server);

    if (!dryRun && updated.changed) {
      atomicWriteText(configPath, updated.content);
    }

    configured.push({
      client: descriptor.id,
      name: descriptor.name,
      format: descriptor.format,
      configPath,
      changed: updated.changed,
      command: server.command,
      args: [...server.args],
    });
  }

  const skills: SetupSkillEntry[] = [];
  if (withSkill) {
    const skillTargets: SkillTarget[] = [];
    const seenPaths = new Set<string>();

    const maybeQueueSkill = (skillTarget: SkillTarget): void => {
      const { destPath } = resolveSkillInstallPath({
        target: skillTarget,
        homeDir: ctx.home,
      });
      if (!seenPaths.has(destPath)) {
        seenPaths.add(destPath);
        skillTargets.push(skillTarget);
      }
    };

    for (const id of targetIds) {
      const descriptor = DESCRIPTOR_BY_ID.get(id)!;
      if (descriptor.skillTarget) {
        maybeQueueSkill(descriptor.skillTarget);
      }
    }

    if (parsed.all) {
      maybeQueueSkill("agents");
    }

    for (const skillTarget of skillTargets) {
      if (dryRun) {
        const { destPath } = resolveSkillInstallPath({
          target: skillTarget,
          homeDir: ctx.home,
        });
        skills.push({
          target: skillTarget,
          installedPath: destPath,
          dryRun: true,
        });
      } else {
        const installed = installSkill({
          target: skillTarget,
          homeDir: ctx.home,
        });
        skills.push({
          target: installed.target,
          installedPath: installed.installedPath,
          bytes: installed.bytes,
        });
      }
    }
  }

  return {
    ok: true,
    dryRun,
    server,
    configured,
    skills,
  };
}

export function setupRemoveClients(
  target: string,
  opts: SetupRemoveOptions = {},
): SetupRemoveResult {
  const parsed = parseSetupTargets(target);
  const ctx = getEnvContext(opts);
  const dryRun = Boolean(opts.dryRun);

  const statuses = listSetupClients(opts).clients;
  const targetIds: SetupClientId[] = parsed.all
    ? statuses.filter((s) => s.configured).map((s) => s.id)
    : parsed.clients;

  const results: SetupRemovedEntry[] = [];
  for (const id of targetIds) {
    const descriptor = DESCRIPTOR_BY_ID.get(id)!;
    const { configPath } = descriptor.resolvePaths(ctx);

    if (!existsSync(configPath)) {
      results.push({
        client: descriptor.id,
        name: descriptor.name,
        format: descriptor.format,
        configPath,
        removed: false,
      });
      continue;
    }

    const raw = readFileSync(configPath, "utf8");
    const next =
      descriptor.format === "json"
        ? removeJsonMcpServer(raw, configPath)
        : removeTomlMcpServer(raw);

    if (!dryRun && next.removed) {
      atomicWriteText(configPath, next.content);
    }

    results.push({
      client: descriptor.id,
      name: descriptor.name,
      format: descriptor.format,
      configPath,
      removed: next.removed,
    });
  }

  return {
    ok: true,
    dryRun,
    results,
  };
}
