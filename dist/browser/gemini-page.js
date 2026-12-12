import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { GEMINI_APP_URL, MODELS, } from "../constants.js";
import { AuthError, BrowserError, QuotaError, RefusalError, TimeoutError, } from "../errors.js";
import { downloadBinaryInPage } from "./media.js";
const COMPOSER_SELECTOR = 'rich-textarea div[contenteditable="true"], div[contenteditable="true"][role="textbox"], div[contenteditable="true"]';
const SEND_BUTTON_SELECTORS = [
    'button[aria-label="Send message"]',
    'button[data-test-id="send-button"]',
    'button[aria-label*="Send"]',
    'button[aria-label*="发送"]',
    'button.send-button',
];
const UPLOAD_TOOLS_BUTTON_SELECTORS = [
    'button[aria-label*="Upload"]',
    'button[aria-label*="Tools"]',
    'button[aria-label*="Add files"]',
    'button[aria-label*="上传"]',
    'button[aria-label*="工具"]',
    'button[aria-label*="添加"]',
    'button[data-test-id="uploader-button"]',
    'button[data-test-id="tools-button"]',
];
const STOP_GENERATION_SELECTORS = [
    'button[aria-label*="Stop"]',
    'button[aria-label*="停止"]',
    'button[data-test-id="stop-button"]',
];
const MODEL_PICKER_SELECTORS = [
    'button[data-test-id="bard-mode-menu-button"]',
    'bard-mode-switcher button',
    'button[aria-label*="model" i]',
    'button[aria-label*="mode" i]',
    'button[aria-label*="模型"]',
];
const IMAGE_REFUSAL_PATTERNS = [
    /\bi\s*(?:can'?t|cannot|am unable to|wasn'?t able to|couldn'?t)\s+(?:generate|create|make|produce|render|draw|edit|show)\b/i,
    /\bi'?m\s+(?:not able|unable)\s+to\s+(?:generate|create|make|produce|render|draw|edit)\b/i,
    /\bi\s+seem\s+to\s+be\s+encountering\s+an\s+error\b/i,
    /\bsomething\s+went\s+wrong\b/i,
    /\bhaving\s+a\s+hard\s+time\s+fulfilling\b/i,
    /\bcan'?t\s+help\s+with\s+(?:that|this|generating|creating)\b/i,
    /\bdoesn'?t\s+comply\s+with\s+(?:our|my)\s+(?:guidelines|policies)\b/i,
    /\bviolates?\s+(?:our|my)\s+(?:guidelines|policies)\b/i,
    /\bimage\s+generation\s+(?:isn'?t|is not)\s+available\b/i,
    /无法生成|不能直接生成|无法直接生成|不能生成|暂时无法生成|暂时无法|遇到错误|出现错误|无法满足该请求|不符合.*政策/,
];
const MUSIC_REFUSAL_PATTERNS = [
    /\bi\s*(?:can'?t|cannot|am unable to|wasn'?t able to|couldn'?t)\s+(?:generate|create|compose|make|produce)\b/i,
    /\bi'?m\s+(?:not able|unable)\s+to\s+(?:generate|create|compose|make|produce)\b/i,
    /\bi\s+seem\s+to\s+be\s+encountering\s+an\s+error\b/i,
    /\bsomething\s+went\s+wrong\b/i,
    /\bhaving\s+a\s+hard\s+time\s+fulfilling\b/i,
    /\bmusic\s+generation\s+(?:isn'?t|is not)\s+available\b/i,
    /\bcan'?t\s+create\s+(?:music|audio|a track|a song)\b/i,
    /\bcopyright(?:ed)?\b.*\b(?:can'?t|cannot|unable)\b/i,
    /\bmusic\s+generation\s+(?:could\s+not|couldn'?t|did\s+not|didn'?t|failed\s+to)\s+complete\b/i,
    /\bgeneration\s+failed\b/i,
    /\btry\s+again,\s+or\s+adjust\s+the\s+prompt\b/i,
    /无法生成|不能直接生成|无法直接生成|不能生成|无法创作|暂时无法|遇到错误|出现错误|无法满足该请求|不符合.*政策|无法.{0,8}(?:生成|导出).{0,8}(?:音频|音乐)/,
];
const MUSIC_PROGRESS_TEXT_RE = /\b(?:generating|creating|composing|drafting|connecting|loading|rendering|processing|preparing)\b|正在(?:生成|创作|处理|加载|连接)/i;
const QUOTA_PATTERNS = [
    /\b(?:reached|hit|exceeded)\s+(?:your|the)\s+(?:\w+\s+){0,3}limit\b/i,
    /\b(?:daily|usage|generation|image|music)\s+limit\b/i,
    /\btry\s+again\s+later\b/i,
    /\bupgrade\s+(?:to|your)\b.*\b(?:limit|more|plan|pro|ultra)\b/i,
    /\bquota\s+(?:exceeded|reached|limit)\b/i,
    /\bout\s+of\s+(?:credits|generations|prompts)\b/i,
    /已达上限|达到上限|配额已用完|配额不足|额度已用完|超出限额|请稍后再试/,
];
const THINKING_LABEL_MAP = {
    low: ["Low", "低"],
    medium: ["Medium", "中"],
    high: ["High", "高"],
};
const CONTROL_LABELS = {
    "Aspect ratio": ["Aspect ratio", "纵横比", "宽高比", "比例"],
    Length: ["Length", "时长", "长度"],
    Vocals: ["Vocals", "人声"],
    Genre: ["Genre", "风格", "流派", "曲风"],
};
function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
function escapeRegex(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function isAccountsUrl(url) {
    try {
        const parsed = new URL(url);
        return parsed.hostname.toLowerCase().includes("accounts.google.com");
    }
    catch {
        return url.includes("accounts.google.com");
    }
}
export function isRefusalText(text, kind) {
    const normalized = text.trim();
    if (!normalized)
        return false;
    const patterns = kind === "image" ? IMAGE_REFUSAL_PATTERNS : MUSIC_REFUSAL_PATTERNS;
    return patterns.some((pattern) => pattern.test(normalized));
}
export function isQuotaText(text) {
    const normalized = text.trim();
    if (!normalized)
        return false;
    return QUOTA_PATTERNS.some((pattern) => pattern.test(normalized));
}
export function extractCidFromUrl(url) {
    const match = url.match(/\/app\/([A-Za-z0-9_-]+)/);
    const id = match?.[1];
    if (!id)
        return undefined;
    return id.startsWith("c_") ? id : `c_${id}`;
}
async function waitForAnyLocator(locators, timeoutMs = 3000) {
    const deadline = Date.now() + timeoutMs;
    while (true) {
        for (const locator of locators) {
            try {
                if (await locator.isVisible()) {
                    return locator;
                }
            }
            catch {
                // Try next locator
            }
        }
        if (Date.now() >= deadline) {
            return null;
        }
        await sleep(150);
    }
}
async function firstVisibleLocator(page, selectors, timeoutMs = 3000) {
    return waitForAnyLocator(selectors.map((selector) => page.locator(selector).first()), timeoutMs);
}
async function dismissOptionalModals(page) {
    const dismissButtons = [
        page.getByRole("button", { name: /^Try it$/i }),
        page.getByRole("button", { name: /^Got it$/i }),
        page.getByRole("button", { name: /^Continue$/i }),
        page.getByRole("button", { name: /^试用$|^知道了$|^继续$/ }),
    ];
    for (const btn of dismissButtons) {
        try {
            const first = btn.first();
            if (await first.isVisible({ timeout: 600 })) {
                await first.click({ timeout: 3000 });
                await sleep(300);
            }
        }
        catch {
            // Modal not present
        }
    }
}
export async function openGeminiApp(page, url = GEMINI_APP_URL) {
    try {
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
    }
    catch (err) {
        throw new BrowserError(`Failed to open Gemini page (${url}).`, undefined, err);
    }
    const signInControls = [
        page.getByRole("link", { name: /^(?:Sign in|登录)$/i }).first(),
        page.getByRole("button", { name: /^(?:Sign in|登录)$/i }).first(),
        page.locator('a[href*="accounts.google.com"]').first(),
    ];
    const deadline = Date.now() + 25_000;
    while (Date.now() < deadline) {
        const currentUrl = page.url();
        if (isAccountsUrl(currentUrl)) {
            return;
        }
        const composer = page.locator(COMPOSER_SELECTOR).first();
        try {
            if (await composer.isVisible({ timeout: 500 })) {
                return;
            }
        }
        catch {
            // Keep waiting
        }
        for (const signIn of signInControls) {
            try {
                if (await signIn.isVisible({ timeout: 200 })) {
                    return;
                }
            }
            catch {
                // Keep waiting
            }
        }
        await sleep(300);
    }
    if (isAccountsUrl(page.url())) {
        return;
    }
    throw new TimeoutError(`Timed out waiting for Gemini composer to load at ${page.url()}.`, "Verify network connectivity to gemini.google.com and sign-in state via `gemweb doctor`.");
}
export async function checkPageAuth(page) {
    const result = await page.evaluate(() => {
        const wiz = window.WIZ_global_data;
        const rawEmail = typeof wiz?.oPEP7c === "string" ? wiz.oPEP7c.trim() : "";
        const rawSnlm0e = typeof wiz?.SNlM0e === "string" ? wiz.SNlM0e.trim() : "";
        return {
            url: window.location.href,
            email: rawEmail,
            snlm0e: rawSnlm0e,
        };
    });
    const signedIn = Boolean(result.email && result.snlm0e);
    return {
        signedIn,
        email: result.email,
        url: result.url,
        ...(result.snlm0e ? { snlm0e: result.snlm0e } : {}),
    };
}
async function hasPasswordOrChallengePrompt(page) {
    const challengeSelectors = [
        'input[type="password"]',
        'input[name="Passwd"]',
        'input[type="tel"]',
        'input[name="totpPin"]',
        '[data-challengetype]',
        'form[action*="challenge"]',
    ];
    for (const selector of challengeSelectors) {
        try {
            if (await page.locator(selector).first().isVisible({ timeout: 300 })) {
                return true;
            }
        }
        catch {
            // Continue
        }
    }
    return false;
}
async function tryOneClickAccountChooser(page, emailHint) {
    if (await hasPasswordOrChallengePrompt(page)) {
        return false;
    }
    if (emailHint) {
        const exactHint = page.locator(`[data-identifier="${emailHint}"]`).first();
        try {
            if (await exactHint.isVisible({ timeout: 1000 })) {
                await exactHint.click({ timeout: 3000 });
                return true;
            }
        }
        catch {
            // Fall back to text match
        }
        const byText = page.getByText(emailHint, { exact: false }).first();
        try {
            if (await byText.isVisible({ timeout: 1000 })) {
                await byText.click({ timeout: 3000 });
                return true;
            }
        }
        catch {
            // Continue
        }
    }
    const firstAccount = page.locator('[data-identifier], [data-email]').first();
    try {
        if (await firstAccount.isVisible({ timeout: 1000 })) {
            await firstAccount.click({ timeout: 3000 });
            return true;
        }
    }
    catch {
        // Not on chooser
    }
    return false;
}
export async function ensureSignedIn(page, opts) {
    const initial = await checkPageAuth(page);
    if (initial.signedIn)
        return initial;
    let clickedThrough = false;
    if (isAccountsUrl(page.url())) {
        if (await hasPasswordOrChallengePrompt(page)) {
            throw new AuthError("Google sign-in requires password or 2FA verification.");
        }
        clickedThrough = await tryOneClickAccountChooser(page, opts?.emailHint);
    }
    else {
        const signInLocators = [
            page.getByRole("link", { name: /^(?:Sign in|登录)$/i }).first(),
            page.getByRole("button", { name: /^(?:Sign in|登录)$/i }).first(),
            page.locator('a[href*="accounts.google.com"]').first(),
        ];
        for (const locator of signInLocators) {
            try {
                if (await locator.isVisible({ timeout: 800 })) {
                    await locator.click({ timeout: 5000 });
                    clickedThrough = true;
                    await sleep(1000);
                    if (isAccountsUrl(page.url())) {
                        if (await hasPasswordOrChallengePrompt(page)) {
                            throw new AuthError("Google sign-in requires password or 2FA verification.");
                        }
                        await tryOneClickAccountChooser(page, opts?.emailHint);
                    }
                    break;
                }
            }
            catch (err) {
                if (err instanceof AuthError)
                    throw err;
            }
        }
    }
    if (!clickedThrough) {
        throw new AuthError(`Gemini session is not signed in (current URL: ${page.url()}).`);
    }
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
        if (isAccountsUrl(page.url())) {
            if (await hasPasswordOrChallengePrompt(page)) {
                throw new AuthError("Google sign-in requires password or 2FA verification.");
            }
        }
        else {
            const checked = await checkPageAuth(page);
            if (checked.signedIn) {
                return checked;
            }
        }
        await sleep(500);
    }
    throw new AuthError(`Unable to complete automatic sign-in within 20s (current URL: ${page.url()}).`);
}
export async function extractWizContext(page) {
    const raw = await page.evaluate(() => {
        const wiz = window.WIZ_global_data;
        return {
            snlm0e: typeof wiz?.SNlM0e === "string" ? wiz.SNlM0e.trim() : "",
            cfb2h: typeof wiz?.cfb2h === "string" ? wiz.cfb2h.trim() : "",
            fdrfje: typeof wiz?.FdrFJe === "string" ? wiz.FdrFJe.trim() : "",
            email: typeof wiz?.oPEP7c === "string" ? wiz.oPEP7c.trim() : "",
        };
    });
    if (!raw.email || !raw.snlm0e || !raw.cfb2h || !raw.fdrfje) {
        throw new AuthError("Missing Gemini WIZ authentication tokens (email/SNlM0e/cfb2h/FdrFJe); session may be signed out.");
    }
    return raw;
}
export async function selectModelAndThinking(page, modelKey, thinking) {
    const spec = MODELS[modelKey];
    if (!spec) {
        throw new BrowserError(`Unknown model key '${modelKey}' for UI selection.`);
    }
    const picker = await firstVisibleLocator(page, MODEL_PICKER_SELECTORS, 10_000);
    if (!picker) {
        if (spec.key === "auto")
            return "Auto";
        throw new BrowserError(`Could not find Gemini model selector button for model '${modelKey}'.`);
    }
    await picker.click({ timeout: 5000 });
    await sleep(300);
    const optionCandidates = [];
    if (spec.hash) {
        optionCandidates.push(page.locator(`[data-test-id="bard-mode-option-${spec.hash}"]`).first());
    }
    if (spec.key === "auto") {
        optionCandidates.push(page.locator('[data-test-id="bard-mode-option-8c46e95b1a07cecc"]').first());
    }
    optionCandidates.push(page.locator(`[data-test-id="bard-mode-option-${spec.key}"]`).first());
    for (const label of spec.uiLabels) {
        const exactRe = new RegExp(`^${escapeRegex(label)}$`, "i");
        const partialRe = new RegExp(`\\b${escapeRegex(label)}\\b`, "i");
        optionCandidates.push(page
            .locator('.cdk-overlay-container [role="menuitemradio"], .cdk-overlay-container [role="menuitem"], [role="menuitemradio"], [role="menuitem"], [role="option"]')
            .filter({ hasText: exactRe })
            .first());
        optionCandidates.push(page
            .locator('.cdk-overlay-container [role="menuitemradio"], .cdk-overlay-container [role="menuitem"], [role="menuitemradio"], [role="menuitem"], [role="option"]')
            .filter({ hasText: partialRe })
            .first());
    }
    let selectedLabel;
    const candidate = await waitForAnyLocator(optionCandidates, 4000);
    if (candidate) {
        const disabled = (await candidate.getAttribute("aria-disabled")) === "true" ||
            (await candidate.isDisabled().catch(() => false));
        if (disabled) {
            await page.keyboard.press("Escape").catch(() => { });
            throw new QuotaError(`Model option '${modelKey}' is currently disabled in Gemini UI.`);
        }
        selectedLabel =
            (await candidate.innerText().catch(() => "")).trim().split("\n")[0]?.trim() || spec.uiLabels[0];
        const alreadyChecked = (await candidate.getAttribute("aria-checked")) === "true";
        if (!alreadyChecked) {
            await candidate.click({ timeout: 5000 });
            await sleep(350);
        }
    }
    if (!selectedLabel) {
        await page.keyboard.press("Escape").catch(() => { });
        if (spec.key === "auto")
            return "Auto";
        throw new BrowserError(`Could not locate model option '${modelKey}' (${spec.uiLabels.join(" / ")}) in Gemini model menu.`);
    }
    if (spec.supportsThinking) {
        const labels = THINKING_LABEL_MAP[thinking];
        const thinkingLocators = [
            page.locator('.cdk-overlay-container [value="thinking_level"], [value="thinking_level"]').first(),
            page
                .locator('.cdk-overlay-container [role="menuitem"], [role="menuitem"]')
                .filter({ hasText: /Thinking\s*level|思考程度|思考深度/i })
                .first(),
        ];
        try {
            let thinkingTrigger = await waitForAnyLocator(thinkingLocators, 1200);
            if (!thinkingTrigger) {
                // Selecting a different base model closes the menu on some Gemini builds.
                await picker.click({ timeout: 3000 });
                await sleep(300);
                thinkingTrigger = await waitForAnyLocator(thinkingLocators, 2500);
            }
            if (thinkingTrigger) {
                await thinkingTrigger.click({ timeout: 3000 });
                await sleep(250);
                const thinkingOptionLocators = labels.map((label) => page
                    .locator('.cdk-overlay-container [role="menuitemradio"], .cdk-overlay-container [role="menuitem"], [role="menuitemradio"], [role="menuitem"], [role="option"]')
                    .filter({
                    hasText: new RegExp(`^\\s*${escapeRegex(label)}(?:\\s|$|\\n)`, "i"),
                })
                    .first());
                const opt = await waitForAnyLocator(thinkingOptionLocators, 2500);
                if (opt) {
                    const optChecked = (await opt.getAttribute("aria-checked")) === "true";
                    if (!optChecked) {
                        await opt.click({ timeout: 3000 });
                        await sleep(250);
                    }
                }
            }
        }
        catch {
            // Best-effort overlay close below
        }
        finally {
            await page.keyboard.press("Escape").catch(() => { });
            await sleep(150);
        }
    }
    else {
        await page.keyboard.press("Escape").catch(() => { });
        await sleep(150);
    }
    return selectedLabel;
}
async function openUploadToolsMenu(page) {
    const button = await firstVisibleLocator(page, UPLOAD_TOOLS_BUTTON_SELECTORS, 3000);
    if (!button) {
        throw new BrowserError("Could not locate Gemini Upload & tools button.");
    }
    await button.click({ timeout: 5000 });
    await sleep(350);
}
export async function activateTool(page, tool) {
    const deselectPatterns = tool === "image"
        ? [/Deselect.*(?:image|Images)/i, /取消选择.*图片/, /Remove.*(?:image|Images)/i]
        : [/Deselect.*(?:music|Music)/i, /取消选择.*音乐/, /Remove.*(?:music|Music)/i];
    for (const pattern of deselectPatterns) {
        const chip = page.getByRole("button", { name: pattern }).first();
        if (await chip.isVisible({ timeout: 500 }).catch(() => false)) {
            return;
        }
    }
    await openUploadToolsMenu(page);
    const labels = tool === "image"
        ? ["Create image", "Create images", "Images", "生成图片", "创建图片", "图片"]
        : ["Create music", "Music", "生成音乐", "创作音乐", "音乐"];
    const itemCandidates = labels.map((label) => page
        .locator('.cdk-overlay-container gem-menu-item, .cdk-overlay-container [role="menuitemcheckbox"], .cdk-overlay-container [role="menuitem"], gem-menu-item, [role="menuitemcheckbox"], [role="menuitem"], [role="option"], button.toolbox-drawer-item-list-button')
        .filter({ hasText: new RegExp(`^${escapeRegex(label)}$|${escapeRegex(label)}`, "i") })
        .first());
    const item = await waitForAnyLocator(itemCandidates, 4000);
    if (!item) {
        await page.keyboard.press("Escape").catch(() => { });
        throw new BrowserError(`Could not find '${tool}' tool option in Gemini Upload & tools menu.`);
    }
    const ariaDisabled = await item.getAttribute("aria-disabled");
    const isDisabled = ariaDisabled === "true" || (await item.isDisabled().catch(() => false));
    if (isDisabled) {
        await page.keyboard.press("Escape").catch(() => { });
        throw new QuotaError(`Gemini '${tool}' tool is disabled (quota reached or unavailable on this account).`);
    }
    await item.click({ timeout: 5000 });
    await waitForAnyLocator([
        ...deselectPatterns.map((p) => page.getByRole("button", { name: p }).first()),
        page.locator("button.toolbox-drawer-item-deselect-button").first(),
    ], 5000);
    await dismissOptionalModals(page);
}
async function findCompanionControlButton(page, control, timeoutMs = 4000) {
    const controlNames = CONTROL_LABELS[control];
    const candidates = [];
    for (const name of controlNames) {
        const escaped = escapeRegex(name);
        candidates.push(page.locator(`button[aria-label^="${name},"]`).first(), page.locator(`button[aria-label="${name}"]`).first(), page.getByRole("button", { name: new RegExp(`^${escaped}(?:\\s*,|\\s*$)`, "i") }).first(), page.locator("button").filter({ hasText: new RegExp(`^${escaped}$`, "i") }).first());
    }
    return waitForAnyLocator(candidates, timeoutMs);
}
export async function selectCompanionOption(page, control, value) {
    const controlButton = await findCompanionControlButton(page, control, 4000);
    if (!controlButton) {
        throw new BrowserError(`Could not find '${control}' control button in Gemini tool panel.`);
    }
    const currentAria = (await controlButton.getAttribute("aria-label")) ?? "";
    const currentText = (await controlButton.innerText().catch(() => "")).trim();
    const valueLower = value.trim().toLowerCase();
    if (currentAria.toLowerCase().includes(`, ${valueLower}`) ||
        currentText.toLowerCase() === valueLower) {
        return;
    }
    await controlButton.click({ timeout: 5000 });
    await sleep(300);
    const valueParts = value.split(",").map((part) => part.trim()).filter(Boolean);
    const primaryValue = valueParts[0] ?? value;
    const optionMatchers = [
        new RegExp(`^${escapeRegex(value)}$`, "i"),
        new RegExp(`^${escapeRegex(primaryValue)}(?:\\b|\\s|,|$)`, "i"),
        new RegExp(escapeRegex(primaryValue), "i"),
    ];
    const optionLocators = optionMatchers.map((matcher) => page
        .locator('.cdk-overlay-container input-companion-item, .cdk-overlay-container gem-menu-item, .cdk-overlay-container [role="menuitemradio"], .cdk-overlay-container [role="menuitem"], input-companion-item, gem-menu-item, [role="menuitemradio"], [role="menuitem"], [role="option"]')
        .filter({ hasText: matcher })
        .first());
    const option = await waitForAnyLocator(optionLocators, 3000);
    if (option) {
        await option.click({ timeout: 5000 });
        await sleep(300);
        return;
    }
    await page.keyboard.press("Escape").catch(() => { });
    throw new BrowserError(`Could not select value '${value}' for '${control}'.`);
}
export async function selectMusicTemplate(page, templateName) {
    const exactRe = new RegExp(`^${escapeRegex(templateName)}$`, "i");
    const partialRe = new RegExp(escapeRegex(templateName), "i");
    const candidates = [
        page.locator(`button.template-card-button[aria-label="${templateName}"]`).first(),
        page.locator("button.template-card-button").filter({ hasText: exactRe }).first(),
        page.getByRole("button", { name: exactRe }).first(),
        page.locator('[role="button"], button, mat-card').filter({ hasText: exactRe }).first(),
        page.locator('[role="button"], button, mat-card').filter({ hasText: partialRe }).first(),
    ];
    const candidate = await waitForAnyLocator(candidates, 5000);
    if (candidate) {
        await candidate.click({ timeout: 5000 });
        await sleep(400);
        return;
    }
    throw new BrowserError(`Could not locate music template '${templateName}' on the Create music view.`);
}
export async function attachLocalFiles(page, filePaths) {
    if (filePaths.length === 0)
        return;
    const resolvedPaths = filePaths.map((filePath) => {
        const abs = resolve(filePath);
        if (!existsSync(abs)) {
            throw new BrowserError(`Attachment file does not exist: ${abs}`);
        }
        return abs;
    });
    let uploaded = false;
    await openUploadToolsMenu(page);
    const uploadTriggerLabels = ["Upload files", "Upload file", "Upload from computer", "上传文件", "从计算机上传"];
    const uploadCandidates = [
        page.locator('.cdk-overlay-container button[data-test-id="local-images-files-uploader-button"]').first(),
        page.locator('button[data-test-id="local-images-files-uploader-button"]').first(),
        ...uploadTriggerLabels.map((label) => page
            .locator('.cdk-overlay-container gem-menu-item, .cdk-overlay-container [role="menuitem"], gem-menu-item, [role="menuitem"], [role="option"]')
            .filter({ hasText: new RegExp(escapeRegex(label), "i") })
            .first()),
    ];
    const trigger = await waitForAnyLocator(uploadCandidates, 3500);
    if (trigger) {
        try {
            const [chooser] = await Promise.all([
                page.waitForEvent("filechooser", { timeout: 6000 }),
                trigger.click({ timeout: 5000 }),
            ]);
            await chooser.setFiles(resolvedPaths);
            uploaded = true;
        }
        catch {
            // Fallback to direct file input below
        }
    }
    if (!uploaded) {
        const fileInput = page.locator('input[type="file"]').first();
        if ((await fileInput.count()) > 0) {
            await fileInput.setInputFiles(resolvedPaths);
            uploaded = true;
            await page.keyboard.press("Escape").catch(() => { });
        }
    }
    if (!uploaded) {
        await page.keyboard.press("Escape").catch(() => { });
        throw new BrowserError("Could not upload local files into Gemini composer.");
    }
    const waitDeadline = Date.now() + 20_000;
    while (Date.now() < waitDeadline) {
        const state = await page.evaluate(() => {
            const progress = document.querySelectorAll('mat-progress-spinner, [role="progressbar"], .uploading, .upload-progress');
            const hasActiveUpload = Array.from(progress).some((el) => {
                const rect = el.getBoundingClientRect();
                return rect.width > 0 && rect.height > 0;
            });
            const previews = document.querySelectorAll('uploader-file-preview, [data-test-id*="file-preview"], [aria-label*="Remove file"], [aria-label*="移除文件"], img[src^="blob:"], img[src^="data:"]').length;
            return { hasActiveUpload, previews };
        });
        if (!state.hasActiveUpload && state.previews > 0) {
            await sleep(300);
            return;
        }
        await sleep(300);
    }
}
export async function insertPromptAndSend(page, prompt, opts) {
    const trimmed = prompt.trim();
    if (!trimmed && !opts?.allowEmpty) {
        throw new BrowserError("Prompt must not be empty.");
    }
    const composer = page.locator(COMPOSER_SELECTOR).first();
    await composer.waitFor({ state: "visible", timeout: 15_000 });
    if (trimmed) {
        await composer.click({ timeout: 5000 });
        const selectAllCombo = process.platform === "darwin" ? "Meta+A" : "Control+A";
        await page.keyboard.press(selectAllCombo);
        await page.keyboard.press("Backspace");
        const lines = prompt.replace(/\r\n/g, "\n").split("\n");
        for (let idx = 0; idx < lines.length; idx += 1) {
            const line = lines[idx] ?? "";
            if (line.length > 0) {
                await page.keyboard.insertText(line);
            }
            if (idx < lines.length - 1) {
                await page.keyboard.press("Shift+Enter");
            }
        }
        const composerText = (await composer.innerText().catch(() => "")).trim();
        if (!composerText) {
            throw new BrowserError("Failed to insert prompt text into Gemini composer.");
        }
    }
    const sendButton = await firstVisibleLocator(page, SEND_BUTTON_SELECTORS, 5000);
    if (!sendButton) {
        throw new BrowserError("Could not locate Gemini Send button after entering prompt.");
    }
    const waitReadyDeadline = Date.now() + 10_000;
    while (Date.now() < waitReadyDeadline) {
        const disabled = (await sendButton.getAttribute("aria-disabled")) === "true" ||
            (await sendButton.isDisabled().catch(() => false));
        if (!disabled)
            break;
        await sleep(200);
    }
    await sendButton.click({ timeout: 5000 });
}
async function isGenerationActive(page) {
    return page.evaluate((stopSelectors) => {
        for (const selector of stopSelectors) {
            const buttons = Array.from(document.querySelectorAll(selector));
            const hasVisibleStop = buttons.some((btn) => {
                const rect = btn.getBoundingClientRect();
                return rect.width > 0 && rect.height > 0;
            });
            if (hasVisibleStop) {
                return true;
            }
        }
        const responses = Array.from(document.querySelectorAll("model-response"));
        const latest = responses[responses.length - 1];
        if (!latest)
            return false;
        const indicators = latest.querySelectorAll('mat-progress-bar, mat-progress-spinner, [role="progressbar"], .loading-indicator, .response-streaming, .image-gen-shimmer-placeholder, image-gen-wait-time-starter, [aria-busy="true"]');
        const hasVisibleIndicator = Array.from(indicators).some((el) => {
            const rect = el.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0;
        });
        if (hasVisibleIndicator) {
            return true;
        }
        const genImgs = Array.from(latest.querySelectorAll("generated-image img, single-image img"));
        return genImgs.some((el) => {
            const img = el;
            const src = img.currentSrc || img.src || img.getAttribute("src") || "";
            return !src || !img.complete || img.naturalWidth === 0;
        });
    }, STOP_GENERATION_SELECTORS);
}
async function readLatestModelResponseCount(page) {
    return page.locator("model-response").count();
}
async function inspectLatestImageResponse(page, minIndex) {
    return page.evaluate((startIdx) => {
        const responses = Array.from(document.querySelectorAll("model-response"));
        if (responses.length <= startIdx) {
            return { hasNewResponse: false, hasPendingImageContainer: false, text: "", imageUrls: [] };
        }
        const latest = responses[responses.length - 1];
        if (!latest) {
            return { hasNewResponse: false, hasPendingImageContainer: false, text: "", imageUrls: [] };
        }
        const text = (latest.textContent ?? "").trim();
        const hasPendingImageContainer = Boolean(latest.querySelector("generated-image, single-image, .image-gen-shimmer-placeholder, image-gen-wait-time-starter"));
        const containerImgs = Array.from(latest.querySelectorAll("generated-image img, single-image img"));
        const imgs = containerImgs.length > 0 ? containerImgs : Array.from(latest.querySelectorAll("img"));
        const urls = [];
        for (const el of imgs) {
            const img = el;
            const src = img.currentSrc || img.src || "";
            if (!src)
                continue;
            const isGeminiBlob = src.startsWith("blob:https://gemini.google.com/");
            let allowed = isGeminiBlob;
            if (!allowed) {
                try {
                    const host = new URL(src).hostname.toLowerCase();
                    allowed =
                        host === "googleusercontent.com" ||
                            host.endsWith(".googleusercontent.com") ||
                            host === "ggpht.com" ||
                            host.endsWith(".ggpht.com");
                }
                catch {
                    allowed = false;
                }
            }
            if (!allowed)
                continue;
            if (!isGeminiBlob &&
                (src.includes("=s32") ||
                    src.includes("=s48") ||
                    src.includes("=s64") ||
                    src.includes("=s128-b16") ||
                    src.includes("/a/"))) {
                continue;
            }
            if (img.complete && img.naturalWidth >= 128 && img.naturalHeight >= 128) {
                urls.push(src);
            }
        }
        return { hasNewResponse: true, hasPendingImageContainer, text, imageUrls: urls };
    }, minIndex);
}
function dedupeUrls(urls) {
    const seen = new Set();
    const result = [];
    for (const url of urls) {
        const trimmed = url.trim();
        if (!trimmed || seen.has(trimmed))
            continue;
        seen.add(trimmed);
        result.push(trimmed);
    }
    return result;
}
export async function runImageGeneration(page, params) {
    await openGeminiApp(page, GEMINI_APP_URL);
    await ensureSignedIn(page);
    const modelLabel = await selectModelAndThinking(page, params.modelKey, params.thinking);
    await activateTool(page, "image");
    let effectivePrompt = params.prompt;
    if (params.aspect) {
        const aspectBtn = await findCompanionControlButton(page, "Aspect ratio", 1200);
        if (aspectBtn) {
            await selectCompanionOption(page, "Aspect ratio", params.aspect);
        }
        else if (!params.prompt.includes(params.aspect)) {
            effectivePrompt = `${params.prompt.trim()}\nAspect ratio: ${params.aspect}.`;
        }
    }
    if (params.refFiles && params.refFiles.length > 0) {
        await attachLocalFiles(page, params.refFiles);
    }
    const initialResponseCount = await readLatestModelResponseCount(page);
    const passiveImageUrls = [];
    const onResponse = (response) => {
        try {
            const url = response.url();
            let host = "";
            try {
                host = new URL(url).hostname.toLowerCase();
            }
            catch {
                return;
            }
            if (host !== "googleusercontent.com" && !host.endsWith(".googleusercontent.com"))
                return;
            const status = response.status();
            if (status < 200 || status >= 300)
                return;
            const contentType = (response.headers()["content-type"] ?? "").toLowerCase();
            if (!contentType.startsWith("image/"))
                return;
            if (url.includes("/a/") || url.includes("=s32") || url.includes("=s48") || url.includes("=s64")) {
                return;
            }
            passiveImageUrls.push(url);
        }
        catch {
            // Ignore listener errors
        }
    };
    page.on("response", onResponse);
    try {
        await insertPromptAndSend(page, effectivePrompt);
        const deadline = Date.now() + params.timeoutMs;
        let settledWithoutActiveCount = 0;
        let lastText = "";
        while (Date.now() < deadline) {
            const snapshot = await inspectLatestImageResponse(page, initialResponseCount);
            const active = await isGenerationActive(page);
            lastText = snapshot.text;
            if (snapshot.hasNewResponse) {
                const urls = dedupeUrls(snapshot.imageUrls);
                if (snapshot.hasPendingImageContainer && urls.length === 0) {
                    await page.locator("model-response").last().scrollIntoViewIfNeeded().catch(() => { });
                }
                if (!active && urls.length > 0) {
                    settledWithoutActiveCount += 1;
                    if (settledWithoutActiveCount >= 2) {
                        return {
                            urls,
                            text: snapshot.text,
                            cid: extractCidFromUrl(page.url()),
                            ...(modelLabel ? { modelLabel } : {}),
                        };
                    }
                }
                else if (!active && urls.length === 0 && !snapshot.hasPendingImageContainer) {
                    settledWithoutActiveCount += 1;
                    const substantiveText = snapshot.text.replace(/^Gemini said\s*/i, "").trim();
                    const hasExplicitOutcomeText = isQuotaText(snapshot.text) || isRefusalText(snapshot.text, "image") || substantiveText.length > 20;
                    const threshold = hasExplicitOutcomeText ? 5 : 20;
                    if (settledWithoutActiveCount >= threshold) {
                        const fallbackUrls = dedupeUrls(passiveImageUrls);
                        if (fallbackUrls.length > 0 && !isRefusalText(snapshot.text, "image") && !isQuotaText(snapshot.text)) {
                            return {
                                urls: fallbackUrls,
                                text: snapshot.text,
                                cid: extractCidFromUrl(page.url()),
                                ...(modelLabel ? { modelLabel } : {}),
                            };
                        }
                        if (isQuotaText(snapshot.text)) {
                            throw new QuotaError(`Gemini image generation quota reached: ${snapshot.text.slice(0, 240)}`);
                        }
                        throw new RefusalError("Gemini finished without generating any images.", snapshot.text || undefined);
                    }
                }
                else {
                    settledWithoutActiveCount = 0;
                }
            }
            await sleep(750);
        }
        if (isQuotaText(lastText)) {
            throw new QuotaError(`Gemini image generation quota reached: ${lastText.slice(0, 240)}`);
        }
        if (isRefusalText(lastText, "image")) {
            throw new RefusalError("Gemini refused the image generation request.", lastText);
        }
        throw new TimeoutError(`Timed out after ${Math.round(params.timeoutMs / 1000)}s waiting for Gemini image generation.`);
    }
    finally {
        page.off("response", onResponse);
    }
}
async function acquireCdpDownloadDir(page, downloadDir) {
    mkdirSync(downloadDir, { recursive: true });
    const resolvedDir = resolve(downloadDir);
    const browser = page.context().browser();
    const activeSessions = [];
    let completedFilePath;
    const trackProgress = (session) => {
        session.on("Browser.downloadProgress", (event) => {
            if (event.state === "completed" && typeof event.filePath === "string" && event.filePath.length > 0) {
                const resolvedFile = resolve(event.filePath);
                if (resolvedFile.startsWith(resolvedDir + sep)) {
                    completedFilePath = resolvedFile;
                }
            }
        });
    };
    if (browser) {
        try {
            const browserCdp = await browser.newBrowserCDPSession();
            trackProgress(browserCdp);
            await browserCdp.send("Browser.setDownloadBehavior", {
                behavior: "allow",
                downloadPath: downloadDir,
                eventsEnabled: true,
            });
            activeSessions.push(browserCdp);
        }
        catch {
            // Fall back to page-level CDP session below
        }
    }
    if (activeSessions.length === 0) {
        try {
            const pageCdp = await page.context().newCDPSession(page);
            trackProgress(pageCdp);
            try {
                await pageCdp.send("Browser.setDownloadBehavior", {
                    behavior: "allow",
                    downloadPath: downloadDir,
                    eventsEnabled: true,
                });
                activeSessions.push(pageCdp);
            }
            catch {
                try {
                    await pageCdp.send("Page.setDownloadBehavior", {
                        behavior: "allow",
                        downloadPath: downloadDir,
                    });
                    activeSessions.push(pageCdp);
                }
                catch {
                    await pageCdp.detach().catch(() => { });
                }
            }
        }
        catch {
            // Handled below if no session succeeded
        }
    }
    if (activeSessions.length === 0) {
        throw new BrowserError(`Failed to configure Chrome CDP download path '${downloadDir}'.`);
    }
    return {
        getCompletedPath: () => completedFilePath,
        cleanup: async () => {
            for (const session of activeSessions) {
                await session.detach().catch(() => { });
            }
        },
    };
}
async function waitForDownloadedFile(downloadDir, beforeFiles, timeoutMs = 30_000, getCompletedPath) {
    const minBytes = 10 * 1024;
    const deadline = Date.now() + timeoutMs;
    const lastSizes = new Map();
    while (Date.now() < deadline) {
        const cdpPath = getCompletedPath?.();
        if (cdpPath) {
            try {
                const st = statSync(cdpPath);
                if (st.isFile() && st.size > minBytes) {
                    return cdpPath;
                }
            }
            catch {
                // File might still be flushing
            }
        }
        let entries = [];
        try {
            entries = readdirSync(downloadDir);
        }
        catch {
            entries = [];
        }
        for (const name of entries) {
            if (beforeFiles.has(name))
                continue;
            if (name.endsWith(".crdownload") ||
                name.endsWith(".tmp") ||
                name.endsWith(".part") ||
                name.startsWith(".")) {
                continue;
            }
            const fullPath = join(downloadDir, name);
            try {
                const st = statSync(fullPath);
                if (!st.isFile() || st.size <= minBytes)
                    continue;
                const prev = lastSizes.get(fullPath);
                if (prev !== undefined && prev === st.size) {
                    return fullPath;
                }
                lastSizes.set(fullPath, st.size);
            }
            catch {
                // File may still be moving into place
            }
        }
        await sleep(500);
    }
    throw new TimeoutError(`Timed out waiting for downloaded track file in '${downloadDir}'.`);
}
async function inspectLatestMusicResponse(page, minIndex) {
    return page.evaluate((startIdx) => {
        const responses = Array.from(document.querySelectorAll("model-response"));
        if (responses.length <= startIdx) {
            return {
                hasNewResponse: false,
                text: "",
                hasVideoElement: false,
                videoReady: false,
                durationSec: 0,
                videoSrc: "",
                trackTitle: "",
            };
        }
        const latest = responses[responses.length - 1];
        if (!latest) {
            return {
                hasNewResponse: false,
                text: "",
                hasVideoElement: false,
                videoReady: false,
                durationSec: 0,
                videoSrc: "",
                trackTitle: "",
            };
        }
        const text = (latest.textContent ?? "").trim();
        const videos = Array.from(latest.querySelectorAll("video"));
        let readyVideo = null;
        for (const video of videos) {
            if (video.readyState >= 1 && Number.isFinite(video.duration) && video.duration > 5) {
                readyVideo = video;
                break;
            }
        }
        let videoSrc = "";
        if (readyVideo) {
            videoSrc =
                readyVideo.currentSrc ||
                    readyVideo.src ||
                    readyVideo.querySelector("source")?.getAttribute("src") ||
                    "";
        }
        const titleEl = latest.querySelector('[data-test-id*="track-title"], [class*="track-title"], [class*="song-title"], h1, h2, h3');
        const trackTitle = (titleEl?.textContent ?? "").trim();
        return {
            hasNewResponse: true,
            text,
            hasVideoElement: videos.length > 0,
            videoReady: readyVideo !== null,
            durationSec: readyVideo ? readyVideo.duration : 0,
            videoSrc,
            trackTitle,
        };
    }, minIndex);
}
async function clickTrackDownloadMenu(page, format) {
    const latestResponse = page.locator("model-response").last();
    const downloadBtn = await waitForAnyLocator([
        latestResponse.getByRole("button", { name: /Download\s*track|下载曲目|下载音乐|下载/i }).first(),
        latestResponse.locator('button[aria-label*="Download" i], button[aria-label*="下载"]').first(),
    ], 8000);
    if (!downloadBtn) {
        throw new BrowserError("Could not find 'Download track' button in Gemini music response.");
    }
    const enableDeadline = Date.now() + 8000;
    while (Date.now() < enableDeadline) {
        const disabled = (await downloadBtn.getAttribute("aria-disabled")) === "true" ||
            (await downloadBtn.isDisabled().catch(() => false));
        if (!disabled)
            break;
        await sleep(200);
    }
    await downloadBtn.click({ timeout: 5000 });
    await sleep(300);
    const itemMatcher = format === "mp3"
        ? /Audio\s*only|仅音频|MP3/i
        : /Video|视频|MP4/i;
    const menuItem = await waitForAnyLocator([
        page
            .locator('.cdk-overlay-container gem-menu-item, .cdk-overlay-container [role="menuitem"], .cdk-overlay-container [role="option"], .cdk-overlay-container button')
            .filter({ hasText: itemMatcher })
            .first(),
    ], 4000);
    if (!menuItem) {
        await page.keyboard.press("Escape").catch(() => { });
        throw new BrowserError(`Could not find '${format === "mp3" ? "Audio only" : "Video"}' download option in track menu.`);
    }
    await menuItem.click({ timeout: 5000 });
}
export async function runMusicGeneration(page, params) {
    await openGeminiApp(page, GEMINI_APP_URL);
    await ensureSignedIn(page);
    await selectModelAndThinking(page, params.modelKey, params.thinking);
    await activateTool(page, "music");
    if (params.template) {
        await selectMusicTemplate(page, params.template);
    }
    await selectCompanionOption(page, "Length", params.length);
    await selectCompanionOption(page, "Vocals", params.vocals);
    if (params.genre) {
        await selectCompanionOption(page, "Genre", params.genre);
    }
    const initialResponseCount = await readLatestModelResponseCount(page);
    await insertPromptAndSend(page, params.prompt, { allowEmpty: Boolean(params.template) });
    const deadline = Date.now() + params.timeoutMs;
    let settledWithoutVideoCount = 0;
    let readySnapshot = null;
    let lastText = "";
    while (Date.now() < deadline) {
        const snapshot = await inspectLatestMusicResponse(page, initialResponseCount);
        const active = await isGenerationActive(page);
        lastText = snapshot.text;
        if (snapshot.hasNewResponse) {
            if (snapshot.videoReady) {
                readySnapshot = {
                    text: snapshot.text,
                    durationSec: snapshot.durationSec,
                    videoSrc: snapshot.videoSrc,
                    trackTitle: snapshot.trackTitle,
                };
                break;
            }
            if (!active && !snapshot.hasVideoElement) {
                settledWithoutVideoCount += 1;
                if (settledWithoutVideoCount >= 4) {
                    if (isQuotaText(snapshot.text)) {
                        throw new QuotaError(`Gemini music generation quota reached: ${snapshot.text.slice(0, 240)}`);
                    }
                    if (isRefusalText(snapshot.text, "music")) {
                        throw new RefusalError("Gemini refused the music generation request.", snapshot.text);
                    }
                }
                if (settledWithoutVideoCount >= 12) {
                    const substantiveText = snapshot.text.replace(/^Gemini said\s*/i, "").trim();
                    if (substantiveText.length > 25 && !MUSIC_PROGRESS_TEXT_RE.test(substantiveText)) {
                        throw new RefusalError("Gemini did not produce a music track.", snapshot.text);
                    }
                }
            }
            else {
                settledWithoutVideoCount = 0;
            }
        }
        await sleep(1000);
    }
    if (!readySnapshot) {
        if (isQuotaText(lastText)) {
            throw new QuotaError(`Gemini music generation quota reached: ${lastText.slice(0, 240)}`);
        }
        if (isRefusalText(lastText, "music")) {
            throw new RefusalError("Gemini refused the music generation request.", lastText);
        }
        throw new TimeoutError(`Timed out after ${Math.round(params.timeoutMs / 1000)}s waiting for generated music track.`);
    }
    const downloadGuard = await acquireCdpDownloadDir(page, params.downloadDir);
    const beforeFiles = new Set(readdirSync(params.downloadDir));
    let downloadedPath;
    try {
        await clickTrackDownloadMenu(page, params.format);
        downloadedPath = await waitForDownloadedFile(params.downloadDir, beforeFiles, 45_000, downloadGuard.getCompletedPath);
    }
    catch (downloadErr) {
        if (params.format === "mp4" && readySnapshot.videoSrc) {
            const buf = await downloadBinaryInPage(page, readySnapshot.videoSrc);
            const fallbackPath = join(params.downloadDir, `gemini-track-${Date.now()}.mp4`);
            writeFileSync(fallbackPath, buf);
            downloadedPath = fallbackPath;
        }
        else {
            throw downloadErr;
        }
    }
    finally {
        await downloadGuard.cleanup();
    }
    return {
        downloadedPath,
        ...(readySnapshot.trackTitle ? { trackTitle: readySnapshot.trackTitle } : {}),
        durationSec: readySnapshot.durationSec,
        text: readySnapshot.text,
        cid: extractCidFromUrl(page.url()),
    };
}
async function readLatestChatText(page, minIndex) {
    return page.evaluate((startIdx) => {
        const responses = Array.from(document.querySelectorAll("model-response"));
        if (responses.length <= startIdx) {
            return { hasNewResponse: false, text: "" };
        }
        const latest = responses[responses.length - 1];
        if (!latest) {
            return { hasNewResponse: false, text: "" };
        }
        const markdown = latest.querySelector(".markdown, message-content");
        const rawText = (markdown instanceof HTMLElement ? markdown.innerText : latest.textContent) ?? "";
        return {
            hasNewResponse: true,
            text: rawText.trim(),
        };
    }, minIndex);
}
export async function runChatTurn(page, params) {
    const targetUrl = params.cid
        ? `https://gemini.google.com/app/${encodeURIComponent(params.cid.replace(/^c_/, ""))}?hl=en`
        : GEMINI_APP_URL;
    await openGeminiApp(page, targetUrl);
    await ensureSignedIn(page);
    await selectModelAndThinking(page, params.modelKey, params.thinking);
    if (params.files && params.files.length > 0) {
        await attachLocalFiles(page, params.files);
    }
    const initialResponseCount = await readLatestModelResponseCount(page);
    await insertPromptAndSend(page, params.prompt);
    const deadline = Date.now() + params.timeoutMs;
    let lastText = "";
    let stableSince = null;
    while (Date.now() < deadline) {
        const snapshot = await readLatestChatText(page, initialResponseCount);
        const active = await isGenerationActive(page);
        if (snapshot.hasNewResponse && !active && snapshot.text.length > 0) {
            if (snapshot.text === lastText) {
                if (stableSince === null) {
                    stableSince = Date.now();
                }
                else if (Date.now() - stableSince >= 1500) {
                    const currentUrl = page.url();
                    return {
                        text: snapshot.text,
                        cid: extractCidFromUrl(currentUrl) ?? params.cid,
                        url: currentUrl,
                    };
                }
            }
            else {
                lastText = snapshot.text;
                stableSince = Date.now();
            }
        }
        else {
            lastText = snapshot.text;
            stableSince = null;
        }
        await sleep(400);
    }
    throw new TimeoutError(`Timed out after ${Math.round(params.timeoutMs / 1000)}s waiting for Gemini chat response.`);
}
