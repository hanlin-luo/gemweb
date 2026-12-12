import {
  accessSync,
  constants as fsConstants,
  existsSync,
  mkdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import type { Page } from "playwright-core";
import { acquireBrowserSession } from "../browser/daemon.js";
import { runImageGeneration } from "../browser/gemini-page.js";
import { downloadImageInPage } from "../browser/media.js";
import type { DownloadedImage } from "../browser/types.js";
import { ensureProfile, resolveProfileName } from "../config/profiles.js";
import {
  IMAGE_FORMAT_EXTENSIONS,
  normalizeImageAspect,
  normalizeImageFormat,
  normalizeImageModel,
  normalizeThinkingLevel,
  type ImageAspect,
  type ImageFormat,
  type ThinkingLevel,
} from "../constants.js";
import { BrowserError, ValidationError } from "../errors.js";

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

const DEFAULT_IMAGE_TIMEOUT_MS = 240_000;

const VALID_EXTENSIONS_BY_FORMAT: Record<ImageFormat, readonly string[]> = {
  png: [".png"],
  jpeg: [".jpg", ".jpeg"],
  webp: [".webp"],
};

function inferFormatFromOutPath(outPath?: string): ImageFormat | undefined {
  if (!outPath) return undefined;
  const ext = extname(outPath).toLowerCase();
  if (ext === ".png") return "png";
  if (ext === ".jpg" || ext === ".jpeg") return "jpeg";
  if (ext === ".webp") return "webp";
  return undefined;
}

function validateRefFiles(refs?: string[]): string[] {
  if (!refs || refs.length === 0) return [];
  return refs.map((rawPath) => {
    const abs = resolve(rawPath);
    if (!existsSync(abs)) {
      throw new ValidationError(`Reference file not found: ${abs}`);
    }
    let st;
    try {
      st = statSync(abs);
    } catch (err) {
      throw new ValidationError(`Cannot inspect reference file: ${abs}`, undefined, err);
    }
    if (!st.isFile()) {
      throw new ValidationError(`Reference path is not a regular file: ${abs}`);
    }
    if (st.size <= 0) {
      throw new ValidationError(`Reference file is empty: ${abs}`);
    }
    try {
      accessSync(abs, fsConstants.R_OK);
    } catch (err) {
      throw new ValidationError(`Reference file is not readable: ${abs}`, undefined, err);
    }
    return abs;
  });
}

function resolveBaseOutPath(
  opts: { out?: string; outDir?: string; overwrite?: boolean },
  format: ImageFormat,
): string {
  const defaultExt = IMAGE_FORMAT_EXTENSIONS[format];
  if (opts.out && opts.out.trim() !== "") {
    const rawOut = resolve(opts.out.trim());
    const curExt = extname(rawOut).toLowerCase();
    let finalOut = rawOut;
    if (!curExt) {
      finalOut = `${rawOut}${defaultExt}`;
    } else if (!VALID_EXTENSIONS_BY_FORMAT[format].includes(curExt)) {
      throw new ValidationError(
        `Output extension '${curExt}' does not match format '${format}' (expected ${VALID_EXTENSIONS_BY_FORMAT[format].join(" or ")}).`,
      );
    }
    if (!opts.overwrite && existsSync(finalOut)) {
      throw new ValidationError(
        `Output file already exists: ${finalOut}. Pass --overwrite to replace it.`,
      );
    }
    return finalOut;
  }

  const outDir = resolve(opts.outDir?.trim() || ".");
  return join(outDir, `gemweb-${Date.now()}${defaultExt}`);
}

function expandOutputPaths(baseOut: string, count: number, overwrite: boolean): string[] {
  if (count <= 1) {
    if (!overwrite && existsSync(baseOut)) {
      throw new ValidationError(
        `Output file already exists: ${baseOut}. Pass --overwrite to replace it.`,
      );
    }
    return [baseOut];
  }

  const dir = dirname(baseOut);
  const ext = extname(baseOut);
  const stem = basename(baseOut, ext);
  const paths: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const candidate = join(dir, `${stem}_${i + 1}${ext}`);
    if (!overwrite && existsSync(candidate)) {
      throw new ValidationError(
        `Output file already exists: ${candidate}. Pass --overwrite to replace it.`,
      );
    }
    paths.push(candidate);
  }
  return paths;
}

export async function generateImage(
  opts: GenerateImageOptions,
): Promise<GenerateImageResult | GenerateImageDryRunResult> {
  const prompt = opts.prompt?.trim() ?? "";
  if (!prompt) {
    throw new ValidationError("Image prompt cannot be empty.");
  }

  if (opts.timeoutSec !== undefined && (!Number.isFinite(opts.timeoutSec) || opts.timeoutSec <= 0)) {
    throw new ValidationError(`Invalid timeout '${opts.timeoutSec}'. Must be a positive number of seconds.`);
  }

  const profile = resolveProfileName(opts.profile);
  const modelSpec = normalizeImageModel(opts.model);
  const thinking = normalizeThinkingLevel(opts.thinking, modelSpec.defaultThinking);
  const aspect = normalizeImageAspect(opts.aspect);
  const format = normalizeImageFormat(opts.format ?? inferFormatFromOutPath(opts.out) ?? "png");
  const refFiles = validateRefFiles(opts.ref);
  const plannedOut = resolveBaseOutPath(
    { out: opts.out, outDir: opts.outDir, overwrite: opts.overwrite },
    format,
  );

  if (opts.dryRun) {
    return {
      ok: true,
      dryRun: true,
      profile,
      model: modelSpec.key,
      thinking,
      ...(aspect ? { aspect } : {}),
      format,
      refFiles,
      plannedOut,
    };
  }

  const timeoutMs = opts.timeoutSec ? Math.round(opts.timeoutSec * 1000) : DEFAULT_IMAGE_TIMEOUT_MS;
  const startedAt = Date.now();
  ensureProfile(profile);

  const session = await acquireBrowserSession({
    profile,
    headed: opts.headed,
    noDaemon: opts.noDaemon,
    browserPath: opts.browserPath,
    verbose: opts.verbose,
  });

  let page: Page | undefined;
  const writtenFiles: string[] = [];
  const tempFiles: string[] = [];

  try {
    const activePage: Page = await session.newPage();
    page = activePage;

    const genResult = await runImageGeneration(activePage, {
      prompt,
      modelKey: modelSpec.key,
      thinking,
      ...(aspect ? { aspect } : {}),
      ...(refFiles.length > 0 ? { refFiles } : {}),
      timeoutMs,
    });
    session.touchActivity();

    if (!genResult.urls || genResult.urls.length === 0) {
      throw new BrowserError("Gemini did not return any generated image URLs.");
    }

    const downloaded: DownloadedImage[] = [];
    for (const url of genResult.urls) {
      const item = await downloadImageInPage(activePage, url, format);
      downloaded.push(item);
      session.touchActivity();
    }

    const targetPaths = expandOutputPaths(plannedOut, downloaded.length, Boolean(opts.overwrite));

    for (let i = 0; i < downloaded.length; i += 1) {
      const item = downloaded[i]!;
      const targetPath = targetPaths[i]!;
      mkdirSync(dirname(targetPath), { recursive: true });
      const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${i}.tmp`;
      tempFiles.push(tmpPath);
      writeFileSync(tmpPath, item.buffer);
      renameSync(tmpPath, targetPath);
      tempFiles.pop();
      writtenFiles.push(targetPath);
    }

    const dimensions = downloaded.map((item) => `${item.width}x${item.height}`);
    const elapsedSec = Number(((Date.now() - startedAt) / 1000).toFixed(2));

    return {
      ok: true,
      profile,
      model: modelSpec.key,
      thinking,
      ...(aspect ? { aspect } : {}),
      format,
      files: writtenFiles,
      dimensions,
      ...(genResult.cid ? { cid: genResult.cid } : {}),
      text: genResult.text,
      elapsedSec,
    };
  } catch (err) {
    for (const tmp of tempFiles) {
      try {
        unlinkSync(tmp);
      } catch {
        // Ignore cleanup errors
      }
    }
    for (const written of writtenFiles) {
      try {
        unlinkSync(written);
      } catch {
        // Ignore cleanup errors
      }
    }
    throw err;
  } finally {
    if (page) {
      try {
        await page.close();
      } catch {
        // Ignore close errors
      }
    }
    await session.release();
  }
}
