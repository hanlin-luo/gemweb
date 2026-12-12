import type { Page } from "playwright-core";
import { type ThinkingLevel } from "../constants.js";
import type { AuthCheckResult, ChatPageParams, ChatPageResult, ImageGenPageParams, ImageGenPageResult, MusicGenPageParams, MusicGenPageResult, RawWizContext } from "./types.js";
export declare function isRefusalText(text: string, kind: "image" | "music"): boolean;
export declare function isQuotaText(text: string): boolean;
export declare function extractCidFromUrl(url: string): string | undefined;
export declare function openGeminiApp(page: Page, url?: string): Promise<void>;
export declare function checkPageAuth(page: Page): Promise<AuthCheckResult>;
export declare function ensureSignedIn(page: Page, opts?: {
    emailHint?: string;
}): Promise<AuthCheckResult>;
export declare function extractWizContext(page: Page): Promise<RawWizContext>;
export declare function selectModelAndThinking(page: Page, modelKey: string, thinking: ThinkingLevel): Promise<string | undefined>;
export declare function activateTool(page: Page, tool: "image" | "music"): Promise<void>;
export declare function selectCompanionOption(page: Page, control: "Aspect ratio" | "Length" | "Vocals" | "Genre", value: string): Promise<void>;
export declare function selectMusicTemplate(page: Page, templateName: string): Promise<void>;
export declare function attachLocalFiles(page: Page, filePaths: readonly string[]): Promise<void>;
export declare function insertPromptAndSend(page: Page, prompt: string, opts?: {
    allowEmpty?: boolean;
}): Promise<void>;
export declare function runImageGeneration(page: Page, params: ImageGenPageParams): Promise<ImageGenPageResult>;
export declare function runMusicGeneration(page: Page, params: MusicGenPageParams): Promise<MusicGenPageResult>;
export declare function runChatTurn(page: Page, params: ChatPageParams): Promise<ChatPageResult>;
