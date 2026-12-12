import { ValidationError } from "./errors.js";

export const GEMINI_ORIGIN = "https://gemini.google.com";
export const GEMINI_APP_URL = "https://gemini.google.com/app?hl=en";
export const DEFAULT_PROFILE_NAME = "default";
export const DEFAULT_IDLE_TIMEOUT_SEC = 180;

export const ALLOWED_MEDIA_HOST_SUFFIXES = [
  "googleusercontent.com",
  "google.com",
  "ggpht.com",
  "gstatic.com",
] as const;

export const THINKING_LEVELS = ["low", "medium", "high"] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

export interface ModelSpec {
  key: string;
  hash: string | null;
  uiLabels: readonly string[];
  defaultThinking: ThinkingLevel;
  supportsThinking: boolean;
}

export const MODELS: Record<string, ModelSpec> = {
  nb3: {
    key: "nb3",
    hash: "e6fa609c3fa255c0",
    uiLabels: ["Neon", "Deeper analysis", "Pro"],
    defaultThinking: "high",
    supportsThinking: true,
  },
  neon: {
    key: "neon",
    hash: "e6fa609c3fa255c0",
    uiLabels: ["Neon", "Deeper analysis", "Pro"],
    defaultThinking: "high",
    supportsThinking: true,
  },
  pro: {
    key: "pro",
    hash: "e6fa609c3fa255c0",
    uiLabels: ["Neon", "Deeper analysis", "Pro"],
    defaultThinking: "high",
    supportsThinking: true,
  },
  flash: {
    key: "flash",
    hash: "56fdd199312815e2",
    uiLabels: ["Hydrogen", "Everyday help", "Fast", "Flash"],
    defaultThinking: "low",
    supportsThinking: true,
  },
  nb2: {
    key: "nb2",
    hash: "56fdd199312815e2",
    uiLabels: ["Hydrogen", "Everyday help", "Fast", "Flash"],
    defaultThinking: "low",
    supportsThinking: true,
  },
  fast: {
    key: "fast",
    hash: "56fdd199312815e2",
    uiLabels: ["Hydrogen", "Everyday help", "Fast", "Flash"],
    defaultThinking: "low",
    supportsThinking: true,
  },
  hydrogen: {
    key: "hydrogen",
    hash: "56fdd199312815e2",
    uiLabels: ["Hydrogen", "Everyday help", "Fast", "Flash"],
    defaultThinking: "low",
    supportsThinking: true,
  },
  thinking: {
    key: "thinking",
    hash: "56fdd199312815e2",
    uiLabels: ["Hydrogen", "Everyday help", "Thinking"],
    defaultThinking: "high",
    supportsThinking: true,
  },
  argon: {
    key: "argon",
    hash: "95a4c0abcba24364",
    uiLabels: ["Argon"],
    defaultThinking: "high",
    supportsThinking: true,
  },
  lite: {
    key: "lite",
    hash: "8c46e95b1a07cecc",
    uiLabels: ["Flash-Lite", "Flash Lite"],
    defaultThinking: "low",
    supportsThinking: false,
  },
  auto: {
    key: "auto",
    hash: null,
    uiLabels: ["Auto", "Adapts to your needs"],
    defaultThinking: "low",
    supportsThinking: false,
  },
};

export const MODEL_ALIASES: Record<string, string> = {
  "nano-banana-3": "nb3",
  "nanobanana-3": "nb3",
  "nano-banana-pro": "pro",
  "nb-pro": "pro",
  "nano-banana-2": "nb2",
  "nanobanana-2": "nb2",
  "gemini-4-neon": "neon",
  "4-neon": "neon",
  "gemini-3.1-pro": "pro",
  "gemini-3.5-pro": "pro",
  "gemini-3.0-pro": "pro",
  "gemini-4-hydrogen": "hydrogen",
  "4-hydrogen": "hydrogen",
  "gemini-3.8-flash": "flash",
  "gemini-3.5-flash": "flash",
  "gemini-4-argon": "argon",
  "4-argon": "argon",
  "gemini-4": "argon",
  "flash-lite": "lite",
  "gemini-3.5-flash-lite": "lite",
  default: "fast",
};

export const IMAGE_MODELS = ["nb3", "neon", "pro", "flash", "nb2", "fast", "hydrogen", "auto"] as const;
export const MUSIC_MODELS = ["neon", "pro", "argon", "flash", "hydrogen", "thinking", "lite", "auto"] as const;
export const CHAT_MODELS = ["neon", "pro", "argon", "flash", "fast", "hydrogen", "thinking", "lite", "auto"] as const;

export const IMAGE_ASPECTS = ["1:1", "3:4", "4:3", "9:16", "16:9"] as const;
export type ImageAspect = (typeof IMAGE_ASPECTS)[number];

export const IMAGE_ASPECT_ALIASES: Record<string, ImageAspect> = {
  square: "1:1",
  portrait: "9:16",
  vertical: "9:16",
  landscape: "16:9",
  horizontal: "16:9",
  wide: "16:9",
};

export const IMAGE_FORMATS = ["png", "jpeg", "webp"] as const;
export type ImageFormat = (typeof IMAGE_FORMATS)[number];

export const IMAGE_FORMAT_EXTENSIONS: Record<ImageFormat, string> = {
  png: ".png",
  jpeg: ".jpg",
  webp: ".webp",
};

export const MUSIC_LENGTHS = {
  short: "Short",
  standard: "Standard",
} as const;
export type MusicLengthKey = keyof typeof MUSIC_LENGTHS;

export const MUSIC_VOCALS = {
  custom: "Custom, Based on your prompt",
  vocals: "Vocals on",
  vocals_on: "Vocals on",
  instrumental: "Instrumental",
} as const;

export const MUSIC_GENRES = [
  "Pop",
  "Hip-hop & rap",
  "Rock",
  "K-pop",
  "Latin",
  "Electronic",
  "R&B",
  "Country",
  "Afrobeats",
  "Reggae",
  "Jazz & blues",
  "Classical",
  "Folk",
  "Lo-fi",
  "Acoustic",
  "Cinematic",
  "Ambient",
] as const;

export const MUSIC_GENRE_ALIASES: Record<string, string> = {
  "hip hop": "Hip-hop & rap",
  "hip-hop": "Hip-hop & rap",
  hiphop: "Hip-hop & rap",
  rap: "Hip-hop & rap",
  rnb: "R&B",
  "r'n'b": "R&B",
  "r and b": "R&B",
  jazz: "Jazz & blues",
  blues: "Jazz & blues",
  lofi: "Lo-fi",
  kpop: "K-pop",
  afrobeat: "Afrobeats",
  "afro beats": "Afrobeats",
};

export const MUSIC_TEMPLATES = [
  "Soundscape",
  "Background music",
  "Memorize something",
  "Text messages",
  "Intro music",
  "Montage",
  "Say it with a track",
  "Brand jingle",
  "Ringtone",
  "Streaming",
  "Speech to song",
  "Rap battle",
  "Comedy",
  "Team anthem",
  "Sports recap",
  "Party invite",
  "Happy birthday",
  "Friend appreciation",
  "Love story",
  "Birthday roast",
  "Ode to your pet",
  "Hometown tribute",
  "Weather report",
  "Business promo",
] as const;

export const LIMIT_FEATURES: Record<number, string> = {
  3: "Deep Think",
  4: "Dynamic View",
  5: "Video (Gemini Omni)",
  7: "Images",
  8: "Deep Research",
  9: "Pro Prompts",
  11: "Audio Overviews",
  14: "Slides",
  15: "Thinking Prompts",
  16: "Agent Requests",
  17: "Music (Lyria 3.5)",
  19: "Nano Banana Pro / 3",
  21: "Nano Banana 2",
};

export const LIMIT_FEATURE_IDS = Object.keys(LIMIT_FEATURES)
  .map((k) => Number(k))
  .sort((a, b) => a - b);

function resolveModelKey(name: string): string {
  const key = name.trim().toLowerCase();
  const mapped = MODEL_ALIASES[key] ?? key;
  if (!MODELS[mapped]) {
    const valid = Array.from(new Set([...Object.keys(MODELS), ...Object.keys(MODEL_ALIASES)])).sort();
    throw new ValidationError(`Unknown model '${name}'. Valid options: ${valid.join(", ")}`);
  }
  return mapped;
}

export function normalizeImageModel(model?: string): ModelSpec {
  const key = resolveModelKey(model ?? "nb3");
  if (!IMAGE_MODELS.includes(key as (typeof IMAGE_MODELS)[number])) {
    throw new ValidationError(
      `Model '${model}' is not supported for image generation. Valid: ${IMAGE_MODELS.join(", ")}`,
    );
  }
  return MODELS[key]!;
}

export function normalizeMusicModel(model?: string): ModelSpec {
  const key = resolveModelKey(model ?? "neon");
  if (!MUSIC_MODELS.includes(key as (typeof MUSIC_MODELS)[number])) {
    throw new ValidationError(
      `Model '${model}' is not supported for music generation. Valid: ${MUSIC_MODELS.join(", ")}`,
    );
  }
  return MODELS[key]!;
}

export function normalizeChatModel(model?: string): ModelSpec {
  const key = resolveModelKey(model ?? "neon");
  return MODELS[key]!;
}

export function normalizeThinkingLevel(level: string | undefined, fallback: ThinkingLevel = "high"): ThinkingLevel {
  if (level === undefined || level.trim() === "") return fallback;
  const key = level.trim().toLowerCase();
  if (!THINKING_LEVELS.includes(key as ThinkingLevel)) {
    throw new ValidationError(
      `Unknown thinking level '${level}'. Valid options: ${THINKING_LEVELS.join(", ")}`,
    );
  }
  return key as ThinkingLevel;
}

export function normalizeImageAspect(aspect?: string): ImageAspect | undefined {
  if (aspect === undefined || aspect.trim() === "") return undefined;
  const key = aspect.trim().toLowerCase();
  const mapped = IMAGE_ASPECT_ALIASES[key] ?? key;
  if (!IMAGE_ASPECTS.includes(mapped as ImageAspect)) {
    const valid = [...IMAGE_ASPECTS, ...Object.keys(IMAGE_ASPECT_ALIASES)].join(", ");
    throw new ValidationError(`Unknown aspect ratio '${aspect}'. Valid options: ${valid}`);
  }
  return mapped as ImageAspect;
}

export function normalizeImageFormat(format?: string): ImageFormat {
  if (format === undefined || format.trim() === "") return "png";
  const key = format.trim().toLowerCase();
  const normalized = key === "jpg" ? "jpeg" : key;
  if (!IMAGE_FORMATS.includes(normalized as ImageFormat)) {
    throw new ValidationError(
      `Unknown image format '${format}'. Valid options: png, jpeg, jpg, webp`,
    );
  }
  return normalized as ImageFormat;
}

export function normalizeMusicLength(length?: string): "Short" | "Standard" {
  const key = (length ?? "standard").trim().toLowerCase();
  if (key === "short") return MUSIC_LENGTHS.short;
  if (key === "standard") return MUSIC_LENGTHS.standard;
  throw new ValidationError(`Unknown music length '${length}'. Valid options: short, standard`);
}

export function normalizeMusicVocals(vocals?: string): string {
  const key = (vocals ?? "instrumental").trim().toLowerCase().replace(/[\s-]+/g, "_");
  const matched = MUSIC_VOCALS[key as keyof typeof MUSIC_VOCALS];
  if (!matched) {
    throw new ValidationError(
      `Unknown vocals mode '${vocals}'. Valid options: instrumental, vocals, custom`,
    );
  }
  return matched;
}

export function normalizeMusicGenre(genre?: string): string | undefined {
  if (genre === undefined || genre.trim() === "") return undefined;
  const key = genre.trim();
  const lower = key.toLowerCase();
  if (lower === "custom" || lower === "none" || lower === "prompt") {
    return "Custom, Based on your prompt";
  }
  const exact = MUSIC_GENRES.find((g) => g.toLowerCase() === lower);
  if (exact) return exact;
  const alias = MUSIC_GENRE_ALIASES[lower];
  if (alias) return alias;
  throw new ValidationError(`Unknown music genre '${genre}'. Valid options: custom, ${MUSIC_GENRES.join(", ")}`);
}

export function normalizeMusicTemplate(template?: string): string | undefined {
  if (template === undefined || template.trim() === "") return undefined;
  const key = template.trim();
  const matched = MUSIC_TEMPLATES.find((t) => t.toLowerCase() === key.toLowerCase());
  if (!matched) {
    throw new ValidationError(
      `Unknown music template '${template}'. Valid options: ${MUSIC_TEMPLATES.join(", ")}`,
    );
  }
  return matched;
}
