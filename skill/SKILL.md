---
name: gemweb
description: >-
  Generate native 2K images (Nano Banana 3 / NB3, Nano Banana 2 / NB2), edit images with references,
  create Lyria 3.5 music/BGM tracks, run Gemini Web chat, and inspect multi-account quotas via the
  gemweb MCP tools or CLI. Use when asked to generate/edit 2K images with Gemini Web or Nano Banana,
  compose BGM/intro music/songs with Lyria 3.5, check Gemini Web quotas, or switch Gemini accounts
  (生图、2K 图片、Nano Banana 3/NB3 改图、Lyria 3.5 生成配乐/BGM/片头曲、Gemini Web 对话、查 Gemini 配额与多账号切换).
---

# gemweb Agent Skill

Use `gemweb` to drive Gemini Web through the user's local Chrome/Chromium session for native 2K image generation/editing, Lyria 3.5 music generation, chat, and multi-account quota checks.

## Execution Priority

1. **Prefer MCP tools** whenever the `gemweb` MCP server is registered in your environment (if not yet registered, offer or run `gemweb setup add <claude|cursor|codex|antigravity|all>` to wire MCP + this skill automatically):
   - `gemweb_image` — 2K image generation & reference-based editing
   - `gemweb_music` — Lyria 3.5 music generation (`.mp3` / `.mp4`, optional 48kHz `.wav`)
   - `gemweb_chat` — Gemini Web chat with optional file attachments or `cid` continuation
   - `gemweb_limits` — Quota & reset-window lookup for one or all profiles
   - `gemweb_profiles` — `list`, `status` (supports `offline: true`), or `use`
2. **CLI fallback**: If MCP tools are unavailable, invoke `gemweb <command> ... --json` so stdout/stderr stay structured JSON.

## Defaults & Key Options

### Images (`gemweb_image` / `gemweb image <prompt>`)
- **Defaults**: `model: "nb3"` (Nano Banana 3), `thinking: "high"`, `format: "png"` (or inferred from `--out` extension), automatic `=s0` full-resolution 2K download, `timeoutSec: 240`.
- **Models**: `nb3` (default), `neon`, `pro`, `flash`, `nb2`, `fast`, `hydrogen`, `auto` (aliases like `nano-banana-3`, `nano-banana-2` accepted). `flash`/`nb2`/`fast`/`hydrogen`/`auto` default to `thinking: "low"`.
- **Aspects**: `1:1`, `3:4`, `4:3`, `9:16`, `16:9` (or `square`, `portrait`, `landscape`).
- **Formats**: `png`, `jpeg`/`jpg`, `webp`.
- **Editing / Image-to-Image**: Pass one or more local file paths via `ref` (`-r, --ref <path...>`).
- **Output**: Always pass an explicit `out` (`-o <path>`) when the user expects a specific file location; pass `overwrite: true` (`--overwrite`) only when replacing an existing file is intended. (If `out` is omitted, CLI writes to `.` or `--out-dir`; MCP defaults `outDir` to OS temp dir.)

### Music (`gemweb_music` / `gemweb music [prompt]`)
- **Defaults**: `model: "neon"`, `thinking: "high"`, `length: "standard"`, `vocals: "instrumental"`, isolated temporary download directory (never touches `~/Downloads`), `timeoutSec: 600` (`300` for `low`/`medium` thinking).
- **Required**: Always provide `out` (`-o`) ending in `.mp3` or `.mp4`, plus either `prompt` or `template` (`-T`).
- **Audio verification & WAV**: When `ffprobe`/`ffmpeg` are installed, `gemweb` automatically verifies duration (> 5s) and returns probe metadata + EBU R128 loudness (`integratedLufs`, `lraLu`, `truePeakDbfs`). Pass `wav` (`--wav <path>`) for a 48kHz stereo 16-bit PCM WAV master.
- **Options**:
  - `length` (`-L`): `short` | `standard`
  - `vocals` (`-V`): `instrumental` (default) | `vocals` | `custom`
  - `genre` (`-g`): `custom`, `Pop`, `Hip-hop & rap`, `Rock`, `K-pop`, `Latin`, `Electronic`, `R&B`, `Country`, `Afrobeats`, `Reggae`, `Jazz & blues`, `Classical`, `Folk`, `Lo-fi`, `Acoustic`, `Cinematic`, `Ambient`
  - `template` (`-T`): e.g. `Background music`, `Intro music`, `Soundscape`, `Montage`, `Brand jingle`, `Ringtone`, `Streaming`
  - `model` (`-m`): `neon` (default), `pro`, `argon`, `flash`, `hydrogen`, `thinking`, `lite`, `auto`

### Chat (`gemweb_chat` / `gemweb chat <prompt>`)
- **Defaults**: `model: "neon"`, `thinking` follows model default (`high` for `neon`/`pro`/`argon`/`thinking`, `low` for `flash`/`fast`/`hydrogen`/`lite`/`auto`), `timeoutSec: 180`.
- **Attachments & Multi-turn**: Pass local paths via `files` (`-f, --file <path...>`) and resume a conversation with `cid` (`-c, --cid <cid>`).

## Prompting Best Practices

- **Music (`gemweb_music` / `gemweb music`)**:
  - **Do NOT write negative phrases like "no vocals" or "without singing" in the prompt** — set `vocals: "instrumental"` (`-V instrumental`) instead so Lyria does not latch onto vocal keywords.
  - Describe positive instrumentation, groove/BPM, mood, texture, and use case (e.g., `"warm felt piano, soft brushed snare, upright bass, 86 BPM, calm focus background bed"`).
  - Always specify an explicit `--out` / `out` path ending in `.mp3` or `.mp4`.
- **Images (`gemweb_image` / `gemweb image`)**:
  - Specify subject, lighting, framing, material/texture, and explicit aspect ratio (`-a 16:9`, `3:4`, etc.) when layout matters.
  - For edits, pass the source image(s) via `ref` and state explicitly what must stay unchanged vs. what should change.

## Multi-Account Quotas & Profile Switching

Before large batches — or whenever a quota error occurs — inspect all configured profiles:

- MCP: `gemweb_limits({ all: true })`
- CLI: `gemweb limits --all --json`

Key feature IDs to check:
- `[19]` **Nano Banana Pro / 3** (`nb3` / `neon` / `pro` images)
- `[21]` **Nano Banana 2** (`nb2` / `flash` images)
- `[17]` **Music (Lyria 3.5)**

To route a request to a profile with remaining quota:
- Per-call override: pass `profile: "<name>"` in MCP args or `-p <name>` in CLI.
- Switch active default: `gemweb_profiles({ action: "use", profile: "<name>" })` or `gemweb profiles use <name>`.

## Error Recovery (Exit Codes & Error Codes)

| Exit Code | Error Code | Action |
| --- | --- | --- |
| `2` | `AUTH_REQUIRED` | Do **not** retry blindly. Ask the user to run `gemweb login` (or `gemweb login -p <profile>`) in their terminal to complete Google sign-in. |
| `3` | `QUOTA_EXCEEDED` | Call `gemweb_limits({ all: true })` / `gemweb limits --all --json` and switch to another signed-in profile with remaining quota (`profile` / `-p`), or fall back from `nb3` to `nb2` if appropriate and acceptable. |
| `4` | `MODEL_REFUSAL` | Retry once with a simpler, policy-safe rephrasing of the prompt, or try a different model/profile. |
| `5` | `VALIDATION_ERROR` | Fix invalid flags, missing input files, mismatched extensions, or existing output paths (`--overwrite` only when safe). |
| `6` | `BROWSER_ERROR` | Run `gemweb doctor --json` to check browser detection / daemon health; if a stale daemon or lock blocks progress, run `gemweb browser stop -p <profile>` (or `--all`) and retry once. |
| `7` | `TIMEOUT` | Retry with a larger `timeoutSec` / `--timeout`, or lower `thinking` to `"low"` if high-thinking latency is excessive. |

## SynthID & Usage Reminder

- **SynthID watermark**: Images and music produced by Gemini Web / Lyria 3.5 include embedded Google **SynthID** digital watermarks. Remind the user about SynthID watermarking and applicable Google terms / AI-disclosure expectations whenever preparing assets for publication or commercial distribution.
- **Responsible, low-frequency use only**: Keep usage personal, interactive, and on-demand. Never build 24/7 cron scraping, high-concurrency batch loops, or public API proxies around `gemweb`. If a Google account triggers a verification challenge, CAPTCHA, or repeated auth/quota failure, stop immediately and ask the user to inspect manually with `gemweb ... --headed --no-daemon`.
