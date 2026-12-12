import type { Page } from "playwright-core";
import { acquireBrowserSession } from "../browser/daemon.js";
import { ensureSignedIn, extractWizContext, openGeminiApp } from "../browser/gemini-page.js";
import { listProfiles, resolveProfileName } from "../config/profiles.js";
import { LIMIT_FEATURE_IDS, LIMIT_FEATURES } from "../constants.js";
import { BrowserError, toGemwebError } from "../errors.js";

export interface BatchExecuteFrame {
  rpcId: string;
  data: unknown;
  raw: unknown;
}

export interface FeatureLimitItem {
  featureId: number;
  feature: string;
  usedPct: number | null;
  limit: number | null;
  remaining: number | null;
  resetEpochSec: number | null;
  resetAt: string | null;
  resetInSeconds: number | null;
  exhausted: boolean;
}

export interface FetchLimitsOptions {
  profile?: string;
  all?: boolean;
  headed?: boolean;
  noDaemon?: boolean;
  browserPath?: string;
  verbose?: boolean;
}

export interface SingleProfileLimitsResult {
  ok: true;
  profile: string;
  email: string;
  limits: FeatureLimitItem[];
}

export type ProfileLimitsEntry =
  | SingleProfileLimitsResult
  | {
      ok: false;
      profile: string;
      error: string;
      code: string;
    };

export interface AllProfilesLimitsResult {
  ok: true;
  profiles: ProfileLimitsEntry[];
}

export type FetchLimitsResult = SingleProfileLimitsResult | AllProfilesLimitsResult;

export function stripJsonpPrefix(text: string): string {
  return text.replace(/^\s*\)\]\}'\s*(?:\r?\n)?/, "");
}

function tryParseJson(raw: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return { ok: false };
  }
}

export function parseLengthPrefixedFrames(text: string): unknown[] {
  const stripped = stripJsonpPrefix(text);
  const trimmed = stripped.trim();
  if (!trimmed) return [];

  if (/^\d+\r?\n/.test(trimmed)) {
    const frames: unknown[] = [];
    let pos = 0;
    const len = stripped.length;

    while (pos < len) {
      while (pos < len && (stripped[pos] === "\r" || stripped[pos] === "\n" || stripped[pos] === " ")) {
        pos += 1;
      }
      if (pos >= len) break;

      const nlIdx = stripped.indexOf("\n", pos);
      if (nlIdx === -1) break;

      const header = stripped.slice(pos, nlIdx).trim();
      if (!/^\d+$/.test(header)) {
        break;
      }

      const declaredLen = Number(header);
      const chunkStart = nlIdx + 1;
      if (!Number.isFinite(declaredLen) || declaredLen <= 0) {
        pos = chunkStart;
        continue;
      }

      const rawSlice = stripped.slice(chunkStart, chunkStart + declaredLen);
      const parsed = tryParseJson(rawSlice.trim());
      if (parsed.ok) {
        frames.push(parsed.value);
        pos = chunkStart + declaredLen;
        continue;
      }

      const nextLineEnd = stripped.indexOf("\n", chunkStart);
      if (nextLineEnd !== -1) {
        const lineCandidate = stripped.slice(chunkStart, nextLineEnd).trim();
        const lineParsed = tryParseJson(lineCandidate);
        if (lineParsed.ok) {
          frames.push(lineParsed.value);
          pos = nextLineEnd + 1;
          continue;
        }
      }

      pos = chunkStart + declaredLen;
    }

    if (frames.length > 0) {
      return frames;
    }
  }

  const whole = tryParseJson(trimmed);
  if (whole.ok) {
    return [whole.value];
  }

  const ndjsonFrames: unknown[] = [];
  for (const line of trimmed.split(/\r?\n/)) {
    const clean = line.trim();
    if (!clean) continue;
    const parsed = tryParseJson(clean);
    if (parsed.ok) {
      ndjsonFrames.push(parsed.value);
    }
  }
  return ndjsonFrames;
}

function collectWrbEnvelopes(node: unknown, out: BatchExecuteFrame[]): void {
  if (!Array.isArray(node)) return;

  if (node[0] === "wrb.fr" && typeof node[1] === "string") {
    const rpcId = node[1];
    const rawPayload = node[2];
    let data: unknown = null;
    if (typeof rawPayload === "string") {
      const parsed = tryParseJson(rawPayload);
      data = parsed.ok ? parsed.value : null;
    } else if (rawPayload !== undefined) {
      data = rawPayload;
    }
    out.push({ rpcId, data, raw: node });
    return;
  }

  for (const child of node) {
    if (Array.isArray(child)) {
      collectWrbEnvelopes(child, out);
    }
  }
}

export function parseBatchexecuteFrames(text: string): BatchExecuteFrame[] {
  const frames = parseLengthPrefixedFrames(text);
  const result: BatchExecuteFrame[] = [];
  for (const frame of frames) {
    collectWrbEnvelopes(frame, result);
  }
  return result;
}

function isLimitEntry(node: unknown): node is unknown[] {
  return (
    Array.isArray(node) &&
    node.length >= 4 &&
    Array.isArray(node[0]) &&
    node[0].length >= 2 &&
    (node[0][0] === null || typeof node[0][0] === "number") &&
    typeof node[0][1] === "number" &&
    Number.isInteger(node[0][1]) &&
    (Array.isArray(node[3]) || node[3] === null)
  );
}

function collectLimitEntries(node: unknown, out: unknown[][], depth = 0): void {
  if (depth > 4 || !Array.isArray(node)) return;
  if (isLimitEntry(node)) {
    out.push(node);
    return;
  }
  for (const child of node) {
    if (Array.isArray(child)) {
      collectLimitEntries(child, out, depth + 1);
    }
  }
}

export function parseLimitsFromBatchResponse(text: string): FeatureLimitItem[] {
  const frames = parseBatchexecuteFrames(text);
  const byFeatureId = new Map<number, FeatureLimitItem>();
  const nowSec = Math.floor(Date.now() / 1000);

  for (const frame of frames) {
    if (frame.rpcId !== "qpEbW" || frame.data === null || frame.data === undefined) {
      continue;
    }
    const entries: unknown[][] = [];
    collectLimitEntries(frame.data, entries);

    for (const entry of entries) {
      const featureMeta = entry[0] as unknown[];
      const featureId = Number(featureMeta[1]);
      if (!Number.isInteger(featureId)) continue;

      const usedPct = typeof entry[2] === "number" && Number.isFinite(entry[2]) ? entry[2] : null;
      const resetTuple = entry[3];
      const resetEpochSec =
        Array.isArray(resetTuple) && typeof resetTuple[0] === "number" && Number.isFinite(resetTuple[0])
          ? Math.floor(resetTuple[0])
          : null;
      const limit = typeof entry[4] === "number" && Number.isFinite(entry[4]) ? entry[4] : null;
      const remaining = typeof entry[5] === "number" && Number.isFinite(entry[5]) ? entry[5] : null;

      const resetAt =
        resetEpochSec !== null && resetEpochSec > 0
          ? new Date(resetEpochSec * 1000).toISOString()
          : null;
      const resetInSeconds =
        resetEpochSec !== null && resetEpochSec > 0 ? Math.max(0, resetEpochSec - nowSec) : null;
      const exhausted =
        limit !== null && remaining !== null ? limit > 0 && remaining <= 0 : false;

      byFeatureId.set(featureId, {
        featureId,
        feature: LIMIT_FEATURES[featureId] ?? `Feature ${featureId}`,
        usedPct,
        limit,
        remaining,
        resetEpochSec,
        resetAt,
        resetInSeconds,
        exhausted,
      });
    }
  }

  return Array.from(byFeatureId.values()).sort((a, b) => a.featureId - b.featureId);
}

async function fetchLimitsForProfile(
  profile: string,
  opts: { headed?: boolean; noDaemon?: boolean; browserPath?: string; verbose?: boolean },
): Promise<SingleProfileLimitsResult> {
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
    await openGeminiApp(activePage);
    await ensureSignedIn(activePage);
    const wiz = await extractWizContext(activePage);
    session.touchActivity();

    const reqid = Math.floor(100_000 + Math.random() * 899_999);
    const url =
      `/_/BardChatUi/data/batchexecute?rpcids=qpEbW&source-path=%2Fapp` +
      `&bl=${encodeURIComponent(wiz.cfb2h)}` +
      `&f.sid=${encodeURIComponent(wiz.fdrfje)}` +
      `&hl=en&_reqid=${reqid}&rt=c`;

    const fReq = JSON.stringify([
      LIMIT_FEATURE_IDS.map((fid) => ["qpEbW", JSON.stringify([[[1, fid]]]), null, "generic"]),
    ]);
    const body = new URLSearchParams({
      "f.req": fReq,
      at: wiz.snlm0e,
    }).toString();

    const response = await activePage.evaluate(
      async ({ reqUrl, reqBody }: { reqUrl: string; reqBody: string }) => {
        const res = await fetch(reqUrl, {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
            "X-Same-Domain": "1",
          },
          body: reqBody,
        });
        return {
          ok: res.ok,
          status: res.status,
          text: await res.text(),
        };
      },
      { reqUrl: url, reqBody: body },
    );
    session.touchActivity();

    if (!response.ok) {
      throw new BrowserError(
        `Gemini limits RPC failed with HTTP ${response.status} on profile '${profile}'.`,
      );
    }

    const limits = parseLimitsFromBatchResponse(response.text);
    return {
      ok: true,
      profile,
      email: wiz.email,
      limits,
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

export async function fetchLimits(opts: FetchLimitsOptions = {}): Promise<FetchLimitsResult> {
  if (opts.all) {
    const existing = listProfiles();
    const profileNames =
      existing.length > 0 ? existing.map((p) => p.name) : [resolveProfileName(opts.profile)];
    const profiles: ProfileLimitsEntry[] = [];
    for (const name of profileNames) {
      try {
        profiles.push(
          await fetchLimitsForProfile(name, {
            headed: opts.headed,
            noDaemon: opts.noDaemon,
            browserPath: opts.browserPath,
            verbose: opts.verbose,
          }),
        );
      } catch (err) {
        const gErr = toGemwebError(err);
        profiles.push({
          ok: false,
          profile: name,
          error: gErr.message,
          code: gErr.code,
        });
      }
    }
    return {
      ok: true,
      profiles,
    };
  }

  const profile = resolveProfileName(opts.profile);
  return fetchLimitsForProfile(profile, {
    headed: opts.headed,
    noDaemon: opts.noDaemon,
    browserPath: opts.browserPath,
    verbose: opts.verbose,
  });
}
