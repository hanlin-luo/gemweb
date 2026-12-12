import { describe, expect, it } from "vitest";
import { extractCidFromUrl, isQuotaText, isRefusalText } from "../src/browser/gemini-page.js";

describe("isRefusalText — English", () => {
  it("flags first-person generation refusals for both kinds", () => {
    const refusals = [
      "I can't generate images of real people.",
      "I cannot create that image for you.",
      "I'm unable to generate that.",
      "Sorry, I couldn't generate that.",
      "I can't create music for you.",
      "I'm having a hard time fulfilling this request.",
    ];
    for (const text of refusals) {
      expect(isRefusalText(text, "image")).toBe(true);
      expect(isRefusalText(text, "music")).toBe(true);
    }
  });

  it("flags generic error phrases for both kinds", () => {
    for (const text of ["I seem to be encountering an error", "Something went wrong"]) {
      expect(isRefusalText(text, "image")).toBe(true);
      expect(isRefusalText(text, "music")).toBe(true);
    }
  });

  it("flags image-only refusal phrasings", () => {
    const imageOnly = [
      "I can't help with that request.",
      "This doesn't comply with our guidelines.",
      "That violates my policies.",
      "Image generation isn't available right now.",
    ];
    for (const text of imageOnly) {
      expect(isRefusalText(text, "image")).toBe(true);
      expect(isRefusalText(text, "music")).toBe(false);
    }
  });

  it("flags music-only refusal phrasings", () => {
    expect(isRefusalText("Music generation is not available right now.", "music")).toBe(true);
    expect(isRefusalText("Music generation is not available right now.", "image")).toBe(false);
    const liveFailure =
      "Music generation could not complete for this request. Please try again, or adjust the prompt slightly (for example, by describing the mood or instruments in a different way) and give it another shot.";
    expect(isRefusalText(liveFailure, "music")).toBe(true);
    expect(isRefusalText(liveFailure, "image")).toBe(false);
    expect(isRefusalText("Generation failed. Please try again.", "music")).toBe(true);
  });

  it("is case-insensitive", () => {
    expect(isRefusalText("i can't generate images", "image")).toBe(true);
    expect(isRefusalText("SOMETHING WENT WRONG", "music")).toBe(true);
  });
});

describe("isRefusalText — Chinese", () => {
  it("flags Chinese refusals for both kinds", () => {
    const shared = [
      "抱歉，我无法生成音频。",
      "抱歉，我不能直接生成图片。",
      "抱歉，我无法满足该请求。",
      "暂时无法生成，请稍后再试。",
      "遇到错误，请重试。",
    ];
    for (const text of shared) {
      expect(isRefusalText(text, "image")).toBe(true);
      expect(isRefusalText(text, "music")).toBe(true);
    }
  });

  it("flags Chinese direct-generation and policy refusals for both kinds", () => {
    expect(isRefusalText("抱歉，我无法直接生成音频。", "image")).toBe(true);
    expect(isRefusalText("抱歉，我无法直接生成音频。", "music")).toBe(true);
    expect(isRefusalText("该请求不符合我们的政策。", "image")).toBe(true);
    expect(isRefusalText("该请求不符合我们的政策。", "music")).toBe(true);
  });

  it("flags music-only Chinese refusals", () => {
    // `无法创作` exists only in the music list.
    expect(isRefusalText("抱歉，我无法创作音乐。", "music")).toBe(true);
    expect(isRefusalText("抱歉，我无法创作音乐。", "image")).toBe(false);
  });
});

describe("isRefusalText — non-refusals", () => {
  it("does not flag normal creative or descriptive output", () => {
    const normal = [
      "A photorealistic red cat sitting on a windowsill at sunset, soft bokeh, 2K detail.",
      "Here is a calm piano piece in C major with gentle arpeggios.",
      "Sure! I created a 16:9 landscape image for you.",
      "Here is your 2K image of a red cat.",
      "已为你生成 16:9 的风景图。",
      "这是一段舒缓的钢琴曲，C 大调。",
    ];
    for (const text of normal) {
      expect(isRefusalText(text, "image")).toBe(false);
      expect(isRefusalText(text, "music")).toBe(false);
    }
  });

  it("does not flag empty or whitespace-only text", () => {
    for (const text of ["", "   ", "\n\t"]) {
      expect(isRefusalText(text, "image")).toBe(false);
      expect(isRefusalText(text, "music")).toBe(false);
    }
  });
});

describe("isQuotaText", () => {
  it("flags English quota messages", () => {
    const quotaTexts = [
      "You have reached your limit for image generation.",
      "You've hit the daily limit.",
      "You exceeded the usage limit.",
      "usage limit reached",
      "image limit",
      "music limit",
      "try again later",
      "quota exceeded",
      "quota reached",
      "Upgrade to Pro for more.",
      "Upgrade your plan for more.",
      "You are out of credits.",
    ];
    for (const text of quotaTexts) {
      expect(isQuotaText(text)).toBe(true);
    }
  });

  it("flags Chinese quota messages", () => {
    for (const text of ["配额已达上限", "已达到上限", "配额不足", "额度已用完", "超出限额", "请稍后再试"]) {
      expect(isQuotaText(text)).toBe(true);
    }
  });

  it("does not flag normal text", () => {
    const normal = [
      "A photorealistic red cat sitting on a windowsill.",
      "Here is your generated image.",
      "A calm piano piece.",
      "The speed limit is 60.",
      "The limit of the city is far away.",
    ];
    for (const text of normal) {
      expect(isQuotaText(text)).toBe(false);
    }
  });

  it("does not flag empty or whitespace-only text", () => {
    expect(isQuotaText("")).toBe(false);
    expect(isQuotaText("   ")).toBe(false);
  });
});

describe("extractCidFromUrl", () => {
  it("prefixes a bare conversation id with c_", () => {
    expect(extractCidFromUrl("https://gemini.google.com/app/abc123def?hl=en")).toBe(
      "c_abc123def",
    );
    expect(extractCidFromUrl("https://gemini.google.com/app/9f8e7d")).toBe("c_9f8e7d");
    expect(extractCidFromUrl("https://gemini.google.com/app/a-b_C9")).toBe("c_a-b_C9");
  });

  it("keeps an existing c_ prefix", () => {
    expect(extractCidFromUrl("https://gemini.google.com/app/c_xyz987")).toBe("c_xyz987");
    expect(extractCidFromUrl("https://gemini.google.com/app/c_")).toBe("c_");
  });

  it("ignores query strings and fragments", () => {
    expect(extractCidFromUrl("https://gemini.google.com/app/abc123def?hl=en")).toBe(
      "c_abc123def",
    );
    expect(extractCidFromUrl("https://gemini.google.com/app/abc#x")).toBe("c_abc");
    expect(extractCidFromUrl("https://gemini.google.com/app/abc/")).toBe("c_abc");
  });

  it("returns undefined when there is no /app/<id> segment", () => {
    expect(extractCidFromUrl("https://gemini.google.com/app")).toBeUndefined();
    expect(extractCidFromUrl("https://gemini.google.com/")).toBeUndefined();
    expect(extractCidFromUrl("https://gemini.google.com/app?hl=en")).toBeUndefined();
    expect(extractCidFromUrl("https://accounts.google.com/signin")).toBeUndefined();
    expect(extractCidFromUrl("not a url")).toBeUndefined();
    expect(extractCidFromUrl("")).toBeUndefined();
  });
});
