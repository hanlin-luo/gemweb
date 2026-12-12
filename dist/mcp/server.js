import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import * as z from "zod";
import { listProfiles, resolveProfileName, setActiveProfile, } from "../config/profiles.js";
import { ValidationError, formatErrorPayload } from "../errors.js";
import { checkProfileStatus } from "../services/auth.js";
import { chatWithGemini } from "../services/chat.js";
import { generateImage } from "../services/image.js";
import { fetchLimits } from "../services/limits.js";
import { generateMusic } from "../services/music.js";
function readPackageVersion() {
    try {
        const pkgPath = fileURLToPath(new URL("../../package.json", import.meta.url));
        const parsed = JSON.parse(readFileSync(pkgPath, "utf8"));
        return parsed.version ?? "0.1.0";
    }
    catch {
        return "0.1.0";
    }
}
function okText(payload) {
    return {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    };
}
function errText(err) {
    return {
        isError: true,
        content: [{ type: "text", text: JSON.stringify(formatErrorPayload(err), null, 2) }],
    };
}
export function createMcpServer() {
    const server = new McpServer({
        name: "gemweb",
        version: readPackageVersion(),
    });
    server.registerTool("gemweb_image", {
        description: "Generate full-resolution images using Gemini Web (Nano Banana 3 / Nano Banana 2 / Pro / Flash) and save them to disk.",
        inputSchema: z.object({
            prompt: z.string().min(1).describe("Image generation prompt."),
            out: z.string().optional().describe("Explicit output file path (.png, .jpg, .jpeg, or .webp)."),
            outDir: z
                .string()
                .optional()
                .describe("Directory for generated output when `out` is omitted (defaults to OS temp dir)."),
            model: z
                .string()
                .optional()
                .describe("Image model: nb3 (default), neon, pro, flash, nb2, fast, hydrogen, or auto."),
            thinking: z
                .enum(["low", "medium", "high"])
                .optional()
                .describe("Thinking level (defaults to high for nb3/neon/pro, low for flash/nb2)."),
            aspect: z
                .string()
                .optional()
                .describe("Aspect ratio: 1:1, 3:4, 4:3, 9:16, 16:9 (or square/portrait/landscape)."),
            format: z
                .enum(["png", "jpeg", "jpg", "webp"])
                .optional()
                .describe("Output image format (png, jpeg/jpg, webp)."),
            ref: z
                .array(z.string())
                .optional()
                .describe("Optional local reference image file paths."),
            overwrite: z.boolean().optional().describe("Allow overwriting existing output files."),
            profile: z.string().optional().describe("Gemweb profile name."),
            timeoutSec: z.number().positive().optional().describe("Generation timeout in seconds."),
        }),
    }, async (args) => {
        try {
            const result = await generateImage({
                prompt: args.prompt,
                out: args.out,
                outDir: args.out ? args.outDir : (args.outDir ?? tmpdir()),
                model: args.model,
                thinking: args.thinking,
                aspect: args.aspect,
                format: args.format,
                ref: args.ref,
                overwrite: args.overwrite,
                profile: args.profile,
                timeoutSec: args.timeoutSec,
            });
            return okText(result);
        }
        catch (err) {
            return errText(err);
        }
    });
    server.registerTool("gemweb_music", {
        description: "Generate music tracks using Gemini Web (Lyria 3.5) and download them as .mp3 or .mp4 (with optional 48kHz WAV transcode).",
        inputSchema: z.object({
            prompt: z.string().optional().describe("Music prompt (required unless `template` is set)."),
            out: z.string().min(1).describe("Output file path ending in .mp3 or .mp4."),
            wav: z.string().optional().describe("Optional 48kHz WAV output path (requires ffmpeg)."),
            length: z.enum(["short", "standard"]).optional().describe("Track length: short or standard."),
            vocals: z
                .enum(["instrumental", "vocals", "custom"])
                .optional()
                .describe("Vocals mode: instrumental (default), vocals, or custom."),
            genre: z.string().optional().describe("Optional music genre (e.g. Lo-fi, Ambient, Cinematic, Pop)."),
            template: z.string().optional().describe("Optional Lyria music template name."),
            model: z
                .string()
                .optional()
                .describe("Model: neon (default), pro, argon, flash, hydrogen, thinking, lite, or auto."),
            thinking: z
                .enum(["low", "medium", "high"])
                .optional()
                .describe("Thinking level (defaults to high)."),
            overwrite: z.boolean().optional().describe("Allow overwriting existing output files."),
            profile: z.string().optional().describe("Gemweb profile name."),
            timeoutSec: z.number().positive().optional().describe("Generation timeout in seconds."),
        }),
    }, async (args) => {
        try {
            const result = await generateMusic({
                prompt: args.prompt,
                out: args.out,
                wav: args.wav,
                length: args.length,
                vocals: args.vocals,
                genre: args.genre,
                template: args.template,
                model: args.model,
                thinking: args.thinking,
                overwrite: args.overwrite,
                profile: args.profile,
                timeoutSec: args.timeoutSec,
            });
            return okText(result);
        }
        catch (err) {
            return errText(err);
        }
    });
    server.registerTool("gemweb_chat", {
        description: "Send a chat turn (optionally with file attachments or existing conversation cid) to Gemini Web.",
        inputSchema: z.object({
            prompt: z.string().min(1).describe("User prompt to send to Gemini."),
            model: z
                .string()
                .optional()
                .describe("Chat model: neon (default), pro, argon, flash, fast, hydrogen, thinking, lite, or auto."),
            thinking: z.enum(["low", "medium", "high"]).optional().describe("Thinking level."),
            files: z.array(z.string()).optional().describe("Optional local file paths to attach."),
            cid: z.string().optional().describe("Optional Gemini conversation ID to continue."),
            profile: z.string().optional().describe("Gemweb profile name."),
            timeoutSec: z.number().positive().optional().describe("Response timeout in seconds."),
        }),
    }, async (args) => {
        try {
            const result = await chatWithGemini({
                prompt: args.prompt,
                model: args.model,
                thinking: args.thinking,
                files: args.files,
                cid: args.cid,
                profile: args.profile,
                timeoutSec: args.timeoutSec,
            });
            return okText(result);
        }
        catch (err) {
            return errText(err);
        }
    });
    server.registerTool("gemweb_limits", {
        description: "Inspect Gemini Web feature usage quotas and reset times for one or all profiles.",
        inputSchema: z.object({
            profile: z.string().optional().describe("Gemweb profile name."),
            all: z.boolean().optional().describe("Check limits across all configured profiles."),
        }),
    }, async (args) => {
        try {
            const result = await fetchLimits({
                profile: args.profile,
                all: args.all,
            });
            return okText(result);
        }
        catch (err) {
            return errText(err);
        }
    });
    server.registerTool("gemweb_profiles", {
        description: "List profiles, check profile authentication status, or switch the active profile.",
        inputSchema: z.object({
            action: z.enum(["list", "status", "use"]).describe("Profile operation: list, status, or use."),
            profile: z
                .string()
                .optional()
                .describe("Profile name (required for `use`, optional filter for `status`)."),
            offline: z
                .boolean()
                .optional()
                .describe("For `status`, inspect local metadata only without launching Chrome."),
        }),
    }, async (args) => {
        try {
            if (args.action === "list") {
                return okText({
                    ok: true,
                    activeProfile: resolveProfileName(),
                    profiles: listProfiles(),
                });
            }
            if (args.action === "status") {
                const status = await checkProfileStatus({
                    profile: args.profile,
                    all: !args.profile,
                    offline: args.offline,
                });
                return okText(status);
            }
            if (!args.profile?.trim()) {
                throw new ValidationError("`profile` is required when `action` is 'use'.");
            }
            const cfg = setActiveProfile(args.profile);
            return okText({
                ok: true,
                activeProfile: cfg.activeProfile,
            });
        }
        catch (err) {
            return errText(err);
        }
    });
    return server;
}
export async function startMcpServer() {
    const server = createMcpServer();
    const transport = new StdioServerTransport();
    await server.connect(transport);
}
