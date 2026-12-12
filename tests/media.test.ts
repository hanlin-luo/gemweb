import { describe, expect, it } from "vitest";
import {
  detectRasterFormat,
  isGeminiBlobUrl,
  looksLikeHtml,
  parseEbur128Output,
  parseFfprobeJson,
  toFullResImageUrl,
  validateMediaUrl,
} from "../src/browser/media.js";
import { BrowserError } from "../src/errors.js";

describe("validateMediaUrl", () => {
  it("allows the whitelisted Google media hosts", () => {
    expect(validateMediaUrl("https://googleusercontent.com/a")).toBe("https://googleusercontent.com/a");
    expect(validateMediaUrl("https://lh3.googleusercontent.com/a")).toBe(
      "https://lh3.googleusercontent.com/a",
    );
    expect(validateMediaUrl("https://google.com/a")).toBe("https://google.com/a");
    expect(validateMediaUrl("https://ggpht.com/a")).toBe("https://ggpht.com/a");
    expect(validateMediaUrl("https://gstatic.com/a")).toBe("https://gstatic.com/a");
    expect(validateMediaUrl("https://www.gstatic.com/a")).toBe("https://www.gstatic.com/a");
  });

  it("upgrades http:// to https:// on allowed hosts", () => {
    expect(validateMediaUrl("http://lh3.googleusercontent.com/abc=s1536")).toBe(
      "https://lh3.googleusercontent.com/abc=s1536",
    );
    expect(validateMediaUrl("http://google.com/x")).toBe("https://google.com/x");
  });

  it("rejects non-Google hosts", () => {
    expect(() => validateMediaUrl("http://evil.com/x")).toThrow(BrowserError);
    expect(() => validateMediaUrl("https://evil.com/x")).toThrow(BrowserError);
    expect(() => validateMediaUrl("https://evil.com/x")).toThrow(/Disallowed media host 'evil.com'/);
    // Suffix spoofing must not pass.
    expect(() => validateMediaUrl("https://google.com.evil.com/x")).toThrow(BrowserError);
    expect(() => validateMediaUrl("https://notgoogleusercontent.com/x")).toThrow(BrowserError);
  });

  it("rejects embedded credentials", () => {
    expect(() => validateMediaUrl("https://user:pass@google.com/x")).toThrow(BrowserError);
    expect(() => validateMediaUrl("https://user:pass@google.com/x")).toThrow(
      /must not contain embedded credentials/,
    );
    expect(() => validateMediaUrl("https://user@google.com/x")).toThrow(BrowserError);
  });

  it("rejects non-443 ports", () => {
    expect(() => validateMediaUrl("https://google.com:8443/x")).toThrow(BrowserError);
    expect(() => validateMediaUrl("https://google.com:8443/x")).toThrow(/Disallowed port '8443'/);
    expect(() => validateMediaUrl("http://lh3.googleusercontent.com:8080/x")).toThrow(BrowserError);
  });

  it("allows the implicit and explicit 443 port", () => {
    expect(validateMediaUrl("https://lh3.googleusercontent.com:443/abc")).toBe(
      "https://lh3.googleusercontent.com/abc",
    );
  });

  it("rejects non-http(s) protocols", () => {
    expect(() => validateMediaUrl("ftp://google.com/x")).toThrow(/Disallowed media protocol/);
    expect(() => validateMediaUrl("file:///etc/passwd")).toThrow(BrowserError);
    expect(() => validateMediaUrl("data:text/plain,hi")).toThrow(BrowserError);
  });

  it("rejects empty and malformed URLs", () => {
    expect(() => validateMediaUrl("")).toThrow(/Media URL is empty/);
    expect(() => validateMediaUrl("   ")).toThrow(/Media URL is empty/);
    expect(() => validateMediaUrl("not a url")).toThrow(/Invalid media URL/);
  });

  it("trims surrounding whitespace", () => {
    expect(validateMediaUrl("  https://ggpht.com/a  ")).toBe("https://ggpht.com/a");
  });
});

describe("isGeminiBlobUrl", () => {
  it("accepts strictly same-origin https gemini.google.com blob URLs", () => {
    expect(isGeminiBlobUrl("blob:https://gemini.google.com/38080a9f-73f5-41e1-a259-7d23907e2b0b")).toBe(
      true,
    );
    expect(isGeminiBlobUrl("  blob:https://gemini.google.com/uuid-123  ")).toBe(true);
  });

  it("rejects non-gemini or non-https blob URLs", () => {
    expect(isGeminiBlobUrl("blob:https://evil.com/abc")).toBe(false);
    expect(isGeminiBlobUrl("blob:http://gemini.google.com/abc")).toBe(false);
    expect(isGeminiBlobUrl("blob:https://gemini.google.com.evil.com/abc")).toBe(false);
    expect(isGeminiBlobUrl("javascript:alert(1)")).toBe(false);
    expect(isGeminiBlobUrl("https://gemini.google.com/app")).toBe(false);
  });
});

describe("toFullResImageUrl", () => {
  it("rewrites sizing suffixes to =s0 on googleusercontent.com", () => {
    expect(toFullResImageUrl("https://lh3.googleusercontent.com/abc=s1536")).toBe(
      "https://lh3.googleusercontent.com/abc=s0",
    );
    expect(toFullResImageUrl("https://lh3.googleusercontent.com/abc=w1024-h576-rj")).toBe(
      "https://lh3.googleusercontent.com/abc=s0",
    );
    expect(toFullResImageUrl("https://lh3.googleusercontent.com/abc=h512")).toBe(
      "https://lh3.googleusercontent.com/abc=s0",
    );
    expect(toFullResImageUrl("https://lh3.googleusercontent.com/abc=s512-rj")).toBe(
      "https://lh3.googleusercontent.com/abc=s0",
    );
  });

  it("appends =s0 to a bare googleusercontent.com path", () => {
    expect(toFullResImageUrl("https://lh3.googleusercontent.com/abc123")).toBe(
      "https://lh3.googleusercontent.com/abc123=s0",
    );
    expect(toFullResImageUrl("https://googleusercontent.com/abc123")).toBe(
      "https://googleusercontent.com/abc123=s0",
    );
  });

  it("preserves an existing =s0 suffix", () => {
    expect(toFullResImageUrl("https://lh3.googleusercontent.com/abc=s0")).toBe(
      "https://lh3.googleusercontent.com/abc=s0",
    );
  });

  it("leaves .svg paths untouched", () => {
    expect(toFullResImageUrl("https://lh3.googleusercontent.com/icon.svg")).toBe(
      "https://lh3.googleusercontent.com/icon.svg",
    );
    expect(toFullResImageUrl("https://lh3.googleusercontent.com/ICON.SVG")).toBe(
      "https://lh3.googleusercontent.com/ICON.SVG",
    );
  });

  it("leaves URLs with a query string or fragment untouched", () => {
    expect(toFullResImageUrl("https://lh3.googleusercontent.com/abc=s1536?foo=1")).toBe(
      "https://lh3.googleusercontent.com/abc=s1536?foo=1",
    );
    expect(toFullResImageUrl("https://lh3.googleusercontent.com/abc#frag")).toBe(
      "https://lh3.googleusercontent.com/abc#frag",
    );
  });

  it("leaves non-googleusercontent hosts untouched", () => {
    expect(toFullResImageUrl("https://www.gstatic.com/abc=s1536")).toBe(
      "https://www.gstatic.com/abc=s1536",
    );
    expect(toFullResImageUrl("https://ggpht.com/abc123")).toBe("https://ggpht.com/abc123");
  });

  it("leaves non-sizing `=` suffixes untouched", () => {
    expect(toFullResImageUrl("https://lh3.googleusercontent.com/abc=xyz")).toBe(
      "https://lh3.googleusercontent.com/abc=xyz",
    );
  });

  it("validates the input host first", () => {
    expect(() => toFullResImageUrl("https://evil.com/abc=s1536")).toThrow(BrowserError);
  });
});

describe("looksLikeHtml", () => {
  it("detects an HTML doctype", () => {
    expect(looksLikeHtml(Buffer.from("<!doctype html><html><body>hi</body></html>"))).toBe(true);
    expect(looksLikeHtml(Buffer.from("<!DOCTYPE HTML>"))).toBe(true);
  });

  it("detects a bare <html> document", () => {
    expect(looksLikeHtml(Buffer.from("<html><head></head></html>"))).toBe(true);
  });

  it("detects HTML behind a UTF-8 BOM", () => {
    const bom = Buffer.from([0xef, 0xbb, 0xbf]);
    expect(looksLikeHtml(Buffer.concat([bom, Buffer.from("<html><body>x</body></html>")]))).toBe(true);
    expect(looksLikeHtml(Buffer.concat([bom, Buffer.from("<!doctype html>")]))).toBe(true);
  });

  it("tolerates leading whitespace", () => {
    expect(looksLikeHtml(Buffer.from("\n\n   <!doctype html>"))).toBe(true);
  });

  it("does not flag an XML SVG document", () => {
    expect(
      looksLikeHtml(Buffer.from('<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg"></svg>')),
    ).toBe(false);
  });

  it("flags an XML document that is not SVG", () => {
    expect(looksLikeHtml(Buffer.from('<?xml version="1.0"?><html><body/></html>'))).toBe(true);
  });

  it("returns false for empty and binary payloads", () => {
    expect(looksLikeHtml(Buffer.alloc(0))).toBe(false);
    expect(looksLikeHtml(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(false);
    expect(looksLikeHtml(Buffer.from("just some text"))).toBe(false);
  });
});

describe("detectRasterFormat", () => {
  it("detects PNG", () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
    expect(detectRasterFormat(png)).toBe("png");
  });

  it("detects JPEG", () => {
    expect(detectRasterFormat(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]))).toBe("jpeg");
  });

  it("detects WebP", () => {
    const webp = Buffer.concat([
      Buffer.from("RIFF", "ascii"),
      Buffer.from([0x24, 0x00, 0x00, 0x00]),
      Buffer.from("WEBPVP8 ", "ascii"),
    ]);
    expect(detectRasterFormat(webp)).toBe("webp");
  });

  it("detects both GIF signatures", () => {
    expect(detectRasterFormat(Buffer.from("GIF87a\u0000\u0000", "binary"))).toBe("gif");
    expect(detectRasterFormat(Buffer.from("GIF89a\u0000\u0000", "binary"))).toBe("gif");
  });

  it("returns null for garbage, truncated and empty buffers", () => {
    expect(detectRasterFormat(Buffer.from("not-an-image-at-all"))).toBeNull();
    expect(detectRasterFormat(Buffer.alloc(0))).toBeNull();
    expect(detectRasterFormat(Buffer.from([0x89, 0x50]))).toBeNull();
    expect(detectRasterFormat(Buffer.from([0xff, 0xd8]))).toBeNull();
    // RIFF container that is not WebP.
    expect(
      detectRasterFormat(Buffer.concat([Buffer.from("RIFF", "ascii"), Buffer.alloc(4), Buffer.from("WAVE", "ascii")])),
    ).toBeNull();
  });
});

describe("parseFfprobeJson", () => {
  const validProbe = JSON.stringify({
    streams: [
      { codec_type: "video", codec_name: "h264", width: 320, height: 240 },
      {
        codec_type: "audio",
        codec_name: "mp3",
        sample_rate: "48000",
        channels: 2,
        bit_rate: "192000",
        duration: "123.40",
      },
    ],
    format: { duration: "123.45", bit_rate: "192000", size: "2469000" },
  });

  it("parses a valid audio stream with duration > 5s", () => {
    expect(parseFfprobeJson(validProbe)).toEqual({
      durationSec: 123.45,
      codec: "mp3",
      sampleRate: 48000,
      channels: 2,
      bitRate: 192000,
      sizeBytes: 2469000,
    });
  });

  it("falls back to the stream duration when format.duration is missing", () => {
    const probe = JSON.stringify({
      streams: [{ codec_type: "audio", codec_name: "aac", duration: "42.5" }],
      format: {},
    });
    const result = parseFfprobeJson(probe, 999);
    expect(result.durationSec).toBe(42.5);
    expect(result.codec).toBe("aac");
    expect(result.sizeBytes).toBe(999);
  });

  it("uses fallbackSizeBytes only when format.size is absent", () => {
    const probe = JSON.stringify({
      streams: [{ codec_type: "audio", codec_name: "opus", duration: "30" }],
      format: { duration: "30", size: "1234" },
    });
    expect(parseFfprobeJson(probe, 999).sizeBytes).toBe(1234);
  });

  it("defaults optional fields to null", () => {
    const probe = JSON.stringify({
      streams: [{ codec_type: "audio", duration: "30" }],
      format: { duration: "30" },
    });
    expect(parseFfprobeJson(probe)).toEqual({
      durationSec: 30,
      codec: null,
      sampleRate: null,
      channels: null,
      bitRate: null,
      sizeBytes: 0,
    });
  });

  it("rejects durations of 5 seconds or less", () => {
    const shortProbe = JSON.stringify({
      streams: [{ codec_type: "audio", codec_name: "mp3" }],
      format: { duration: "5" },
    });
    expect(() => parseFfprobeJson(shortProbe)).toThrow(BrowserError);
    expect(() => parseFfprobeJson(shortProbe)).toThrow(/Invalid audio duration/);

    const shorterProbe = JSON.stringify({
      streams: [{ codec_type: "audio", codec_name: "mp3" }],
      format: { duration: "1.2" },
    });
    expect(() => parseFfprobeJson(shorterProbe)).toThrow(BrowserError);
  });

  it("rejects a missing duration", () => {
    const probe = JSON.stringify({ streams: [{ codec_type: "audio", codec_name: "mp3" }], format: {} });
    expect(() => parseFfprobeJson(probe)).toThrow(/Invalid audio duration \(unknowns\)/);
  });

  it("rejects unparseable JSON", () => {
    expect(() => parseFfprobeJson("not json")).toThrow(BrowserError);
    expect(() => parseFfprobeJson("not json")).toThrow(/Failed to parse ffprobe JSON output/);
  });

  it("rejects non-object payloads", () => {
    expect(() => parseFfprobeJson("null")).toThrow(/Invalid ffprobe JSON structure/);
    expect(() => parseFfprobeJson('"a string"')).toThrow(/Invalid ffprobe JSON structure/);
  });

  it("rejects payloads without media streams", () => {
    expect(() => parseFfprobeJson(JSON.stringify({ streams: [], format: { duration: "30" } }))).toThrow(
      /no media streams/,
    );
    expect(() => parseFfprobeJson(JSON.stringify({ format: { duration: "30" } }))).toThrow(
      /no media streams/,
    );
  });
});

describe("parseEbur128Output", () => {
  const summaryBlock = [
    "[Parsed_ebur128_0 @ 0x7f8] Summary:",
    "",
    "  Integrated loudness:",
    "    I:         -14.2 LUFS",
    "    Threshold: -24.6 LUFS",
    "",
    "  Loudness range:",
    "    LRA:         6.1 LU",
    "    Threshold: -34.1 LUFS",
    "    LRA low:   -20.1 LUFS",
    "    LRA high:  -14.0 LUFS",
    "",
    "  True peak:",
    "    Peak:       -1.2 dBFS",
    "",
  ].join("\n");

  it("extracts I / LRA / Peak from the Summary section", () => {
    expect(parseEbur128Output(summaryBlock)).toEqual({
      integratedLufs: -14.2,
      lraLu: 6.1,
      truePeakDbfs: -1.2,
    });
  });

  it("ignores progress lines emitted before the last Summary:", () => {
    const progress = [
      "[Parsed_ebur128_0 @ 0x7f8] t: 0.4  TARGET:-23 LUFS    M: -30.1 S:-120.7     I: -30.1 LUFS       LRA:   0.0 LU  FTPK: -20.0 -20.0 dBFS  TPK: -20.0 -20.0 dBFS",
      "[Parsed_ebur128_0 @ 0x7f8] t: 0.8  TARGET:-23 LUFS    M: -29.9 S:-120.7     I: -29.9 LUFS       LRA:   0.0 LU  FTPK: -19.0 -19.0 dBFS  TPK: -19.0 -19.0 dBFS",
      "",
    ].join("\n");
    expect(parseEbur128Output(progress + summaryBlock)).toEqual({
      integratedLufs: -14.2,
      lraLu: 6.1,
      truePeakDbfs: -1.2,
    });
  });

  it("falls back to the whole output when no Summary: marker exists", () => {
    const noSummary = "    I:         -9.5 LUFS\n    LRA:        11.0 LU\n    Peak:        0.3 dBFS\n";
    expect(parseEbur128Output(noSummary)).toEqual({
      integratedLufs: -9.5,
      lraLu: 11,
      truePeakDbfs: 0.3,
    });
  });

  it("returns nulls for missing metrics", () => {
    expect(parseEbur128Output("")).toEqual({
      integratedLufs: null,
      lraLu: null,
      truePeakDbfs: null,
    });
    expect(parseEbur128Output("Summary:\n  Integrated loudness:\n    I:  -20.0 LUFS\n")).toEqual({
      integratedLufs: -20,
      lraLu: null,
      truePeakDbfs: null,
    });
  });
});
