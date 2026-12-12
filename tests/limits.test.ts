import { describe, expect, it } from "vitest";
import { LIMIT_FEATURES } from "../src/constants.js";
import {
  parseBatchexecuteFrames,
  parseLengthPrefixedFrames,
  parseLimitsFromBatchResponse,
  stripJsonpPrefix,
} from "../src/services/limits.js";

const JSONP_PREFIX = ")]}'";

/** Wraps a payload in a batchexecute `wrb.fr` envelope. */
function wrbFr(rpcId: string, data: unknown): unknown[] {
  return ["wrb.fr", rpcId, JSON.stringify(data), null, "generic"];
}

/**
 * Builds a length-prefixed batchexecute body. The declared length is the UTF-16
 * code-unit length of the frame, which is what the wire format parser slices by.
 */
function buildBatchResponse(frames: unknown[]): string {
  const parts = frames.map((frame) => JSON.stringify(frame));
  return `${JSONP_PREFIX}\n\n${parts.map((part) => `${part.length}\n${part}`).join("\n")}\n`;
}

/**
 * A `qpEbW` limit entry:
 * `[featureMeta, active, usedPct, [resetEpochSec, nanos], limit, remaining]`
 * where `featureMeta` is `[2, featureId, 2]`.
 */
function limitEntry(
  featureId: number,
  active: boolean | number,
  usedPct: number,
  resetEpochSec: number,
  limit: number,
  remaining: number,
): unknown[] {
  return [[2, featureId, 2], active, usedPct, [resetEpochSec, 0], limit, remaining];
}

describe("stripJsonpPrefix", () => {
  it("removes the )]}' prefix and following blank lines", () => {
    expect(stripJsonpPrefix(")]}'\n\n123")).toBe("123");
    expect(stripJsonpPrefix(")]}'\n123")).toBe("123");
    expect(stripJsonpPrefix(")]}'123")).toBe("123");
    expect(stripJsonpPrefix("   )]}'\n\n123")).toBe("123");
  });

  it("leaves text without the prefix untouched", () => {
    expect(stripJsonpPrefix("123")).toBe("123");
    expect(stripJsonpPrefix('{"a":1}')).toBe('{"a":1}');
  });
});

describe("parseLengthPrefixedFrames", () => {
  it("returns an empty array for empty or whitespace-only input", () => {
    expect(parseLengthPrefixedFrames("")).toEqual([]);
    expect(parseLengthPrefixedFrames("   \n\t ")).toEqual([]);
    expect(parseLengthPrefixedFrames(JSONP_PREFIX + "\n\n")).toEqual([]);
  });

  it("parses a plain JSON document", () => {
    expect(parseLengthPrefixedFrames('{"a":1}')).toEqual([{ a: 1 }]);
    expect(parseLengthPrefixedFrames(JSONP_PREFIX + '\n\n{"a":1}')).toEqual([{ a: 1 }]);
  });

  it("parses newline-delimited JSON as a fallback", () => {
    expect(parseLengthPrefixedFrames('{"a":1}\n{"b":2}')).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it("parses a single length-prefixed frame", () => {
    const frame = wrbFr("qpEbW", { hello: "world" });
    const text = buildBatchResponse([frame]);
    expect(parseLengthPrefixedFrames(text)).toEqual([frame]);
  });

  it("parses multi-frame responses", () => {
    const frames = [wrbFr("qpEbW", [1, 2, 3]), wrbFr("other", { x: true }), ["di", 25, []]];
    expect(parseLengthPrefixedFrames(buildBatchResponse(frames))).toEqual(frames);
  });

  it("uses UTF-16 code-unit lengths for frames containing non-BMP emoji", () => {
    const emojiFrame = wrbFr("qpEbW", { note: "track 🎵 with emoji 🎶" });
    const plainFrame = wrbFr("other", { note: "plain" });
    const serialized = JSON.stringify(emojiFrame);
    // The emoji make the code-unit length differ from the character count.
    expect(serialized.length).toBeGreaterThan([...serialized].length);

    const frames = parseLengthPrefixedFrames(buildBatchResponse([emojiFrame, plainFrame]));
    expect(frames).toHaveLength(2);
    expect(frames[0]).toEqual(emojiFrame);
    expect(frames[1]).toEqual(plainFrame);
  });

  it("does not parse a frame whose declared length counts characters instead of code units", () => {
    // A multi-line payload forces the length-prefix path (NDJSON cannot recover it).
    const payload = JSON.stringify({ note: "🎵 multi\nline", n: 7 }, null, 2);
    const codeUnits = payload.length;
    const codePoints = [...payload].length;
    expect(codeUnits).toBeGreaterThan(codePoints);

    const good = `${JSONP_PREFIX}\n\n${codeUnits}\n${payload}\n`;
    expect(parseLengthPrefixedFrames(good)).toEqual([{ note: "🎵 multi\nline", n: 7 }]);

    const bad = `${JSONP_PREFIX}\n\n${codePoints}\n${payload}\n`;
    const badFrames = parseLengthPrefixedFrames(bad);
    expect(badFrames).toEqual([codePoints]);
    expect(
      badFrames.some((f) => typeof f === "object" && f !== null && "note" in (f as object)),
    ).toBe(false);
  });

  it("returns an empty array for unparseable input", () => {
    expect(parseLengthPrefixedFrames("not json at all")).toEqual([]);
    // A numeric frame header is valid JSON on its own, so the NDJSON fallback
    // surfaces it as a lone number rather than an object frame.
    expect(parseLengthPrefixedFrames("12\nnot json")).toEqual([12]);
  });

  it("skips zero-length and malformed frame headers without throwing", () => {
    const text = `${JSONP_PREFIX}\n\n0\n\n5\n[1,2]\n`;
    expect(parseLengthPrefixedFrames(text)).toEqual([[1, 2]]);
  });
});

describe("parseBatchexecuteFrames", () => {
  it("extracts wrb.fr envelopes with their rpcId and parsed data", () => {
    const text = buildBatchResponse([wrbFr("qpEbW", { ok: 1 })]);
    const frames = parseBatchexecuteFrames(text);
    expect(frames).toHaveLength(1);
    expect(frames[0]!.rpcId).toBe("qpEbW");
    expect(frames[0]!.data).toEqual({ ok: 1 });
    expect(Array.isArray(frames[0]!.raw)).toBe(true);
  });

  it("finds envelopes nested inside other arrays", () => {
    const inner = wrbFr("nested", { deep: true });
    const text = buildBatchResponse([["di", 25, [inner]]]);
    const frames = parseBatchexecuteFrames(text);
    expect(frames.map((f) => f.rpcId)).toEqual(["nested"]);
    expect(frames[0]!.data).toEqual({ deep: true });
  });

  it("collects several envelopes from one response", () => {
    const text = buildBatchResponse([wrbFr("a", 1), wrbFr("b", 2)]);
    expect(parseBatchexecuteFrames(text).map((f) => f.rpcId)).toEqual(["a", "b"]);
  });

  it("passes through non-string payloads and nulls unparseable string payloads", () => {
    const rawArray = ["wrb.fr", "arr", [1, 2, 3], null, "generic"];
    const broken = ["wrb.fr", "broken", "{not json", null, "generic"];
    const frames = parseBatchexecuteFrames(buildBatchResponse([rawArray, broken]));
    expect(frames).toHaveLength(2);
    expect(frames[0]!.data).toEqual([1, 2, 3]);
    expect(frames[1]!.data).toBeNull();
  });

  it("ignores non-wrb.fr envelopes", () => {
    const text = buildBatchResponse([["di", 25, [["af.httprm", 25, "123", 5]]], ["e", 4, null]]);
    expect(parseBatchexecuteFrames(text)).toEqual([]);
  });

  it("returns an empty array for empty input", () => {
    expect(parseBatchexecuteFrames("")).toEqual([]);
    expect(parseBatchexecuteFrames("garbage")).toEqual([]);
  });
});

describe("parseLimitsFromBatchResponse", () => {
  it("parses multi-feature qpEbW entries, maps known ids and sorts by featureId", () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const data = [
      [limitEntry(19, true, 87, nowSec + 3600, 100, 13)],
      [limitEntry(17, true, 100, nowSec + 7200, 5, 0)],
      [limitEntry(3, false, 10, 0, 0, 0)],
    ];
    const text = buildBatchResponse([wrbFr("qpEbW", data)]);

    const limits = parseLimitsFromBatchResponse(text);

    expect(limits.map((l) => l.featureId)).toEqual([3, 17, 19]);
    expect(limits.map((l) => l.feature)).toEqual([
      LIMIT_FEATURES[3],
      "Music (Lyria 3.5)",
      "Nano Banana Pro / 3",
    ]);
    expect(LIMIT_FEATURES[17]).toBe("Music (Lyria 3.5)");
    expect(LIMIT_FEATURES[19]).toBe("Nano Banana Pro / 3");
    expect(LIMIT_FEATURES[21]).toBe("Nano Banana 2");

    const music = limits.find((l) => l.featureId === 17)!;
    expect(music.usedPct).toBe(100);
    expect(music.limit).toBe(5);
    expect(music.remaining).toBe(0);
    expect(music.exhausted).toBe(true);
    expect(music.resetEpochSec).toBe(nowSec + 7200);
    expect(music.resetAt).toBe(new Date((nowSec + 7200) * 1000).toISOString());
    expect(music.resetInSeconds).toBeGreaterThan(7000);
    expect(music.resetInSeconds).toBeLessThanOrEqual(7200);

    const banana = limits.find((l) => l.featureId === 19)!;
    expect(banana.exhausted).toBe(false);
    expect(banana.remaining).toBe(13);
  });

  it("maps every documented feature id", () => {
    const ids = Object.keys(LIMIT_FEATURES).map(Number);
    const data = ids.map((fid) => [limitEntry(fid, true, 1, 0, 10, 10)]);
    const limits = parseLimitsFromBatchResponse(buildBatchResponse([wrbFr("qpEbW", data)]));

    expect(limits.map((l) => l.featureId)).toEqual([...ids].sort((a, b) => a - b));
    for (const item of limits) {
      expect(item.feature).toBe(LIMIT_FEATURES[item.featureId]);
    }
  });

  it("labels unknown feature ids", () => {
    const text = buildBatchResponse([wrbFr("qpEbW", [[limitEntry(999, true, 5, 0, 10, 10)]])]);
    const [item] = parseLimitsFromBatchResponse(text);
    expect(item!.featureId).toBe(999);
    expect(item!.feature).toBe("Feature 999");
  });

  it("computes exhausted only when limit > 0 and remaining <= 0", () => {
    const data = [
      [limitEntry(1, true, 100, 0, 10, 0)], // exhausted
      [limitEntry(2, true, 100, 0, 10, -3)], // exhausted (negative remaining)
      [limitEntry(3, true, 50, 0, 10, 5)], // not exhausted
      [limitEntry(4, true, 100, 0, 0, 0)], // not exhausted (limit === 0)
    ];
    const limits = parseLimitsFromBatchResponse(buildBatchResponse([wrbFr("qpEbW", data)]));
    expect(limits.map((l) => [l.featureId, l.exhausted])).toEqual([
      [1, true],
      [2, true],
      [3, false],
      [4, false],
    ]);
  });

  it("reports not-exhausted and nulls when limit/remaining are absent", () => {
    const entry = [[2, 17, 2], true, 42, [0, 0]];
    const text = buildBatchResponse([wrbFr("qpEbW", [[entry]])]);
    const [item] = parseLimitsFromBatchResponse(text);
    expect(item!.featureId).toBe(17);
    expect(item!.usedPct).toBe(42);
    expect(item!.limit).toBeNull();
    expect(item!.remaining).toBeNull();
    expect(item!.exhausted).toBe(false);
    expect(item!.resetEpochSec).toBe(0);
    expect(item!.resetAt).toBeNull();
    expect(item!.resetInSeconds).toBeNull();
  });

  it("clamps resetInSeconds at zero for past reset epochs", () => {
    const past = Math.floor(Date.now() / 1000) - 600;
    const text = buildBatchResponse([wrbFr("qpEbW", [[limitEntry(17, true, 100, past, 5, 0)]])]);
    const [item] = parseLimitsFromBatchResponse(text);
    expect(item!.resetEpochSec).toBe(past);
    expect(item!.resetInSeconds).toBe(0);
    expect(item!.resetAt).toBe(new Date(past * 1000).toISOString());
  });

  it("keeps the last entry when a feature id repeats", () => {
    const data = [
      [limitEntry(17, true, 10, 0, 10, 9)],
      [limitEntry(17, true, 90, 0, 10, 1)],
    ];
    const limits = parseLimitsFromBatchResponse(buildBatchResponse([wrbFr("qpEbW", data)]));
    expect(limits).toHaveLength(1);
    expect(limits[0]!.usedPct).toBe(90);
    expect(limits[0]!.remaining).toBe(1);
  });

  it("ignores frames with a different rpcId", () => {
    const text = buildBatchResponse([wrbFr("somethingElse", [[limitEntry(17, true, 1, 0, 1, 1)]])]);
    expect(parseLimitsFromBatchResponse(text)).toEqual([]);
  });

  it("parses real-world numeric active flags (1/0) without mis-detecting the wrapper array", () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const data = [
      [
        limitEntry(17, 1, 25, nowSec + 3600, 100, 75),
        limitEntry(19, 0, 100, nowSec + 1800, 50, 0),
      ],
      "",
    ];
    const limits = parseLimitsFromBatchResponse(buildBatchResponse([wrbFr("qpEbW", data)]));
    expect(limits).toHaveLength(2);
    expect(limits[0]).toMatchObject({ featureId: 17, usedPct: 25, limit: 100, remaining: 75, exhausted: false });
    expect(limits[1]).toMatchObject({ featureId: 19, usedPct: 100, limit: 50, remaining: 0, exhausted: true });
  });

  it("parses live Google entries where featureMeta[0] is null and active flag is numeric", () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const liveEntry = (fid: number, usedPct: number, limit: number, remaining: number) => [
      [null, fid],
      2,
      usedPct,
      [nowSec + 3600, 975144000],
      limit,
      remaining,
    ];
    const text = buildBatchResponse([
      wrbFr("qpEbW", [[liveEntry(17, 0, 48384, 48250)], ""]),
      wrbFr("qpEbW", [[liveEntry(19, 12, 48384, 42000)], ""]),
    ]);
    const limits = parseLimitsFromBatchResponse(text);
    expect(limits).toHaveLength(2);
    expect(limits[0]).toMatchObject({ featureId: 17, usedPct: 0, limit: 48384, remaining: 48250 });
    expect(limits[1]).toMatchObject({ featureId: 19, usedPct: 12, limit: 48384, remaining: 42000 });
  });

  it("ignores entries without an integer feature id at entry[0][1]", () => {
    const badEntry = [[2, "17", 2], true, 42, [0, 0], 10, 5];
    const text = buildBatchResponse([wrbFr("qpEbW", [[badEntry]])]);
    expect(parseLimitsFromBatchResponse(text)).toEqual([]);
  });

  it("gracefully ignores malformed and empty payloads", () => {
    expect(parseLimitsFromBatchResponse("")).toEqual([]);
    expect(parseLimitsFromBatchResponse(JSONP_PREFIX + "\n\n")).toEqual([]);
    expect(parseLimitsFromBatchResponse("not json")).toEqual([]);
    expect(parseLimitsFromBatchResponse(buildBatchResponse([wrbFr("qpEbW", null)]))).toEqual([]);
    expect(parseLimitsFromBatchResponse(buildBatchResponse([wrbFr("qpEbW", {})]))).toEqual([]);
    expect(parseLimitsFromBatchResponse(buildBatchResponse([wrbFr("qpEbW", [1, 2, 3])]))).toEqual(
      [],
    );
    // A wrb.fr envelope whose payload string is not valid JSON yields data === null.
    const broken = ["wrb.fr", "qpEbW", "{not json", null, "generic"];
    expect(parseLimitsFromBatchResponse(buildBatchResponse([broken]))).toEqual([]);
  });
});
