import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import type { Page } from "playwright-core";
import { acquireBrowserSession } from "../browser/daemon.js";
import { runMusicGeneration } from "../browser/gemini-page.js";
import {
  hasBinary,
  measureLoudness,
  probeAudio,
  transcodeWav48k,
} from "../browser/media.js";
import type { AudioProbeResult, LoudnessResult } from "../browser/types.js";
import { ensureProfile, resolveProfileName } from "../config/profiles.js";
import {
  normalizeMusicGenre,
  normalizeMusicLength,
  normalizeMusicModel,
  normalizeMusicTemplate,
  normalizeMusicVocals,
  normalizeThinkingLevel,
  type ThinkingLevel,
} from "../constants.js";
import { BrowserError, ValidationError } from "../errors.js";

export interface GenerateMusicOptions {
  prompt?: string;
  out: string;
  wav?: string;
  length?: string;
  vocals?: string;
  genre?: string;
  template?: string;
  model?: string;
  thinking?: string;
  overwrite?: boolean;
  profile?: string;
  headed?: boolean;
  noDaemon?: boolean;
  timeoutSec?: number;
  dryRun?: boolean;
  browserPath?: string;
  verbose?: boolean;
}

export interface GenerateMusicDryRunResult {
  ok: true;
  dryRun: true;
  profile: string;
  model: string;
  thinking: ThinkingLevel;
  length: "Short" | "Standard";
  vocals: string;
  genre?: string;
  template?: string;
  format: "mp3" | "mp4";
  out: string;
  wav?: string;
  timeoutSec: number;
}

export interface GenerateMusicResult
  extends Partial<AudioProbeResult>,
    Partial<LoudnessResult> {
  ok: true;
  profile: string;
  model: string;
  thinking: ThinkingLevel;
  length: "Short" | "Standard";
  vocals: string;
  genre?: string;
  template?: string;
  trackTitle?: string;
  out: string;
  wav?: string;
  durationSec: number;
  elapsedSec: number;
}

const MIN_MUSIC_FILE_BYTES = 10_240;
const MIN_MUSIC_DURATION_SEC = 5;

function moveFileSafely(srcPath: string, destPath: string): void {
  mkdirSync(dirname(destPath), { recursive: true });
  try {
    renameSync(srcPath, destPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code !== "EXDEV") throw err;
    const tmpDest = `${destPath}.${process.pid}.${Date.now()}.tmp`;
    try {
      copyFileSync(srcPath, tmpDest);
      renameSync(tmpDest, destPath);
      try {
        unlinkSync(srcPath);
      } catch {
        // Ignore cleanup of source temp file
      }
    } catch (copyErr) {
      try {
        unlinkSync(tmpDest);
      } catch {
        // Ignore cleanup
      }
      throw copyErr;
    }
  }
}

export async function generateMusic(
  opts: GenerateMusicOptions,
): Promise<GenerateMusicResult | GenerateMusicDryRunResult> {
  const prompt = opts.prompt?.trim() ?? "";
  const template = normalizeMusicTemplate(opts.template);
  if (!prompt && !template) {
    throw new ValidationError("Provide either a music prompt or `--template <name>`.");
  }

  const rawOut = opts.out?.trim() ?? "";
  if (!rawOut) {
    throw new ValidationError("Music output path (`--out`) is required and must end with `.mp3` or `.mp4`.");
  }
  const outExt = extname(rawOut).toLowerCase();
  if (outExt !== ".mp3" && outExt !== ".mp4") {
    throw new ValidationError(
      `Invalid music output path '${opts.out}'. Output filename must end with '.mp3' or '.mp4'.`,
    );
  }
  const format: "mp3" | "mp4" = outExt === ".mp4" ? "mp4" : "mp3";
  const outPath = resolve(rawOut);
  if (!opts.overwrite && existsSync(outPath)) {
    throw new ValidationError(
      `Output file already exists: ${outPath}. Pass --overwrite to replace it.`,
    );
  }

  const wavPath = opts.wav?.trim() ? resolve(opts.wav.trim()) : undefined;
  if (wavPath && !opts.overwrite && existsSync(wavPath)) {
    throw new ValidationError(
      `WAV output file already exists: ${wavPath}. Pass --overwrite to replace it.`,
    );
  }

  if (opts.timeoutSec !== undefined && (!Number.isFinite(opts.timeoutSec) || opts.timeoutSec <= 0)) {
    throw new ValidationError(`Invalid timeout '${opts.timeoutSec}'. Must be a positive number of seconds.`);
  }

  const profile = resolveProfileName(opts.profile);
  const modelSpec = normalizeMusicModel(opts.model ?? "neon");
  const thinking = normalizeThinkingLevel(opts.thinking, "high");
  const length = normalizeMusicLength(opts.length);
  const vocals = normalizeMusicVocals(opts.vocals);
  const genre = normalizeMusicGenre(opts.genre);
  const timeoutMs = opts.timeoutSec
    ? Math.round(opts.timeoutSec * 1000)
    : thinking === "high"
      ? 600_000
      : 300_000;

  if (opts.dryRun) {
    return {
      ok: true,
      dryRun: true,
      profile,
      model: modelSpec.key,
      thinking,
      length,
      vocals,
      ...(genre ? { genre } : {}),
      ...(template ? { template } : {}),
      format,
      out: outPath,
      ...(wavPath ? { wav: wavPath } : {}),
      timeoutSec: Math.round(timeoutMs / 1000),
    };
  }

  const hasFfmpeg = await hasBinary("ffmpeg");
  if (wavPath && !hasFfmpeg) {
    throw new ValidationError(
      "Requested `--wav` transcode requires `ffmpeg`, which was not found in PATH.",
      "Install ffmpeg (e.g. `brew install ffmpeg` on macOS or `apt install ffmpeg` on Linux) and retry.",
    );
  }
  const hasFfprobe = await hasBinary("ffprobe");

  const startedAt = Date.now();
  ensureProfile(profile);
  let downloadDir: string | undefined;
  let session: Awaited<ReturnType<typeof acquireBrowserSession>> | undefined;
  let page: Page | undefined;

  try {
    downloadDir = mkdtempSync(join(tmpdir(), "gemweb-music-dl-"));
    session = await acquireBrowserSession({
      profile,
      headed: opts.headed,
      noDaemon: opts.noDaemon,
      browserPath: opts.browserPath,
      verbose: opts.verbose,
    });

    const activePage: Page = await session.newPage();
    page = activePage;

    const genResult = await runMusicGeneration(activePage, {
      prompt,
      modelKey: modelSpec.key,
      thinking,
      length,
      vocals,
      ...(genre ? { genre } : {}),
      ...(template ? { template } : {}),
      format,
      downloadDir,
      timeoutMs,
    });
    session.touchActivity();

    const fileStat = statSync(genResult.downloadedPath);
    if (fileStat.size < MIN_MUSIC_FILE_BYTES) {
      throw new BrowserError(
        `Downloaded music file is unexpectedly small (${fileStat.size} bytes, minimum ${MIN_MUSIC_FILE_BYTES} bytes).`,
      );
    }

    let probe: AudioProbeResult | undefined;
    if (hasFfprobe) {
      const probed: AudioProbeResult = await probeAudio(genResult.downloadedPath);
      probe = probed;
      if (probed.durationSec <= MIN_MUSIC_DURATION_SEC) {
        throw new BrowserError(
          `Downloaded music track is too short (${probed.durationSec.toFixed(2)}s, expected > ${MIN_MUSIC_DURATION_SEC}s).`,
        );
      }
    }

    moveFileSafely(genResult.downloadedPath, outPath);

    let loudness: LoudnessResult | undefined;
    if (hasFfmpeg) {
      loudness = await measureLoudness(outPath);
      if (wavPath) {
        mkdirSync(dirname(wavPath), { recursive: true });
        await transcodeWav48k(outPath, wavPath);
      }
    }

    const durationSec = probe?.durationSec ?? genResult.durationSec;
    const elapsedSec = Number(((Date.now() - startedAt) / 1000).toFixed(2));

    return {
      ok: true,
      profile,
      model: modelSpec.key,
      thinking,
      length,
      vocals,
      ...(genre ? { genre } : {}),
      ...(template ? { template } : {}),
      ...(genResult.trackTitle ? { trackTitle: genResult.trackTitle } : {}),
      out: outPath,
      ...(wavPath ? { wav: wavPath } : {}),
      ...(probe ?? {}),
      ...(loudness ?? {}),
      durationSec,
      elapsedSec,
    };
  } finally {
    if (page) {
      try {
        await page.close();
      } catch {
        // Ignore close errors
      }
    }
    if (session) {
      await session.release();
    }
    if (downloadDir) {
      try {
        rmSync(downloadDir, { recursive: true, force: true });
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}
