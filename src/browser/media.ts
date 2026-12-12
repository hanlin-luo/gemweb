import { execFile } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { promisify } from "node:util";
import type { Page } from "playwright-core";
import { ALLOWED_MEDIA_HOST_SUFFIXES, type ImageFormat } from "../constants.js";
import { BrowserError } from "../errors.js";
import type { AudioProbeResult, DownloadedImage, LoudnessResult } from "./types.js";

const execFileAsync = promisify(execFile);

const MIN_AUDIO_DURATION_SEC = 5;
const MIN_WAV_BYTES = 10 * 1024;

function isAllowedMediaHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  if (!normalized) return false;
  return ALLOWED_MEDIA_HOST_SUFFIXES.some(
    (suffix) => normalized === suffix || normalized.endsWith(`.${suffix}`),
  );
}

export function isGeminiBlobUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed.startsWith("blob:https://gemini.google.com/")) {
    return false;
  }
  try {
    const inner = new URL(trimmed.slice("blob:".length));
    return inner.protocol === "https:" && inner.hostname.toLowerCase() === "gemini.google.com";
  } catch {
    return false;
  }
}

export function validateMediaUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) {
    throw new BrowserError("Media URL is empty.");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch (err) {
    throw new BrowserError(`Invalid media URL: ${trimmed}`, undefined, err);
  }

  if (parsed.username || parsed.password) {
    throw new BrowserError("Media URL must not contain embedded credentials.");
  }

  if (!isAllowedMediaHost(parsed.hostname)) {
    throw new BrowserError(`Disallowed media host '${parsed.hostname}'.`);
  }

  if (parsed.protocol === "http:") {
    if (parsed.port && parsed.port !== "443") {
      throw new BrowserError(`Disallowed port '${parsed.port}' in media URL.`);
    }
    parsed.protocol = "https:";
  } else if (parsed.protocol !== "https:") {
    throw new BrowserError(`Disallowed media protocol '${parsed.protocol}'.`);
  }

  if (parsed.port && parsed.port !== "443") {
    throw new BrowserError(`Disallowed port '${parsed.port}' in media URL.`);
  }

  return parsed.toString();
}

export function toFullResImageUrl(url: string): string {
  const validated = validateMediaUrl(url);
  const parsed = new URL(validated);
  const host = parsed.hostname.toLowerCase();
  const isGoogleUserContent =
    host === "googleusercontent.com" || host.endsWith(".googleusercontent.com");

  if (!isGoogleUserContent) return validated;
  if (parsed.pathname.toLowerCase().endsWith(".svg")) return validated;
  if (parsed.search || parsed.hash) return validated;

  if (/=s0$/i.test(parsed.pathname)) {
    return parsed.toString();
  }

  const sizingSuffixRe = /=(?:s|w|h)\d+[^/?#]*$/i;
  if (sizingSuffixRe.test(parsed.pathname)) {
    parsed.pathname = parsed.pathname.replace(sizingSuffixRe, "=s0");
    return parsed.toString();
  }

  if (!parsed.pathname.includes("=")) {
    parsed.pathname = `${parsed.pathname}=s0`;
    return parsed.toString();
  }

  return parsed.toString();
}

export function looksLikeHtml(buf: Buffer): boolean {
  if (buf.length === 0) return false;
  let offset = 0;
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    offset = 3;
  }
  const head = buf.subarray(offset, Math.min(buf.length, offset + 512)).toString("utf8").trimStart().toLowerCase();
  if (head.startsWith("<!doctype html") || head.startsWith("<html")) {
    return true;
  }
  if (head.startsWith("<?xml")) {
    return !head.includes("<svg");
  }
  return false;
}

export function detectRasterFormat(buf: Buffer): "png" | "jpeg" | "webp" | "gif" | null {
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return "png";
  }

  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "jpeg";
  }

  if (buf.length >= 6) {
    const gifSig = buf.subarray(0, 6).toString("ascii");
    if (gifSig === "GIF87a" || gifSig === "GIF89a") {
      return "gif";
    }
  }

  if (buf.length >= 12) {
    const riff = buf.subarray(0, 4).toString("ascii");
    const webp = buf.subarray(8, 12).toString("ascii");
    if (riff === "RIFF" && webp === "WEBP") {
      return "webp";
    }
  }

  return null;
}

function formatToMime(format: "png" | "jpeg" | "webp" | "gif"): string {
  switch (format) {
    case "png":
      return "image/png";
    case "jpeg":
      return "image/jpeg";
    case "webp":
      return "image/webp";
    case "gif":
      return "image/gif";
  }
}

interface PageFetchResult {
  ok: boolean;
  status: number;
  statusText: string;
  contentType: string;
  base64: string;
}

async function fetchInPageAsBase64(page: Page, targetUrl: string): Promise<PageFetchResult> {
  return page.evaluate(async (fetchUrl: string): Promise<PageFetchResult> => {
    try {
      const res = await fetch(fetchUrl, { credentials: "include" });
      const contentType = res.headers.get("content-type") ?? "";
      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          statusText: res.statusText,
          contentType,
          base64: "",
        };
      }
      const arrayBuffer = await res.arrayBuffer();
      const bytes = new Uint8Array(arrayBuffer);
      const chunkSize = 0x8000;
      const chunks: string[] = [];
      for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        const slice = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
        chunks.push(String.fromCharCode(...slice));
      }
      return {
        ok: true,
        status: res.status,
        statusText: res.statusText,
        contentType,
        base64: btoa(chunks.join("")),
      };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        statusText: err instanceof Error ? err.message : String(err),
        contentType: "",
        base64: "",
      };
    }
  }, targetUrl);
}

async function captureBlobImageElementInPage(
  page: Page,
  targetUrl: string,
  targetFormat: ImageFormat,
): Promise<{ width: number; height: number; base64: string } | null> {
  const targetMime = formatToMime(targetFormat);
  return page.evaluate(
    async (args: { targetUrl: string; targetMime: string; targetFormat: ImageFormat }) => {
      const imgs = Array.from(document.querySelectorAll("img"));
      const match = imgs.find((im) => {
        const s = im.currentSrc || im.src || "";
        return s === args.targetUrl && im.complete && im.naturalWidth > 0 && im.naturalHeight > 0;
      });
      if (!match) return null;

      const bitmap = await createImageBitmap(match);
      const width = bitmap.width;
      const height = bitmap.height;
      let outBlob: Blob;
      if (typeof OffscreenCanvas !== "undefined") {
        const canvas = new OffscreenCanvas(width, height);
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          bitmap.close();
          throw new Error("Could not acquire OffscreenCanvas 2D context");
        }
        if (args.targetFormat === "jpeg") {
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, width, height);
        }
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
        outBlob = await canvas.convertToBlob({
          type: args.targetMime,
          ...(args.targetFormat === "png" ? {} : { quality: 0.95 }),
        });
      } else {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          bitmap.close();
          throw new Error("Could not acquire HTMLCanvasElement 2D context");
        }
        if (args.targetFormat === "jpeg") {
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, width, height);
        }
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
        outBlob = await new Promise<Blob>((resolveBlob, rejectBlob) => {
          canvas.toBlob(
            (blob) => {
              if (blob) resolveBlob(blob);
              else rejectBlob(new Error("canvas.toBlob returned null"));
            },
            args.targetMime,
            args.targetFormat === "png" ? undefined : 0.95,
          );
        });
      }

      const outBytes = new Uint8Array(await outBlob.arrayBuffer());
      const chunkSize = 0x8000;
      const chunks: string[] = [];
      for (let offset = 0; offset < outBytes.length; offset += chunkSize) {
        const slice = outBytes.subarray(offset, Math.min(offset + chunkSize, outBytes.length));
        chunks.push(String.fromCharCode(...slice));
      }
      return { width, height, base64: btoa(chunks.join("")) };
    },
    { targetUrl, targetMime, targetFormat },
  );
}

export async function downloadImageInPage(
  page: Page,
  url: string,
  targetFormat: ImageFormat,
): Promise<DownloadedImage> {
  const trimmedUrl = url.trim();
  const isBlob = isGeminiBlobUrl(trimmedUrl);
  if (isBlob) {
    const captured = await captureBlobImageElementInPage(page, trimmedUrl, targetFormat);
    if (captured) {
      const buffer = Buffer.from(captured.base64, "base64");
      const detected = detectRasterFormat(buffer);
      if (buffer.length > 0 && !looksLikeHtml(buffer) && detected) {
        return {
          buffer,
          width: captured.width,
          height: captured.height,
          format: targetFormat,
          sourceUrl: trimmedUrl,
        };
      }
    }
  }

  const validatedOriginal = isBlob ? trimmedUrl : validateMediaUrl(trimmedUrl);
  const fullResUrl = isBlob ? trimmedUrl : toFullResImageUrl(validatedOriginal);
  const attemptUrls = fullResUrl === validatedOriginal ? [fullResUrl] : [fullResUrl, validatedOriginal];

  let rawBuffer: Buffer | null = null;
  let rawBase64 = "";
  let detectedFormat: "png" | "jpeg" | "webp" | "gif" | null = null;
  let usedUrl = fullResUrl;
  let lastFailureReason = "Unknown image download failure";

  for (const candidateUrl of attemptUrls) {
    const fetched = await fetchInPageAsBase64(page, candidateUrl);
    if (!fetched.ok) {
      lastFailureReason = `HTTP ${fetched.status} ${fetched.statusText}`.trim();
      continue;
    }
    const buf = Buffer.from(fetched.base64, "base64");
    if (buf.length === 0) {
      lastFailureReason = "Empty response body";
      continue;
    }
    if (looksLikeHtml(buf)) {
      lastFailureReason = "Received HTML document instead of raster image (auth session may have expired)";
      continue;
    }
    const detected = detectRasterFormat(buf);
    if (!detected) {
      lastFailureReason = `Unrecognized raster image format (content-type: ${fetched.contentType || "unknown"})`;
      continue;
    }
    rawBuffer = buf;
    rawBase64 = fetched.base64;
    detectedFormat = detected;
    usedUrl = candidateUrl;
    break;
  }

  if (!rawBuffer || !detectedFormat) {
    throw new BrowserError(`Failed to download image from Gemini: ${lastFailureReason}.`);
  }

  const sourceMime = formatToMime(detectedFormat);
  const targetMime = formatToMime(targetFormat);
  const needsConvert = detectedFormat !== targetFormat;

  const decoded = await page.evaluate(
    async (args: {
      base64: string;
      sourceMime: string;
      targetMime: string;
      targetFormat: ImageFormat;
      needsConvert: boolean;
    }): Promise<{ width: number; height: number; convertedBase64: string | null }> => {
      const binaryStr = atob(args.base64);
      const bytes = new Uint8Array(binaryStr.length);
      for (let idx = 0; idx < binaryStr.length; idx += 1) {
        bytes[idx] = binaryStr.charCodeAt(idx);
      }
      const sourceBlob = new Blob([bytes], { type: args.sourceMime });
      const bitmap = await createImageBitmap(sourceBlob);
      const width = bitmap.width;
      const height = bitmap.height;

      if (!args.needsConvert) {
        bitmap.close();
        return { width, height, convertedBase64: null };
      }

      let outBlob: Blob;
      if (typeof OffscreenCanvas !== "undefined") {
        const canvas = new OffscreenCanvas(width, height);
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          bitmap.close();
          throw new Error("Could not acquire OffscreenCanvas 2D context");
        }
        if (args.targetFormat === "jpeg") {
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, width, height);
        }
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
        outBlob = await canvas.convertToBlob({
          type: args.targetMime,
          ...(args.targetFormat === "png" ? {} : { quality: 0.95 }),
        });
      } else {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          bitmap.close();
          throw new Error("Could not acquire HTMLCanvasElement 2D context");
        }
        if (args.targetFormat === "jpeg") {
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, width, height);
        }
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
        outBlob = await new Promise<Blob>((resolveBlob, rejectBlob) => {
          canvas.toBlob(
            (blob) => {
              if (blob) resolveBlob(blob);
              else rejectBlob(new Error("canvas.toBlob returned null"));
            },
            args.targetMime,
            args.targetFormat === "png" ? undefined : 0.95,
          );
        });
      }

      const outBytes = new Uint8Array(await outBlob.arrayBuffer());
      const chunkSize = 0x8000;
      const chunks: string[] = [];
      for (let offset = 0; offset < outBytes.length; offset += chunkSize) {
        const slice = outBytes.subarray(offset, Math.min(offset + chunkSize, outBytes.length));
        chunks.push(String.fromCharCode(...slice));
      }
      return { width, height, convertedBase64: btoa(chunks.join("")) };
    },
    {
      base64: rawBase64,
      sourceMime,
      targetMime,
      targetFormat,
      needsConvert,
    },
  );

  const finalBuffer =
    decoded.convertedBase64 !== null ? Buffer.from(decoded.convertedBase64, "base64") : rawBuffer;

  if (decoded.width <= 0 || decoded.height <= 0 || detectRasterFormat(finalBuffer) === null) {
    throw new BrowserError("Decoded image payload is invalid or corrupted.");
  }

  return {
    buffer: finalBuffer,
    width: decoded.width,
    height: decoded.height,
    format: targetFormat,
    sourceUrl: usedUrl,
  };
}

export async function downloadBinaryInPage(page: Page, url: string): Promise<Buffer> {
  const validated = validateMediaUrl(url);
  const fetched = await fetchInPageAsBase64(page, validated);
  if (!fetched.ok) {
    throw new BrowserError(
      `Failed to download binary media (HTTP ${fetched.status} ${fetched.statusText}).`,
    );
  }
  const buf = Buffer.from(fetched.base64, "base64");
  if (buf.length === 0) {
    throw new BrowserError("Downloaded binary media response was empty.");
  }
  return buf;
}

export async function hasBinary(name: string): Promise<boolean> {
  const tool = process.platform === "win32" ? "where" : "which";
  try {
    await execFileAsync(tool, [name], { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function toPositiveInt(value: unknown): number | null {
  const num = toFiniteNumber(value);
  if (num === null || num <= 0) return null;
  return Math.round(num);
}

export function parseFfprobeJson(stdout: string, fallbackSizeBytes?: number): AudioProbeResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch (err) {
    throw new BrowserError("Failed to parse ffprobe JSON output.", undefined, err);
  }

  if (!parsed || typeof parsed !== "object") {
    throw new BrowserError("Invalid ffprobe JSON structure.");
  }

  const record = parsed as {
    streams?: Array<Record<string, unknown>>;
    format?: Record<string, unknown>;
  };

  const streams = Array.isArray(record.streams) ? record.streams : [];
  const audioStream =
    streams.find((stream) => stream?.codec_type === "audio") ?? streams[0];

  if (!audioStream) {
    throw new BrowserError("ffprobe reported no media streams in audio file.");
  }

  const format = record.format ?? {};
  const durationSec = toFiniteNumber(format.duration) ?? toFiniteNumber(audioStream.duration);
  if (durationSec === null || durationSec <= MIN_AUDIO_DURATION_SEC) {
    throw new BrowserError(
      `Invalid audio duration (${durationSec ?? "unknown"}s); expected > ${MIN_AUDIO_DURATION_SEC}s.`,
    );
  }

  const codec = typeof audioStream.codec_name === "string" && audioStream.codec_name.trim()
    ? audioStream.codec_name.trim()
    : null;
  const sampleRate = toPositiveInt(audioStream.sample_rate);
  const channels = toPositiveInt(audioStream.channels);
  const bitRate = toPositiveInt(format.bit_rate) ?? toPositiveInt(audioStream.bit_rate);
  const sizeFromProbe = toFiniteNumber(format.size);
  const sizeBytes =
    sizeFromProbe !== null && sizeFromProbe >= 0
      ? Math.round(sizeFromProbe)
      : fallbackSizeBytes !== undefined && Number.isFinite(fallbackSizeBytes) && fallbackSizeBytes >= 0
        ? Math.round(fallbackSizeBytes)
        : 0;

  return {
    durationSec,
    codec,
    sampleRate,
    channels,
    bitRate,
    sizeBytes,
  };
}

export function parseEbur128Output(stderr: string): LoudnessResult {
  const summaryIndex = stderr.lastIndexOf("Summary:");
  const section = summaryIndex >= 0 ? stderr.slice(summaryIndex) : stderr;

  const integratedMatch = section.match(/\bI:\s*([+-]?\d+(?:\.\d+)?)\s*LUFS\b/i);
  const lraMatch = section.match(/\bLRA:\s*([+-]?\d+(?:\.\d+)?)\s*LU\b/i);
  const peakMatch = section.match(/\bPeak:\s*([+-]?\d+(?:\.\d+)?)\s*dBFS\b/i);

  const integratedLufs = integratedMatch?.[1] !== undefined ? Number(integratedMatch[1]) : null;
  const lraLu = lraMatch?.[1] !== undefined ? Number(lraMatch[1]) : null;
  const truePeakDbfs = peakMatch?.[1] !== undefined ? Number(peakMatch[1]) : null;

  return {
    integratedLufs: integratedLufs !== null && Number.isFinite(integratedLufs) ? integratedLufs : null,
    lraLu: lraLu !== null && Number.isFinite(lraLu) ? lraLu : null,
    truePeakDbfs: truePeakDbfs !== null && Number.isFinite(truePeakDbfs) ? truePeakDbfs : null,
  };
}

export async function probeAudio(filePath: string): Promise<AudioProbeResult> {
  if (!existsSync(filePath)) {
    throw new BrowserError(`Audio file not found for probing: ${filePath}`);
  }
  const fallbackSizeBytes = statSync(filePath).size;
  if (!(await hasBinary("ffprobe"))) {
    throw new BrowserError(
      "ffprobe is not installed or not on PATH.",
      "Install ffmpeg/ffprobe (e.g. `brew install ffmpeg`).",
    );
  }
  try {
    const { stdout } = await execFileAsync(
      "ffprobe",
      ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", filePath],
      { timeout: 30_000, maxBuffer: 5 * 1024 * 1024 },
    );
    return parseFfprobeJson(stdout, fallbackSizeBytes);
  } catch (err) {
    if (err instanceof BrowserError) throw err;
    throw new BrowserError(`ffprobe failed for ${filePath}.`, undefined, err);
  }
}

export async function measureLoudness(filePath: string): Promise<LoudnessResult> {
  if (!existsSync(filePath)) {
    throw new BrowserError(`Audio file not found for loudness measurement: ${filePath}`);
  }
  if (!(await hasBinary("ffmpeg"))) {
    throw new BrowserError(
      "ffmpeg is not installed or not on PATH.",
      "Install ffmpeg (e.g. `brew install ffmpeg`).",
    );
  }
  try {
    const { stderr } = await execFileAsync(
      "ffmpeg",
      ["-nostats", "-i", filePath, "-filter_complex", "ebur128=peak=true", "-f", "null", "-"],
      { timeout: 60_000, maxBuffer: 10 * 1024 * 1024 },
    );
    return parseEbur128Output(stderr);
  } catch (err) {
    if (err instanceof BrowserError) throw err;
    throw new BrowserError(`ffmpeg loudness measurement failed for ${filePath}.`, undefined, err);
  }
}

export async function transcodeWav48k(srcPath: string, destPath: string): Promise<void> {
  if (!existsSync(srcPath)) {
    throw new BrowserError(`Source audio file not found: ${srcPath}`);
  }
  if (!(await hasBinary("ffmpeg"))) {
    throw new BrowserError(
      "ffmpeg is not installed or not on PATH.",
      "Install ffmpeg (e.g. `brew install ffmpeg`).",
    );
  }
  try {
    await execFileAsync(
      "ffmpeg",
      ["-y", "-v", "error", "-i", srcPath, "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", destPath],
      { timeout: 120_000, maxBuffer: 5 * 1024 * 1024 },
    );
  } catch (err) {
    throw new BrowserError(`ffmpeg WAV transcode failed for ${srcPath}.`, undefined, err);
  }

  if (!existsSync(destPath)) {
    throw new BrowserError(`Expected transcoded WAV output was not created: ${destPath}`);
  }
  const outputSize = statSync(destPath).size;
  if (outputSize < MIN_WAV_BYTES) {
    throw new BrowserError(
      `Transcoded WAV output is unexpectedly small (${outputSize} bytes; expected >= ${MIN_WAV_BYTES} bytes).`,
    );
  }
}
