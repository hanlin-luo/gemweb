import type { Browser, BrowserContext, Page } from "playwright-core";
import type { ImageAspect, ImageFormat, ThinkingLevel } from "../constants.js";
export interface BrowserCandidate {
    name: string;
    executablePath: string;
    version?: string;
}
export interface RuntimeState {
    profile: string;
    pid: number;
    port: number;
    headed: boolean;
    executablePath: string;
    startedAt: number;
    lastActivityAt: number;
}
export interface SessionOptions {
    profile: string;
    headed?: boolean;
    noDaemon?: boolean;
    browserPath?: string;
    idleTimeoutSec?: number;
    verbose?: boolean;
}
export interface BrowserSessionHandle {
    browser: Browser;
    context: BrowserContext;
    port: number;
    pid: number;
    profile: string;
    headed: boolean;
    newPage(): Promise<Page>;
    touchActivity(): void;
    release(): Promise<void>;
}
export interface AuthCheckResult {
    signedIn: boolean;
    email: string;
    url: string;
    snlm0e?: string;
}
export interface RawWizContext {
    snlm0e: string;
    cfb2h: string;
    fdrfje: string;
    email: string;
}
export interface ImageGenPageParams {
    prompt: string;
    modelKey: string;
    thinking: ThinkingLevel;
    aspect?: ImageAspect;
    refFiles?: string[];
    timeoutMs: number;
}
export interface ImageGenPageResult {
    urls: string[];
    text: string;
    cid?: string;
    modelLabel?: string;
}
export interface MusicGenPageParams {
    prompt: string;
    modelKey: string;
    thinking: ThinkingLevel;
    length: "Short" | "Standard";
    vocals: string;
    genre?: string;
    template?: string;
    format: "mp3" | "mp4";
    downloadDir: string;
    timeoutMs: number;
}
export interface MusicGenPageResult {
    downloadedPath: string;
    trackTitle?: string;
    durationSec: number;
    text: string;
    cid?: string;
}
export interface ChatPageParams {
    prompt: string;
    modelKey: string;
    thinking: ThinkingLevel;
    files?: string[];
    cid?: string;
    timeoutMs: number;
}
export interface ChatPageResult {
    text: string;
    cid?: string;
    url: string;
}
export interface DownloadedImage {
    buffer: Buffer;
    width: number;
    height: number;
    format: ImageFormat;
    sourceUrl: string;
}
export interface AudioProbeResult {
    durationSec: number;
    codec: string | null;
    sampleRate: number | null;
    channels: number | null;
    bitRate: number | null;
    sizeBytes: number;
}
export interface LoudnessResult {
    integratedLufs: number | null;
    lraLu: number | null;
    truePeakDbfs: number | null;
}
/**
 * Expected exports across Wave 2 modules:
 *
 * src/browser/detector.ts:
 * - detectBrowsers(preferredPath?: string): BrowserCandidate[]
 * - resolveBrowserExecutable(preferredPath?: string): BrowserCandidate
 * - getBrowserVersion(execPath: string): string | undefined
 *
 * src/browser/daemon.ts:
 * - acquireBrowserSession(opts: SessionOptions): Promise<BrowserSessionHandle>
 * - getBrowserDaemonStatus(profile: string): Promise<{ running: boolean; responsive: boolean; state: RuntimeState | null }>
 * - stopBrowserDaemon(profile: string): Promise<boolean>
 * - runIdleWatchdog(opts: { profile: string; pid: number; port: number; idleSec: number }): Promise<void>
 *
 * src/browser/gemini-page.ts:
 * - openGeminiApp(page: Page, url?: string): Promise<void>
 * - checkPageAuth(page: Page): Promise<AuthCheckResult>
 * - ensureSignedIn(page: Page, opts?: { emailHint?: string }): Promise<AuthCheckResult>
 * - extractWizContext(page: Page): Promise<RawWizContext>
 * - isRefusalText(text: string, kind: "image" | "music"): boolean
 * - runImageGeneration(page: Page, params: ImageGenPageParams): Promise<ImageGenPageResult>
 * - runMusicGeneration(page: Page, params: MusicGenPageParams): Promise<MusicGenPageResult>
 * - runChatTurn(page: Page, params: ChatPageParams): Promise<ChatPageResult>
 *
 * src/browser/media.ts:
 * - validateMediaUrl(url: string): string
 * - toFullResImageUrl(url: string): string
 * - looksLikeHtml(buf: Buffer): boolean
 * - detectRasterFormat(buf: Buffer): "png" | "jpeg" | "webp" | "gif" | null
 * - downloadImageInPage(page: Page, url: string, targetFormat: ImageFormat): Promise<DownloadedImage>
 * - downloadBinaryInPage(page: Page, url: string): Promise<Buffer>
 * - hasBinary(name: string): Promise<boolean>
 * - parseFfprobeJson(stdout: string, fallbackSizeBytes?: number): AudioProbeResult
 * - parseEbur128Output(stderr: string): LoudnessResult
 * - probeAudio(filePath: string): Promise<AudioProbeResult>
 * - measureLoudness(filePath: string): Promise<LoudnessResult>
 * - transcodeWav48k(srcPath: string, destPath: string): Promise<void>
 */
