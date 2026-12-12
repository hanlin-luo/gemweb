import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Command, CommanderError } from "commander";
import {
  getBrowserDaemonStatus,
  runIdleWatchdog,
  stopBrowserDaemon,
} from "./browser/daemon.js";
import {
  createProfile,
  deleteProfile,
  listProfiles,
  resolveProfileName,
  setActiveProfile,
} from "./config/profiles.js";
import {
  EXIT_CODES,
  ValidationError,
  formatErrorPayload,
  toGemwebError,
} from "./errors.js";
import { startMcpServer } from "./mcp/server.js";
import { checkProfileStatus, loginProfile } from "./services/auth.js";
import { chatWithGemini } from "./services/chat.js";
import { runDoctor } from "./services/doctor.js";
import { generateImage } from "./services/image.js";
import { fetchLimits, type SingleProfileLimitsResult } from "./services/limits.js";
import { generateMusic } from "./services/music.js";
import { listSetupClients, setupAddClients, setupRemoveClients } from "./services/setup.js";
import { installSkill, readBundledSkill, type SkillTarget } from "./services/skill.js";

interface GlobalCliOptions {
  profile?: string;
  json?: boolean;
  headed?: boolean;
  daemon?: boolean;
  browser?: string;
  verbose?: boolean;
}

function readPackageVersion(): string {
  try {
    const pkgPath = fileURLToPath(new URL("../package.json", import.meta.url));
    const parsed = JSON.parse(readFileSync(pkgPath, "utf8")) as { version?: string };
    return parsed.version ?? "0.1.0";
  } catch {
    return "0.1.0";
  }
}

function parsePositiveFloat(raw: string | undefined, flagName: string): number | undefined {
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new ValidationError(`Invalid value for ${flagName}: '${raw}'. Expected a positive number.`);
  }
  return value;
}

function parsePositiveInt(raw: string | undefined, flagName: string): number {
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new ValidationError(`Invalid value for ${flagName}: '${raw ?? ""}'. Expected a positive integer.`);
  }
  return value;
}

function writeOut(text: string): void {
  process.stdout.write(text.endsWith("\n") ? text : `${text}\n`);
}

function writeErr(text: string): void {
  process.stderr.write(text.endsWith("\n") ? text : `${text}\n`);
}

function printJson(payload: unknown): void {
  writeOut(JSON.stringify(payload, null, 2));
}

function formatResetDuration(seconds: number | null): string {
  if (seconds === null) return "-";
  if (seconds <= 0) return "now";
  const hours = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

function formatSingleLimitsText(result: SingleProfileLimitsResult): string {
  const lines: string[] = [];
  lines.push(`Profile: ${result.profile}${result.email ? ` (${result.email})` : ""}`);
  if (result.limits.length === 0) {
    lines.push("  No quota entries returned.");
    return lines.join("\n");
  }
  for (const item of result.limits) {
    const quotaStr =
      item.limit !== null && item.remaining !== null
        ? `${item.remaining}/${item.limit} remaining`
        : item.usedPct !== null
          ? `${item.usedPct}% used`
          : "unknown";
    const status = item.exhausted ? " [EXHAUSTED]" : "";
    const reset = item.resetInSeconds !== null ? ` (resets in ${formatResetDuration(item.resetInSeconds)})` : "";
    lines.push(`  [${item.featureId}] ${item.feature}: ${quotaStr}${status}${reset}`);
  }
  return lines.join("\n");
}

export function createCli(): Command {
  const program = new Command();

  program
    .name("gemweb")
    .description("Browser-native CLI and stdio MCP server for Gemini Web.")
    .version(readPackageVersion(), "-v, --version", "Output the version number")
    .option("-p, --profile <name>", "Profile name to use")
    .option("--json", "Emit machine-readable JSON output")
    .option("--headed", "Launch Chrome in visible headed mode")
    .option("--no-daemon", "Run without reusing the background browser daemon")
    .option("--browser <path-or-name>", "Preferred Chrome/Chromium binary path or name")
    .option("--verbose", "Enable verbose diagnostic logging to stderr");

  const globalsOf = (cmd: Command): GlobalCliOptions => cmd.optsWithGlobals<GlobalCliOptions>();
  const isNoDaemon = (g: GlobalCliOptions): boolean => g.daemon === false;

  program
    .command("login")
    .description("Open a visible Chrome window to sign in to Gemini Web for a profile")
    .option("--timeout <sec>", "Sign-in timeout in seconds (default: 300)")
    .action(async (opts: { timeout?: string }, cmd: Command) => {
      const g = globalsOf(cmd);
      const result = await loginProfile({
        profile: g.profile,
        timeoutSec: parsePositiveFloat(opts.timeout, "--timeout"),
        browserPath: g.browser,
        verbose: g.verbose,
      });
      if (g.json) {
        printJson(result);
      } else {
        writeOut(`Signed in to profile '${result.profile}' as ${result.email}`);
      }
    });

  const profilesCmd = program.command("profiles").description("Manage local Gemini Web profiles");

  profilesCmd
    .command("list")
    .description("List configured profiles")
    .action((_opts: unknown, cmd: Command) => {
      const g = globalsOf(cmd);
      const activeProfile = resolveProfileName();
      const profiles = listProfiles();
      if (g.json) {
        printJson({ ok: true, activeProfile, profiles });
        return;
      }
      if (profiles.length === 0) {
        writeOut(`No profiles found (active default: '${activeProfile}'). Run \`gemweb login\`.`);
        return;
      }
      for (const p of profiles) {
        const marker = p.active ? "*" : " ";
        const email = p.email ? ` <${p.email}>` : "";
        const data = p.hasBrowserData ? "session-ready" : "empty";
        writeOut(`${marker} ${p.name}${email} (${data})`);
      }
    });

  profilesCmd
    .command("create <name>")
    .description("Create a new empty profile")
    .action((name: string, _opts: unknown, cmd: Command) => {
      const g = globalsOf(cmd);
      const meta = createProfile(name);
      if (g.json) {
        printJson({ ok: true, profile: meta });
      } else {
        writeOut(`Created profile '${meta.name}'. Run \`gemweb login -p ${meta.name}\` to sign in.`);
      }
    });

  profilesCmd
    .command("use <name>")
    .description("Set the active default profile")
    .action((name: string, _opts: unknown, cmd: Command) => {
      const g = globalsOf(cmd);
      const cfg = setActiveProfile(name);
      if (g.json) {
        printJson({ ok: true, activeProfile: cfg.activeProfile, config: cfg });
      } else {
        writeOut(`Active profile set to '${cfg.activeProfile}'.`);
      }
    });

  profilesCmd
    .command("delete <name>")
    .description("Delete a profile and its local browser data")
    .action((name: string, _opts: unknown, cmd: Command) => {
      const g = globalsOf(cmd);
      deleteProfile(name);
      const activeProfile = resolveProfileName();
      if (g.json) {
        printJson({ ok: true, deleted: name, activeProfile });
      } else {
        writeOut(`Deleted profile '${name}' (active profile: '${activeProfile}').`);
      }
    });

  program
    .command("status")
    .description("Check authentication status for the active or all profiles")
    .option("--all", "Inspect all configured profiles")
    .option("--offline", "Inspect local profile metadata without launching Chrome")
    .action(async (opts: { all?: boolean; offline?: boolean }, cmd: Command) => {
      const g = globalsOf(cmd);
      const result = await checkProfileStatus({
        profile: g.profile,
        all: opts.all,
        offline: opts.offline,
        headed: g.headed,
        noDaemon: isNoDaemon(g),
        browserPath: g.browser,
        verbose: g.verbose,
      });
      if (g.json) {
        printJson(result);
        return;
      }
      if (result.profiles.length === 0) {
        writeOut("No profiles configured.");
        return;
      }
      for (const entry of result.profiles) {
        const marker = entry.active ? "*" : " ";
        const state =
          entry.signedIn === null
            ? entry.hasBrowserData
              ? "offline(has-data)"
              : "offline(empty)"
            : entry.signedIn
              ? "signed-in"
              : "signed-out";
        const email = entry.email ? ` <${entry.email}>` : "";
        const errNote = entry.error ? ` — ${entry.error}` : "";
        writeOut(`${marker} ${entry.profile}: ${state}${email}${errNote}`);
      }
    });

  program
    .command("limits")
    .description("Fetch Gemini Web feature quotas and reset windows")
    .option("--all", "Fetch limits for all configured profiles")
    .action(async (opts: { all?: boolean }, cmd: Command) => {
      const g = globalsOf(cmd);
      const result = await fetchLimits({
        profile: g.profile,
        all: opts.all,
        headed: g.headed,
        noDaemon: isNoDaemon(g),
        browserPath: g.browser,
        verbose: g.verbose,
      });
      if (g.json) {
        printJson(result);
        return;
      }
      if ("profiles" in result) {
        const blocks = result.profiles.map((entry) =>
          entry.ok
            ? formatSingleLimitsText(entry)
            : `Profile: ${entry.profile}\n  Error [${entry.code}]: ${entry.error}`,
        );
        writeOut(blocks.join("\n\n"));
      } else {
        writeOut(formatSingleLimitsText(result));
      }
    });

  program
    .command("image <prompt>")
    .description("Generate full-resolution images with Gemini Web")
    .option("-m, --model <model>", "Image model (nb3, neon, pro, flash, nb2, fast, hydrogen, auto)")
    .option("-t, --thinking <level>", "Thinking level (low, medium, high)")
    .option("-a, --aspect <ratio>", "Aspect ratio (1:1, 3:4, 4:3, 9:16, 16:9)")
    .option("-f, --format <format>", "Output format (png, jpeg, webp)")
    .option("-r, --ref <path...>", "Reference image file path(s)")
    .option("-o, --out <path>", "Output file path")
    .option("--out-dir <dir>", "Output directory when --out is omitted")
    .option("--overwrite", "Overwrite existing output file(s)")
    .option("--timeout <sec>", "Generation timeout in seconds")
    .option("--dry-run", "Validate options and show planned output without launching Chrome")
    .action(
      async (
        prompt: string,
        opts: {
          model?: string;
          thinking?: string;
          aspect?: string;
          format?: string;
          ref?: string[];
          out?: string;
          outDir?: string;
          overwrite?: boolean;
          timeout?: string;
          dryRun?: boolean;
        },
        cmd: Command,
      ) => {
        const g = globalsOf(cmd);
        const result = await generateImage({
          prompt,
          model: opts.model,
          thinking: opts.thinking,
          aspect: opts.aspect,
          format: opts.format,
          ref: opts.ref,
          out: opts.out,
          outDir: opts.outDir,
          overwrite: opts.overwrite,
          profile: g.profile,
          headed: g.headed,
          noDaemon: isNoDaemon(g),
          timeoutSec: parsePositiveFloat(opts.timeout, "--timeout"),
          dryRun: opts.dryRun,
          browserPath: g.browser,
          verbose: g.verbose,
        });
        if (g.json) {
          printJson(result);
          return;
        }
        if ("dryRun" in result) {
          writeOut(
            `[dry-run] profile=${result.profile} model=${result.model} thinking=${result.thinking}` +
              `${result.aspect ? ` aspect=${result.aspect}` : ""} format=${result.format} out=${result.plannedOut}`,
          );
          return;
        }
        for (let i = 0; i < result.files.length; i += 1) {
          const file = result.files[i]!;
          const dim = result.dimensions[i] ?? "unknown";
          writeOut(`${file} (${dim})`);
        }
        writeOut(
          `Done in ${result.elapsedSec}s [${result.model}/${result.thinking}${result.cid ? ` cid=${result.cid}` : ""}]`,
        );
      },
    );

  program
    .command("music [prompt]")
    .description("Generate music tracks with Gemini Web (Lyria 3.5)")
    .option("-o, --out <path>", "Output file path ending in .mp3 or .mp4")
    .option("--wav <path>", "Optional 48kHz WAV transcode output path (requires ffmpeg)")
    .option("-L, --length <length>", "Track length (short, standard)")
    .option("-V, --vocals <vocals>", "Vocals mode (instrumental, vocals, custom)")
    .option("-g, --genre <genre>", "Music genre")
    .option("-T, --template <name>", "Lyria music template name")
    .option("-m, --model <model>", "Model (neon, pro, argon, flash, hydrogen, thinking, lite, auto)")
    .option("-t, --thinking <level>", "Thinking level (low, medium, high)")
    .option("--overwrite", "Overwrite existing output file(s)")
    .option("--timeout <sec>", "Generation timeout in seconds")
    .option("--dry-run", "Validate options and show planned output without launching Chrome")
    .action(
      async (
        prompt: string | undefined,
        opts: {
          out?: string;
          wav?: string;
          length?: string;
          vocals?: string;
          genre?: string;
          template?: string;
          model?: string;
          thinking?: string;
          overwrite?: boolean;
          timeout?: string;
          dryRun?: boolean;
        },
        cmd: Command,
      ) => {
        const g = globalsOf(cmd);
        const result = await generateMusic({
          prompt,
          out: opts.out ?? "",
          wav: opts.wav,
          length: opts.length,
          vocals: opts.vocals,
          genre: opts.genre,
          template: opts.template,
          model: opts.model,
          thinking: opts.thinking,
          overwrite: opts.overwrite,
          profile: g.profile,
          headed: g.headed,
          noDaemon: isNoDaemon(g),
          timeoutSec: parsePositiveFloat(opts.timeout, "--timeout"),
          dryRun: opts.dryRun,
          browserPath: g.browser,
          verbose: g.verbose,
        });
        if (g.json) {
          printJson(result);
          return;
        }
        if ("dryRun" in result) {
          writeOut(
            `[dry-run] profile=${result.profile} model=${result.model} thinking=${result.thinking}` +
              ` length=${result.length} vocals="${result.vocals}" out=${result.out}`,
          );
          return;
        }
        writeOut(`${result.out} (${result.durationSec.toFixed(1)}s)`);
        if (result.wav) {
          writeOut(`WAV: ${result.wav}`);
        }
        if (result.trackTitle) {
          writeOut(`Title: ${result.trackTitle}`);
        }
        writeOut(`Done in ${result.elapsedSec}s [${result.model}/${result.thinking}]`);
      },
    );

  program
    .command("chat <prompt>")
    .description("Send a prompt to Gemini Web chat")
    .option("-m, --model <model>", "Chat model (neon, pro, argon, flash, fast, hydrogen, thinking, lite, auto)")
    .option("-t, --thinking <level>", "Thinking level (low, medium, high)")
    .option("-f, --file <path...>", "Attachment file path(s)")
    .option("-c, --cid <cid>", "Continue an existing conversation ID")
    .option("--timeout <sec>", "Response timeout in seconds")
    .option("--dry-run", "Validate options without launching Chrome")
    .action(
      async (
        prompt: string,
        opts: {
          model?: string;
          thinking?: string;
          file?: string[];
          cid?: string;
          timeout?: string;
          dryRun?: boolean;
        },
        cmd: Command,
      ) => {
        const g = globalsOf(cmd);
        const result = await chatWithGemini({
          prompt,
          model: opts.model,
          thinking: opts.thinking,
          files: opts.file,
          cid: opts.cid,
          profile: g.profile,
          headed: g.headed,
          noDaemon: isNoDaemon(g),
          timeoutSec: parsePositiveFloat(opts.timeout, "--timeout"),
          dryRun: opts.dryRun,
          browserPath: g.browser,
          verbose: g.verbose,
        });
        if (g.json) {
          printJson(result);
          return;
        }
        if ("dryRun" in result) {
          writeOut(
            `[dry-run] profile=${result.profile} model=${result.model} thinking=${result.thinking}` +
              `${result.cid ? ` cid=${result.cid}` : ""}`,
          );
          return;
        }
        writeOut(result.text);
      },
    );

  program
    .command("mcp")
    .description("Start the gemweb stdio MCP server")
    .action(async () => {
      await startMcpServer();
    });

  const setupCmd = program
    .command("setup")
    .description("Configure gemweb MCP server & bundled Agent Skill for AI coding clients");

  setupCmd
    .command("list")
    .description("Show detected AI clients and current gemweb MCP/Skill status")
    .action((_opts: unknown, cmd: Command) => {
      const g = globalsOf(cmd);
      const result = listSetupClients();
      if (g.json) {
        printJson(result);
        return;
      }
      for (const client of result.clients) {
        const mcpState = client.configured
          ? "configured"
          : client.detected
            ? "detected"
            : "not-detected";
        const skillNote = client.skillTarget
          ? `, skill=${client.skillInstalled ? "installed" : "missing"}`
          : "";
        writeOut(`${client.id.padEnd(15)} ${client.name.padEnd(15)} [${mcpState}${skillNote}] -> ${client.configPath}`);
      }
    });

  setupCmd
    .command("add <target>")
    .description("Register gemweb MCP server & Skill (all, claude, cursor, codex, antigravity, claude-desktop, windsurf)")
    .option("--no-skill", "Skip installing bundled SKILL.md")
    .option("--npx", "Configure MCP server command as `npx -y gemweb mcp`")
    .option("--command <cmd>", "Configure MCP server with a custom `gemweb` executable path")
    .option("--dry-run", "Show planned config & skill changes without writing files")
    .action(
      async (
        target: string,
        opts: {
          skill?: boolean;
          npx?: boolean;
          command?: string;
          dryRun?: boolean;
        },
        cmd: Command,
      ) => {
        const g = globalsOf(cmd);
        const result = await setupAddClients(target, {
          withSkill: opts.skill,
          useNpx: opts.npx,
          command: opts.command,
          dryRun: opts.dryRun,
        });
        if (g.json) {
          printJson(result);
          return;
        }
        const prefix = result.dryRun ? "[dry-run] " : "";
        if (result.configured.length === 0) {
          writeOut(
            `${prefix}No supported AI clients detected. Pass an explicit target, e.g. \`gemweb setup add claude\`.`,
          );
        } else {
          for (const entry of result.configured) {
            const verb = result.dryRun ? "would configure" : entry.changed ? "configured" : "up-to-date";
            writeOut(`${prefix}${entry.client} (${entry.name}): ${verb} -> ${entry.configPath}`);
          }
        }
        for (const skill of result.skills) {
          const verb = result.dryRun ? "would install" : "installed";
          writeOut(`${prefix}skill (${skill.target}): ${verb} -> ${skill.installedPath}`);
        }
      },
    );

  setupCmd
    .command("remove <target>")
    .description("Remove gemweb MCP server configuration from AI client(s) (or `all`)")
    .option("--dry-run", "Show planned removals without modifying files")
    .action((target: string, opts: { dryRun?: boolean }, cmd: Command) => {
      const g = globalsOf(cmd);
      const result = setupRemoveClients(target, { dryRun: opts.dryRun });
      if (g.json) {
        printJson(result);
        return;
      }
      const prefix = result.dryRun ? "[dry-run] " : "";
      if (result.results.length === 0) {
        writeOut(`${prefix}No configured AI clients found to remove.`);
        return;
      }
      for (const entry of result.results) {
        const status = entry.removed
          ? result.dryRun
            ? "would remove"
            : "removed"
          : "not configured";
        writeOut(`${prefix}${entry.client} (${entry.name}): ${status} (${entry.configPath})`);
      }
    });

  const skillCmd = program.command("skill").description("Inspect or install the bundled gemweb Agent Skill");

  skillCmd
    .command("show")
    .description("Print the bundled SKILL.md content")
    .action((_opts: unknown, cmd: Command) => {
      const g = globalsOf(cmd);
      const content = readBundledSkill();
      if (g.json) {
        printJson({ ok: true, content });
      } else {
        process.stdout.write(content);
      }
    });

  skillCmd
    .command("install")
    .description("Install the bundled SKILL.md for an agent harness")
    .option("--target <target>", "Install target: agents (default), claude, codex, cursor, or path", "agents")
    .option("--dir <path>", "Custom target directory or .md file path (when --target path)")
    .action((opts: { target?: string; dir?: string }, cmd: Command) => {
      const g = globalsOf(cmd);
      const result = installSkill({
        target: opts.target as SkillTarget | undefined,
        customDir: opts.dir,
      });
      if (g.json) {
        printJson(result);
      } else {
        writeOut(`Installed skill (${result.bytes} bytes) -> ${result.installedPath}`);
      }
    });

  program
    .command("doctor")
    .description("Diagnose Node, Chrome, ffmpeg/ffprobe, profiles, and browser daemon health")
    .option("--deep", "Also perform an online authentication check on the target profile")
    .action(async (opts: { deep?: boolean }, cmd: Command) => {
      const g = globalsOf(cmd);
      const result = await runDoctor({
        deep: opts.deep,
        profile: g.profile,
        headed: g.headed,
        noDaemon: isNoDaemon(g),
        browserPath: g.browser,
      });
      if (g.json) {
        printJson(result);
        return;
      }
      writeOut(`Node: ${result.nodeVersion} (${result.platform}/${result.arch})`);
      writeOut(`Home: ${result.gemwebHome}`);
      writeOut(`Active profile: ${result.config.activeProfile}`);
      writeOut(
        `Browsers: ${result.browsers.length > 0 ? result.browsers.map((b) => `${b.name} (${b.executablePath})`).join(", ") : "none detected"}`,
      );
      writeOut(
        `Audio tools: ffmpeg=${result.binaries.ffmpeg ? "yes" : "no"}, ffprobe=${result.binaries.ffprobe ? "yes" : "no"}`,
      );
      writeOut(`Profiles: ${result.profiles.length}`);
      for (const d of result.daemons) {
        writeOut(
          `  daemon[${d.profile}]: ${d.running ? (d.responsive ? "running" : "unresponsive") : "stopped"}` +
            `${d.state ? ` (pid=${d.state.pid} port=${d.state.port})` : ""}`,
        );
      }
      if (result.issues.length > 0) {
        writeOut("Issues:");
        for (const issue of result.issues) {
          writeOut(`  - ${issue}`);
        }
      } else {
        writeOut("All checks passed.");
      }
    });

  const browserCmd = program.command("browser").description("Inspect or stop background browser daemons");

  browserCmd
    .command("status")
    .description("Show background browser daemon status")
    .option("--all", "Show daemon status for all profiles")
    .action(async (opts: { all?: boolean }, cmd: Command) => {
      const g = globalsOf(cmd);
      const names = opts.all
        ? Array.from(new Set([...listProfiles().map((p) => p.name), resolveProfileName(g.profile)]))
        : [resolveProfileName(g.profile)];
      const daemons = [];
      for (const name of names) {
        const st = await getBrowserDaemonStatus(name);
        daemons.push({ profile: name, ...st });
      }
      if (g.json) {
        printJson(opts.all ? { ok: true, daemons } : { ok: true, ...daemons[0]! });
        return;
      }
      for (const d of daemons) {
        const label = d.running ? (d.responsive ? "running" : "unresponsive") : "stopped";
        const meta = d.state ? ` (pid=${d.state.pid} port=${d.state.port} headed=${d.state.headed})` : "";
        writeOut(`${d.profile}: ${label}${meta}`);
      }
    });

  browserCmd
    .command("stop")
    .description("Stop the background browser daemon")
    .option("--all", "Stop daemons for all profiles")
    .action(async (opts: { all?: boolean }, cmd: Command) => {
      const g = globalsOf(cmd);
      const names = opts.all
        ? Array.from(new Set([...listProfiles().map((p) => p.name), resolveProfileName(g.profile)]))
        : [resolveProfileName(g.profile)];
      const stopped: Record<string, boolean> = {};
      for (const name of names) {
        stopped[name] = await stopBrowserDaemon(name);
      }
      if (g.json) {
        printJson({ ok: true, stopped });
        return;
      }
      for (const [name, wasStopped] of Object.entries(stopped)) {
        writeOut(`${name}: ${wasStopped ? "stopped" : "not running"}`);
      }
    });

  program
    .command("_watchdog", { hidden: true })
    .description("Internal idle watchdog for background Chrome daemon")
    .requiredOption("--profile <name>", "Profile name")
    .requiredOption("--pid <pid>", "Chrome PID")
    .requiredOption("--port <port>", "CDP port")
    .requiredOption("--idle-sec <sec>", "Idle timeout in seconds")
    .action(async (opts: { profile: string; pid: string; port: string; idleSec: string }) => {
      await runIdleWatchdog({
        profile: opts.profile,
        pid: parsePositiveInt(opts.pid, "--pid"),
        port: parsePositiveInt(opts.port, "--port"),
        idleSec: parsePositiveInt(opts.idleSec, "--idle-sec"),
      });
    });

  return program;
}

function configureCommandTree(cmd: Command, jsonMode: boolean): void {
  cmd.exitOverride();
  if (jsonMode) {
    cmd.configureOutput({
      writeErr: () => {
        // Suppress raw commander stderr text when --json is set; structured error emitted below.
      },
    });
  }
  for (const sub of cmd.commands) {
    configureCommandTree(sub, jsonMode);
  }
}

export async function runCli(argv: string[] = process.argv): Promise<void> {
  const jsonMode = argv.includes("--json");
  const program = createCli();
  configureCommandTree(program, jsonMode);

  try {
    await program.parseAsync(argv);
  } catch (err) {
    if (err instanceof CommanderError) {
      if (err.code === "commander.helpDisplayed" || err.code === "commander.version") {
        process.exitCode = EXIT_CODES.OK;
        return;
      }
      const valErr = new ValidationError(err.message.replace(/^error:\s*/i, ""));
      const payload = formatErrorPayload(valErr);
      if (jsonMode) {
        writeErr(JSON.stringify(payload, null, 2));
      } else {
        writeErr(`Error [${payload.code}]: ${payload.error}`);
      }
      process.exitCode = payload.exitCode;
      return;
    }

    const gErr = toGemwebError(err);
    const payload = formatErrorPayload(gErr);
    if (jsonMode) {
      writeErr(JSON.stringify(payload, null, 2));
    } else {
      writeErr(`Error [${payload.code}]: ${payload.error}`);
      if (payload.hint) {
        writeErr(`Hint: ${payload.hint}`);
      }
    }
    process.exitCode = payload.exitCode || EXIT_CODES.UNKNOWN;
  }
}
