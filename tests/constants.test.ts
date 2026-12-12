import { describe, expect, it } from "vitest";
import {
  CHAT_MODELS,
  IMAGE_ASPECTS,
  IMAGE_MODELS,
  MODELS,
  MUSIC_GENRES,
  MUSIC_MODELS,
  MUSIC_TEMPLATES,
  THINKING_LEVELS,
  normalizeChatModel,
  normalizeImageAspect,
  normalizeImageFormat,
  normalizeImageModel,
  normalizeMusicGenre,
  normalizeMusicLength,
  normalizeMusicModel,
  normalizeMusicTemplate,
  normalizeMusicVocals,
  normalizeThinkingLevel,
} from "../src/constants.js";
import { ValidationError } from "../src/errors.js";

describe("normalizeImageModel", () => {
  it("defaults to nb3 when no model is given", () => {
    const spec = normalizeImageModel();
    expect(spec).toBe(MODELS.nb3);
    expect(spec.key).toBe("nb3");
    expect(spec.hash).toBe("e6fa609c3fa255c0");
    expect(spec.defaultThinking).toBe("high");
    expect(spec.supportsThinking).toBe(true);
  });

  it("resolves nano-banana-3 aliases to nb3", () => {
    for (const alias of ["nano-banana-3", "nanobanana-3", "nb3", "  NB3  "]) {
      expect(normalizeImageModel(alias).key).toBe("nb3");
    }
  });

  it("resolves nano-banana-2 aliases to nb2", () => {
    for (const alias of ["nano-banana-2", "nanobanana-2", "nb2", "NB2"]) {
      const spec = normalizeImageModel(alias);
      expect(spec.key).toBe("nb2");
      expect(spec.hash).toBe("56fdd199312815e2");
      expect(spec.defaultThinking).toBe("low");
    }
  });

  it("resolves gemini-4-neon / 4-neon aliases to neon", () => {
    for (const alias of ["gemini-4-neon", "4-neon", "neon"]) {
      expect(normalizeImageModel(alias).key).toBe("neon");
    }
  });

  it("resolves 4-hydrogen / gemini-4-hydrogen aliases to hydrogen", () => {
    for (const alias of ["4-hydrogen", "gemini-4-hydrogen", "hydrogen"]) {
      expect(normalizeImageModel(alias).key).toBe("hydrogen");
    }
  });

  it("resolves the `default` alias to fast", () => {
    expect(normalizeImageModel("default").key).toBe("fast");
  });

  it("supports auto with a null model hash", () => {
    const spec = normalizeImageModel("auto");
    expect(spec.key).toBe("auto");
    expect(spec.hash).toBeNull();
    expect(spec.supportsThinking).toBe(false);
  });

  it("rejects models that exist but are incompatible with image generation", () => {
    // `lite` and `thinking` are real models but absent from IMAGE_MODELS.
    expect(IMAGE_MODELS).not.toContain("lite");
    expect(() => normalizeImageModel("lite")).toThrow(ValidationError);
    expect(() => normalizeImageModel("flash-lite")).toThrow(ValidationError);
    expect(() => normalizeImageModel("thinking")).toThrow(ValidationError);
    expect(() => normalizeImageModel("argon")).toThrow(ValidationError);
    expect(() => normalizeImageModel("lite")).toThrow(/not supported for image generation/);
  });

  it("rejects unknown model names", () => {
    expect(() => normalizeImageModel("nope")).toThrow(ValidationError);
    expect(() => normalizeImageModel("nope")).toThrow(/Unknown model 'nope'/);
    expect(() => normalizeImageModel("")).toThrow(ValidationError);
  });
});

describe("normalizeMusicModel", () => {
  it("defaults to neon when no model is given", () => {
    const spec = normalizeMusicModel();
    expect(spec.key).toBe("neon");
    expect(spec.hash).toBe("e6fa609c3fa255c0");
  });

  it("accepts every model listed in MUSIC_MODELS", () => {
    for (const key of MUSIC_MODELS) {
      expect(normalizeMusicModel(key).key).toBe(key);
    }
  });

  it("resolves flash-lite to lite (allowed for music)", () => {
    const spec = normalizeMusicModel("flash-lite");
    expect(spec.key).toBe("lite");
    expect(spec.hash).toBe("8c46e95b1a07cecc");
    expect(spec.supportsThinking).toBe(false);
  });

  it("resolves gemini-4-argon to argon", () => {
    expect(normalizeMusicModel("gemini-4-argon").key).toBe("argon");
    expect(normalizeMusicModel("4-argon").key).toBe("argon");
  });

  it("rejects image-only models", () => {
    expect(MUSIC_MODELS).not.toContain("nb3");
    expect(() => normalizeMusicModel("nano-banana-3")).toThrow(ValidationError);
    expect(() => normalizeMusicModel("nb2")).toThrow(/not supported for music generation/);
  });

  it("rejects unknown model names", () => {
    expect(() => normalizeMusicModel("definitely-not-a-model")).toThrow(ValidationError);
  });
});

describe("normalizeChatModel", () => {
  it("defaults to neon when no model is given", () => {
    expect(normalizeChatModel().key).toBe("neon");
  });

  it("accepts every model listed in CHAT_MODELS", () => {
    for (const key of CHAT_MODELS) {
      expect(normalizeChatModel(key).key).toBe(key);
    }
  });

  it("resolves aliases such as gemini-4-neon and 4-hydrogen", () => {
    expect(normalizeChatModel("gemini-4-neon").key).toBe("neon");
    expect(normalizeChatModel("4-hydrogen").key).toBe("hydrogen");
    expect(normalizeChatModel("flash-lite").key).toBe("lite");
  });

  it("does not restrict chat to CHAT_MODELS (any known model resolves)", () => {
    // normalizeChatModel deliberately skips the capability allow-list.
    expect(CHAT_MODELS).not.toContain("nb3");
    expect(normalizeChatModel("nano-banana-3").key).toBe("nb3");
  });

  it("rejects unknown model names", () => {
    expect(() => normalizeChatModel("nope")).toThrow(ValidationError);
    expect(() => normalizeChatModel("nope")).toThrow(/Unknown model 'nope'/);
  });
});

describe("normalizeThinkingLevel", () => {
  it("exposes exactly low/medium/high", () => {
    expect([...THINKING_LEVELS]).toEqual(["low", "medium", "high"]);
  });

  it("falls back to high by default", () => {
    expect(normalizeThinkingLevel(undefined)).toBe("high");
    expect(normalizeThinkingLevel("")).toBe("high");
    expect(normalizeThinkingLevel("   ")).toBe("high");
  });

  it("honours an explicit fallback", () => {
    expect(normalizeThinkingLevel(undefined, "low")).toBe("low");
    expect(normalizeThinkingLevel("", "medium")).toBe("medium");
  });

  it("normalizes case and surrounding whitespace", () => {
    expect(normalizeThinkingLevel("LOW")).toBe("low");
    expect(normalizeThinkingLevel("  Medium  ")).toBe("medium");
    expect(normalizeThinkingLevel("high")).toBe("high");
  });

  it("rejects unknown levels", () => {
    expect(() => normalizeThinkingLevel("ultra")).toThrow(ValidationError);
    expect(() => normalizeThinkingLevel("ultra")).toThrow(/Unknown thinking level 'ultra'/);
  });
});

describe("normalizeImageAspect", () => {
  it("returns undefined for empty input", () => {
    expect(normalizeImageAspect()).toBeUndefined();
    expect(normalizeImageAspect("")).toBeUndefined();
    expect(normalizeImageAspect("   ")).toBeUndefined();
  });

  it("passes through canonical ratios", () => {
    for (const ratio of IMAGE_ASPECTS) {
      expect(normalizeImageAspect(ratio)).toBe(ratio);
    }
  });

  it("maps aliases to canonical ratios", () => {
    expect(normalizeImageAspect("square")).toBe("1:1");
    expect(normalizeImageAspect("portrait")).toBe("9:16");
    expect(normalizeImageAspect("vertical")).toBe("9:16");
    expect(normalizeImageAspect("landscape")).toBe("16:9");
    expect(normalizeImageAspect("horizontal")).toBe("16:9");
    expect(normalizeImageAspect("wide")).toBe("16:9");
  });

  it("is case- and whitespace-insensitive", () => {
    expect(normalizeImageAspect("  SQUARE ")).toBe("1:1");
    expect(normalizeImageAspect("Landscape")).toBe("16:9");
    expect(normalizeImageAspect(" 3:4 ")).toBe("3:4");
  });

  it("rejects unknown ratios", () => {
    expect(() => normalizeImageAspect("2:1")).toThrow(ValidationError);
    expect(() => normalizeImageAspect("21:9")).toThrow(/Unknown aspect ratio '21:9'/);
  });
});

describe("normalizeImageFormat", () => {
  it("defaults to png", () => {
    expect(normalizeImageFormat()).toBe("png");
    expect(normalizeImageFormat("")).toBe("png");
    expect(normalizeImageFormat("  ")).toBe("png");
  });

  it("maps jpg to jpeg", () => {
    expect(normalizeImageFormat("jpg")).toBe("jpeg");
    expect(normalizeImageFormat("JPG")).toBe("jpeg");
    expect(normalizeImageFormat(" jpeg ")).toBe("jpeg");
  });

  it("passes through png and webp", () => {
    expect(normalizeImageFormat("png")).toBe("png");
    expect(normalizeImageFormat("WEBP")).toBe("webp");
  });

  it("rejects unsupported formats", () => {
    expect(() => normalizeImageFormat("gif")).toThrow(ValidationError);
    expect(() => normalizeImageFormat("bmp")).toThrow(/Unknown image format 'bmp'/);
  });
});

describe("normalizeMusicLength", () => {
  it("defaults to Standard when omitted", () => {
    expect(normalizeMusicLength()).toBe("Standard");
  });

  it("rejects an empty string (only `undefined` falls back to the default)", () => {
    expect(() => normalizeMusicLength("")).toThrow(ValidationError);
    expect(() => normalizeMusicLength("   ")).toThrow(ValidationError);
  });

  it("normalizes case and whitespace", () => {
    expect(normalizeMusicLength("short")).toBe("Short");
    expect(normalizeMusicLength(" SHORT ")).toBe("Short");
    expect(normalizeMusicLength("Standard")).toBe("Standard");
    expect(normalizeMusicLength("standard")).toBe("Standard");
  });

  it("rejects unknown lengths", () => {
    expect(() => normalizeMusicLength("long")).toThrow(ValidationError);
    expect(() => normalizeMusicLength("long")).toThrow(/Unknown music length 'long'/);
  });
});

describe("normalizeMusicVocals", () => {
  it("defaults to Instrumental when omitted", () => {
    expect(normalizeMusicVocals()).toBe("Instrumental");
  });

  it("rejects an empty string (only `undefined` falls back to the default)", () => {
    expect(() => normalizeMusicVocals("")).toThrow(ValidationError);
    expect(() => normalizeMusicVocals("   ")).toThrow(ValidationError);
  });

  it("maps all supported modes to their UI labels", () => {
    expect(normalizeMusicVocals("instrumental")).toBe("Instrumental");
    expect(normalizeMusicVocals("vocals")).toBe("Vocals on");
    expect(normalizeMusicVocals("vocals_on")).toBe("Vocals on");
    expect(normalizeMusicVocals("vocals-on")).toBe("Vocals on");
    expect(normalizeMusicVocals("custom")).toBe("Custom, Based on your prompt");
  });

  it("normalizes case and separators", () => {
    expect(normalizeMusicVocals("  VOCALS ON ")).toBe("Vocals on");
    expect(normalizeMusicVocals("Custom")).toBe("Custom, Based on your prompt");
  });

  it("rejects unknown modes", () => {
    expect(() => normalizeMusicVocals("none")).toThrow(ValidationError);
    expect(() => normalizeMusicVocals("none")).toThrow(/Unknown vocals mode 'none'/);
  });
});

describe("normalizeMusicGenre", () => {
  it("returns undefined for empty input", () => {
    expect(normalizeMusicGenre()).toBeUndefined();
    expect(normalizeMusicGenre("")).toBeUndefined();
    expect(normalizeMusicGenre("   ")).toBeUndefined();
  });

  it("matches canonical genres case-insensitively", () => {
    for (const genre of MUSIC_GENRES) {
      expect(normalizeMusicGenre(genre)).toBe(genre);
      expect(normalizeMusicGenre(genre.toUpperCase())).toBe(genre);
    }
  });

  it("resolves aliases", () => {
    expect(normalizeMusicGenre("lofi")).toBe("Lo-fi");
    expect(normalizeMusicGenre("hip hop")).toBe("Hip-hop & rap");
    expect(normalizeMusicGenre("hip-hop")).toBe("Hip-hop & rap");
    expect(normalizeMusicGenre("hiphop")).toBe("Hip-hop & rap");
    expect(normalizeMusicGenre("rap")).toBe("Hip-hop & rap");
    expect(normalizeMusicGenre("rnb")).toBe("R&B");
    expect(normalizeMusicGenre("jazz")).toBe("Jazz & blues");
    expect(normalizeMusicGenre("kpop")).toBe("K-pop");
    expect(normalizeMusicGenre("afrobeat")).toBe("Afrobeats");
  });

  it("maps custom / none / prompt to the custom label", () => {
    const customLabel = "Custom, Based on your prompt";
    expect(normalizeMusicGenre("custom")).toBe(customLabel);
    expect(normalizeMusicGenre("CUSTOM")).toBe(customLabel);
    expect(normalizeMusicGenre("none")).toBe(customLabel);
    expect(normalizeMusicGenre("prompt")).toBe(customLabel);
  });

  it("rejects unknown genres", () => {
    expect(() => normalizeMusicGenre("disco")).toThrow(ValidationError);
    expect(() => normalizeMusicGenre("disco")).toThrow(/Unknown music genre 'disco'/);
  });
});

describe("normalizeMusicTemplate", () => {
  it("returns undefined for empty input", () => {
    expect(normalizeMusicTemplate()).toBeUndefined();
    expect(normalizeMusicTemplate("")).toBeUndefined();
    expect(normalizeMusicTemplate("   ")).toBeUndefined();
  });

  it("matches every bundled template case-insensitively", () => {
    for (const template of MUSIC_TEMPLATES) {
      expect(normalizeMusicTemplate(template)).toBe(template);
      expect(normalizeMusicTemplate(template.toLowerCase())).toBe(template);
      expect(normalizeMusicTemplate(template.toUpperCase())).toBe(template);
    }
  });

  it("trims surrounding whitespace before matching", () => {
    expect(normalizeMusicTemplate("  Brand Jingle  ")).toBe("Brand jingle");
    expect(normalizeMusicTemplate(" soundscape ")).toBe("Soundscape");
  });

  it("rejects unknown templates", () => {
    expect(() => normalizeMusicTemplate("not-a-template")).toThrow(ValidationError);
    expect(() => normalizeMusicTemplate("not-a-template")).toThrow(
      /Unknown music template 'not-a-template'/,
    );
  });
});
