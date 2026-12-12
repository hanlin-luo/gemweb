import { accessSync, constants as fsConstants, existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import type { Page } from "playwright-core";
import { acquireBrowserSession } from "../browser/daemon.js";
import { runChatTurn } from "../browser/gemini-page.js";
import { ensureProfile, resolveProfileName } from "../config/profiles.js";
import {
  normalizeChatModel,
  normalizeThinkingLevel,
  type ThinkingLevel,
} from "../constants.js";
import { ValidationError } from "../errors.js";

export interface ChatOptions {
  prompt: string;
  model?: string;
  thinking?: string;
  files?: string[];
  cid?: string;
  profile?: string;
  headed?: boolean;
  noDaemon?: boolean;
  timeoutSec?: number;
  dryRun?: boolean;
  browserPath?: string;
  verbose?: boolean;
}

export interface ChatDryRunResult {
  ok: true;
  dryRun: true;
  profile: string;
  model: string;
  thinking: ThinkingLevel;
  files: string[];
  cid?: string;
}

export interface ChatResult {
  ok: true;
  profile: string;
  model: string;
  thinking: ThinkingLevel;
  text: string;
  cid?: string;
  url: string;
  elapsedSec: number;
}

const DEFAULT_CHAT_TIMEOUT_MS = 180_000;

function validateAttachmentFiles(files?: string[]): string[] {
  if (!files || files.length === 0) return [];
  return files.map((rawPath) => {
    const abs = resolve(rawPath);
    if (!existsSync(abs)) {
      throw new ValidationError(`Attachment file not found: ${abs}`);
    }
    let st;
    try {
      st = statSync(abs);
    } catch (err) {
      throw new ValidationError(`Cannot inspect attachment file: ${abs}`, undefined, err);
    }
    if (!st.isFile()) {
      throw new ValidationError(`Attachment path is not a regular file: ${abs}`);
    }
    if (st.size <= 0) {
      throw new ValidationError(`Attachment file is empty: ${abs}`);
    }
    try {
      accessSync(abs, fsConstants.R_OK);
    } catch (err) {
      throw new ValidationError(`Attachment file is not readable: ${abs}`, undefined, err);
    }
    return abs;
  });
}

export async function chatWithGemini(
  opts: ChatOptions,
): Promise<ChatResult | ChatDryRunResult> {
  const prompt = opts.prompt?.trim() ?? "";
  if (!prompt) {
    throw new ValidationError("Chat prompt cannot be empty.");
  }

  if (opts.timeoutSec !== undefined && (!Number.isFinite(opts.timeoutSec) || opts.timeoutSec <= 0)) {
    throw new ValidationError(`Invalid timeout '${opts.timeoutSec}'. Must be a positive number of seconds.`);
  }

  const profile = resolveProfileName(opts.profile);
  const modelSpec = normalizeChatModel(opts.model ?? "neon");
  const thinking = normalizeThinkingLevel(opts.thinking, modelSpec.defaultThinking);
  const files = validateAttachmentFiles(opts.files);
  const cid = opts.cid?.trim() || undefined;

  if (opts.dryRun) {
    return {
      ok: true,
      dryRun: true,
      profile,
      model: modelSpec.key,
      thinking,
      files,
      ...(cid ? { cid } : {}),
    };
  }

  const timeoutMs = opts.timeoutSec ? Math.round(opts.timeoutSec * 1000) : DEFAULT_CHAT_TIMEOUT_MS;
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
  try {
    const activePage: Page = await session.newPage();
    page = activePage;

    const res = await runChatTurn(activePage, {
      prompt,
      modelKey: modelSpec.key,
      thinking,
      ...(files.length > 0 ? { files } : {}),
      ...(cid ? { cid } : {}),
      timeoutMs,
    });
    session.touchActivity();

    const elapsedSec = Number(((Date.now() - startedAt) / 1000).toFixed(2));
    return {
      ok: true,
      profile,
      model: modelSpec.key,
      thinking,
      text: res.text,
      ...(res.cid ? { cid: res.cid } : {}),
      url: res.url,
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
    await session.release();
  }
}
