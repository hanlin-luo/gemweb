export {};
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
