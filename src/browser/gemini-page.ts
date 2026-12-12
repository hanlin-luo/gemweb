import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Locator, Page, Response } from "playwright-core";
import {
  GEMINI_APP_URL,
  MODELS,
  type ThinkingLevel,
} from "../constants.js";
import {
  AuthError,
  BrowserError,
  QuotaError,
  RefusalError,
  TimeoutError,
} from "../errors.js";
import { downloadBinaryInPage } from "./media.js";
import type {
  AuthCheckResult,
  ChatPageParams,
  ChatPageResult,
  ImageGenPageParams,
  ImageGenPageResult,
  MusicGenPageParams,
  MusicGenPageResult,
  RawWizContext,
} from "./types.js";

const COMPOSER_SELECTOR =
  'rich-textarea div[contenteditable="true"], div[contenteditable="true"][role="textbox"], div[contenteditable="true"]';

const SEND_BUTTON_SELECTORS = [
  'button[aria-label="Send message"]',
  'button[data-test-id="send-button"]',
  'button[aria-label*="Send"]',
  'button[aria-label*="发送"]',
  'button.send-button',
] as const;

const UPLOAD_TOOLS_BUTTON_SELECTORS = [
  'button[aria-label*="Upload"]',
  'button[aria-label*="Tools"]',
  'button[aria-label*="Add files"]',
  'button[aria-label*="上传"]',
  'button[aria-label*="工具"]',
  'button[aria-label*="添加"]',
  'button[data-test-id="uploader-button"]',
  'button[data-test-id="tools-button"]',
] as const;

const STOP_GENERATION_SELECTORS = [
  'button[aria-label*="Stop"]',
  'button[aria-label*="停止"]',
  'button[data-test-id="stop-button"]',
] as const;

const MODEL_PICKER_SELECTORS = [
  'button[data-test-id="bard-mode-menu-button"]',
  'bard-mode-switcher button',
  'button[aria-label*="model" i]',
  'button[aria-label*="mode" i]',
  'button[aria-label*="模型"]',
] as const;

const IMAGE_REFUSAL_PATTERNS: readonly RegExp[] = [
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

const MUSIC_REFUSAL_PATTERNS: readonly RegExp[] = [
  /\bi\s*(?:can'?t|cannot|am unable to|wasn'?t able to|couldn'?t)\s+(?:generate|create|compose|make|produce)\b/i,
  /\bi'?m\s+(?:not able|unable)\s+to\s+(?:generate|create|compose|make|produce)\b/i,
  /\bi\s+seem\s+to\s+be\s+encountering\s+an\s+error\b/i,
  /\bsomething\s+went\s+wrong\b/i,
  /\bhaving\s+a\s+hard\s+time\s+fulfilling\b/i,
  /\bmusic\s+generation\s+(?:isn'?t|is not)\s+available\b/i,
  /\bcan'?t\s+create\s+(?:music|audio|a track|a song)\b/i,
  /\bcopyright(?:ed)?\b.*\b(?:can'?t|cannot|unable)\b/i,
  /无法生成|不能直接生成|无法直接生成|不能生成|无法创作|暂时无法|遇到错误|出现错误|无法满足该请求|不符合.*政策|无法.{0,8}(?:生成|导出).{0,8}(?:音频|音乐)/,
];

const QUOTA_PATTERNS: readonly RegExp[] = [
  /\b(?:reached|hit|exceeded)\s+(?:your|the)\s+(?:\w+\s+){0,3}limit\b/i,
  /\b(?:daily|usage|generation|image|music)\s+limit\b/i,
  /\btry\s+again\s+later\b/i,
  /\bupgrade\s+(?:to|your)\b.*\b(?:limit|more|plan|pro|ultra)\b/i,
  /\bquota\s+(?:exceeded|reached|limit)\b/i,
  /\bout\s+of\s+(?:credits|generations|prompts)\b/i,
  /已达上限|达到上限|配额已用完|配额不足|额度已用完|超出限额|请稍后再试/,
];

const THINKING_LABEL_MAP: Record<ThinkingLevel, readonly string[]> = {
  low: ["Low", "低"],
  medium: ["Medium", "中"],
  high: ["High", "高"],
};

const CONTROL_LABELS: Record<
  "Aspect ratio" | "Length" | "Vocals" | "Genre",
  readonly string[]
> = {
  "Aspect ratio": ["Aspect ratio", "纵横比", "宽高比", "比例"],
  Length: ["Length", "时长", "长度"],
  Vocals: ["Vocals", "人声"],
  Genre: ["Genre", "风格", "流派", "曲风"],
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isAccountsUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.hostname.toLowerCase().includes("accounts.google.com");
  } catch {
    return url.includes("accounts.google.com");
  }
}

export function isRefusalText(text: string, kind: "image" | "music"): boolean {
  const normalized = text.trim();
  if (!normalized) return false;
  const patterns = kind === "image" ? IMAGE_REFUSAL_PATTERNS : MUSIC_REFUSAL_PATTERNS;
  return patterns.some((pattern) => pattern.test(normalized));
}

export function isQuotaText(text: string): boolean {
  const normalized = text.trim();
  if (!normalized) return false;
  return QUOTA_PATTERNS.some((pattern) => pattern.test(normalized));
}

export function extractCidFromUrl(url: string): string | undefined {
  const match = url.match(/\/app\/([A-Za-z0-9_-]+)/);
  const id = match?.[1];
  if (!id) return undefined;
  return id.startsWith("c_") ? id : `c_${id}`;
}

async function firstVisibleLocator(page: Page, selectors: readonly string[], timeoutMs = 1000): Promise<Locator | null> {
  for (const selector of selectors) {
    const locator = page.locator(selector).first();
    try {
      if (await locator.isVisible({ timeout: timeoutMs })) {
        return locator;
      }
    } catch {
      // Try next selector
    }
  }
  return null;
}

async function dismissOptionalModals(page: Page): Promise<void> {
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
    } catch {
      // Modal not present
    }
  }
}

export async function openGeminiApp(page: Page, url = GEMINI_APP_URL): Promise<void> {
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
  } catch (err) {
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
    } catch {
      // Keep waiting
    }
    for (const signIn of signInControls) {
      try {
        if (await signIn.isVisible({ timeout: 200 })) {
          return;
        }
      } catch {
        // Keep waiting
      }
    }
    await sleep(300);
  }

  if (isAccountsUrl(page.url())) {
    return;
  }
  throw new TimeoutError(
    `Timed out waiting for Gemini composer to load at ${page.url()}.`,
    "Verify network connectivity to gemini.google.com and sign-in state via `gemweb doctor`.",
  );
}

export async function checkPageAuth(page: Page): Promise<AuthCheckResult> {
  const result = await page.evaluate(() => {
    const wiz = (window as unknown as { WIZ_global_data?: Record<string, unknown> }).WIZ_global_data;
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

async function hasPasswordOrChallengePrompt(page: Page): Promise<boolean> {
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
    } catch {
      // Continue
    }
  }
  return false;
}

async function tryOneClickAccountChooser(page: Page, emailHint?: string): Promise<boolean> {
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
    } catch {
      // Fall back to text match
    }
    const byText = page.getByText(emailHint, { exact: false }).first();
    try {
      if (await byText.isVisible({ timeout: 1000 })) {
        await byText.click({ timeout: 3000 });
        return true;
      }
    } catch {
      // Continue
    }
  }

  const firstAccount = page.locator('[data-identifier], [data-email]').first();
  try {
    if (await firstAccount.isVisible({ timeout: 1000 })) {
      await firstAccount.click({ timeout: 3000 });
      return true;
    }
  } catch {
    // Not on chooser
  }

  return false;
}

export async function ensureSignedIn(
  page: Page,
  opts?: { emailHint?: string },
): Promise<AuthCheckResult> {
  const initial = await checkPageAuth(page);
  if (initial.signedIn) return initial;

  let clickedThrough = false;

  if (isAccountsUrl(page.url())) {
    if (await hasPasswordOrChallengePrompt(page)) {
      throw new AuthError("Google sign-in requires password or 2FA verification.");
    }
    clickedThrough = await tryOneClickAccountChooser(page, opts?.emailHint);
  } else {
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
      } catch (err) {
        if (err instanceof AuthError) throw err;
      }
    }
  }

  if (!clickedThrough) {
    throw new AuthError(
      `Gemini session is not signed in (current URL: ${page.url()}).`,
    );
  }

  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (isAccountsUrl(page.url())) {
      if (await hasPasswordOrChallengePrompt(page)) {
        throw new AuthError("Google sign-in requires password or 2FA verification.");
      }
    } else {
      const checked = await checkPageAuth(page);
      if (checked.signedIn) {
        return checked;
      }
    }
    await sleep(500);
  }

  throw new AuthError(
    `Unable to complete automatic sign-in within 20s (current URL: ${page.url()}).`,
  );
}

export async function extractWizContext(page: Page): Promise<RawWizContext> {
  const raw = await page.evaluate(() => {
    const wiz = (window as unknown as { WIZ_global_data?: Record<string, unknown> }).WIZ_global_data;
    return {
      snlm0e: typeof wiz?.SNlM0e === "string" ? wiz.SNlM0e.trim() : "",
      cfb2h: typeof wiz?.cfb2h === "string" ? wiz.cfb2h.trim() : "",
      fdrfje: typeof wiz?.FdrFJe === "string" ? wiz.FdrFJe.trim() : "",
      email: typeof wiz?.oPEP7c === "string" ? wiz.oPEP7c.trim() : "",
    };
  });

  if (!raw.email || !raw.snlm0e || !raw.cfb2h || !raw.fdrfje) {
    throw new AuthError(
      "Missing Gemini WIZ authentication tokens (email/SNlM0e/cfb2h/FdrFJe); session may be signed out.",
    );
  }
  return raw;
}

export async function selectModelAndThinking(
  page: Page,
  modelKey: string,
  thinking: ThinkingLevel,
): Promise<string | undefined> {
  const spec = MODELS[modelKey];
  if (!spec) {
    throw new BrowserError(`Unknown model key '${modelKey}' for UI selection.`);
  }

  const picker = await firstVisibleLocator(page, MODEL_PICKER_SELECTORS, 3000);
  if (!picker) {
    if (spec.key === "auto") return "Auto";
    throw new BrowserError(`Could not find Gemini model selector button for model '${modelKey}'.`);
  }

  await picker.click({ timeout: 5000 });
  await sleep(400);

  const optionCandidates: Locator[] = [];
  if (spec.hash) {
    optionCandidates.push(page.locator(`[data-test-id="bard-mode-option-${spec.hash}"]`).first());
  }
  optionCandidates.push(page.locator(`[data-test-id="bard-mode-option-${spec.key}"]`).first());

  for (const label of spec.uiLabels) {
    const exactRe = new RegExp(`^${escapeRegex(label)}$`, "i");
    const partialRe = new RegExp(`\\b${escapeRegex(label)}\\b`, "i");
    optionCandidates.push(
      page.locator('[role="menuitem"], [role="menuitemradio"], [role="option"], button').filter({ hasText: exactRe }).first(),
    );
    optionCandidates.push(
      page.locator('[role="menuitem"], [role="menuitemradio"], [role="option"], button').filter({ hasText: partialRe }).first(),
    );
  }

  let selectedLabel: string | undefined;
  for (const candidate of optionCandidates) {
    try {
      if (await candidate.isVisible({ timeout: 700 })) {
        const disabled =
          (await candidate.getAttribute("aria-disabled")) === "true" ||
          (await candidate.isDisabled().catch(() => false));
        if (disabled) {
          throw new QuotaError(`Model option '${modelKey}' is currently disabled in Gemini UI.`);
        }
        selectedLabel = (await candidate.innerText().catch(() => "")).trim().split("\n")[0]?.trim() || spec.uiLabels[0];
        await candidate.click({ timeout: 5000 });
        await sleep(350);
        break;
      }
    } catch (err) {
      if (err instanceof QuotaError) throw err;
    }
  }

  if (!selectedLabel) {
    await page.keyboard.press("Escape").catch(() => {});
    if (spec.key === "auto") return "Auto";
    throw new BrowserError(
      `Could not locate model option '${modelKey}' (${spec.uiLabels.join(" / ")}) in Gemini model menu.`,
    );
  }

  if (spec.supportsThinking) {
    const labels = THINKING_LABEL_MAP[thinking];
    const thinkingTrigger = page
      .locator('button, [role="menuitem"], [role="button"]')
      .filter({ hasText: /Thinking\s*level|思考程度|思考深度/i })
      .first();

    try {
      let triggerVisible = await thinkingTrigger.isVisible({ timeout: 700 });
      if (!triggerVisible) {
        // Some Gemini layouts place Thinking level inside the reopened mode menu.
        await picker.click({ timeout: 3000 });
        await sleep(300);
        triggerVisible = await thinkingTrigger.isVisible({ timeout: 1000 });
      }

      if (triggerVisible) {
        await thinkingTrigger.click({ timeout: 3000 });
        await sleep(300);
        let thinkingClicked = false;
        for (const label of labels) {
          const opt = page
            .locator('[role="menuitem"], [role="menuitemradio"], [role="option"], button')
            .filter({ hasText: new RegExp(`^${escapeRegex(label)}$|\\b${escapeRegex(label)}\\b`, "i") })
            .first();
          if (await opt.isVisible({ timeout: 800 }).catch(() => false)) {
            await opt.click({ timeout: 3000 });
            await sleep(250);
            thinkingClicked = true;
            break;
          }
        }
        if (!thinkingClicked) {
          await page.keyboard.press("Escape").catch(() => {});
        }
      } else {
        await page.keyboard.press("Escape").catch(() => {});
      }
    } catch {
      await page.keyboard.press("Escape").catch(() => {});
    }
  }

  return selectedLabel;
}

async function openUploadToolsMenu(page: Page): Promise<void> {
  const button = await firstVisibleLocator(page, UPLOAD_TOOLS_BUTTON_SELECTORS, 3000);
  if (!button) {
    throw new BrowserError("Could not locate Gemini Upload & tools button.");
  }
  await button.click({ timeout: 5000 });
  await sleep(350);
}

export async function activateTool(page: Page, tool: "image" | "music"): Promise<void> {
  const deselectPatterns =
    tool === "image"
      ? [/Deselect.*(?:image|Images)/i, /取消选择.*图片/, /Remove.*(?:image|Images)/i]
      : [/Deselect.*(?:music|Music)/i, /取消选择.*音乐/, /Remove.*(?:music|Music)/i];

  for (const pattern of deselectPatterns) {
    const chip = page.getByRole("button", { name: pattern }).first();
    if (await chip.isVisible({ timeout: 500 }).catch(() => false)) {
      return;
    }
  }

  await openUploadToolsMenu(page);

  const labels =
    tool === "image"
      ? ["Create image", "Create images", "Images", "生成图片", "创建图片", "图片"]
      : ["Create music", "Music", "生成音乐", "创作音乐", "音乐"];

  let clicked = false;
  for (const label of labels) {
    const item = page
      .locator('[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], button')
      .filter({ hasText: new RegExp(`^${escapeRegex(label)}$|${escapeRegex(label)}`, "i") })
      .first();
    if (!(await item.isVisible({ timeout: 700 }).catch(() => false))) {
      continue;
    }
    const ariaDisabled = await item.getAttribute("aria-disabled");
    const isDisabled = ariaDisabled === "true" || (await item.isDisabled().catch(() => false));
    if (isDisabled) {
      await page.keyboard.press("Escape").catch(() => {});
      throw new QuotaError(
        `Gemini '${tool}' tool is disabled (quota reached or unavailable on this account).`,
      );
    }
    await item.click({ timeout: 5000 });
    clicked = true;
    await sleep(500);
    break;
  }

  if (!clicked) {
    await page.keyboard.press("Escape").catch(() => {});
    throw new BrowserError(`Could not find '${tool}' tool option in Gemini Upload & tools menu.`);
  }

  await dismissOptionalModals(page);
}

export async function selectCompanionOption(
  page: Page,
  control: "Aspect ratio" | "Length" | "Vocals" | "Genre",
  value: string,
): Promise<void> {
  const controlNames = CONTROL_LABELS[control];
  let controlButton: Locator | null = null;

  for (const name of controlNames) {
    const escaped = escapeRegex(name);
    const candidates = [
      page.locator(`button[aria-label^="${name},"]`).first(),
      page.locator(`button[aria-label="${name}"]`).first(),
      page.getByRole("button", { name: new RegExp(`^${escaped}(?:\\s*,|\\s*$)`, "i") }).first(),
      page.locator("button").filter({ hasText: new RegExp(`^${escaped}$`, "i") }).first(),
    ];
    for (const candidate of candidates) {
      if (await candidate.isVisible({ timeout: 600 }).catch(() => false)) {
        controlButton = candidate;
        break;
      }
    }
    if (controlButton) break;
  }

  if (!controlButton) {
    throw new BrowserError(`Could not find '${control}' control button in Gemini tool panel.`);
  }

  const currentAria = (await controlButton.getAttribute("aria-label")) ?? "";
  const currentText = (await controlButton.innerText().catch(() => "")).trim();
  const valueLower = value.trim().toLowerCase();
  if (
    currentAria.toLowerCase().includes(`, ${valueLower}`) ||
    currentText.toLowerCase() === valueLower
  ) {
    return;
  }

  await controlButton.click({ timeout: 5000 });
  await sleep(350);

  const valueParts = value.split(",").map((part) => part.trim()).filter(Boolean);
  const primaryValue = valueParts[0] ?? value;
  const optionMatchers = [
    new RegExp(`^${escapeRegex(value)}$`, "i"),
    new RegExp(`^${escapeRegex(primaryValue)}(?:\\b|\\s|,|$)`, "i"),
    new RegExp(escapeRegex(primaryValue), "i"),
  ];

  for (const matcher of optionMatchers) {
    const option = page
      .locator('[role="menuitem"], [role="menuitemradio"], [role="option"], button')
      .filter({ hasText: matcher })
      .first();
    if (await option.isVisible({ timeout: 800 }).catch(() => false)) {
      await option.click({ timeout: 5000 });
      await sleep(300);
      return;
    }
  }

  await page.keyboard.press("Escape").catch(() => {});
  throw new BrowserError(`Could not select value '${value}' for '${control}'.`);
}

export async function selectMusicTemplate(page: Page, templateName: string): Promise<void> {
  const exactRe = new RegExp(`^${escapeRegex(templateName)}$`, "i");
  const partialRe = new RegExp(escapeRegex(templateName), "i");
  const candidates = [
    page.getByRole("button", { name: exactRe }).first(),
    page.locator('[role="button"], button, mat-card').filter({ hasText: exactRe }).first(),
    page.locator('[role="button"], button, mat-card').filter({ hasText: partialRe }).first(),
  ];

  for (const candidate of candidates) {
    if (await candidate.isVisible({ timeout: 1200 }).catch(() => false)) {
      await candidate.click({ timeout: 5000 });
      await sleep(400);
      return;
    }
  }

  throw new BrowserError(`Could not locate music template '${templateName}' on the Create music view.`);
}

export async function attachLocalFiles(page: Page, filePaths: readonly string[]): Promise<void> {
  if (filePaths.length === 0) return;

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
  for (const label of uploadTriggerLabels) {
    const trigger = page
      .locator('[role="menuitem"], [role="option"], button')
      .filter({ hasText: new RegExp(escapeRegex(label), "i") })
      .first();
    if (!(await trigger.isVisible({ timeout: 800 }).catch(() => false))) {
      continue;
    }
    try {
      const [chooser] = await Promise.all([
        page.waitForEvent("filechooser", { timeout: 6000 }),
        trigger.click({ timeout: 5000 }),
      ]);
      await chooser.setFiles(resolvedPaths);
      uploaded = true;
      break;
    } catch {
      // Fallback to direct file input below
    }
  }

  if (!uploaded) {
    const fileInput = page.locator('input[type="file"]').first();
    if ((await fileInput.count()) > 0) {
      await fileInput.setInputFiles(resolvedPaths);
      uploaded = true;
    }
  }

  if (!uploaded) {
    await page.keyboard.press("Escape").catch(() => {});
    throw new BrowserError("Could not upload local files into Gemini composer.");
  }

  const waitDeadline = Date.now() + 20_000;
  while (Date.now() < waitDeadline) {
    const state = await page.evaluate(() => {
      const progress = document.querySelectorAll(
        'mat-progress-spinner, [role="progressbar"], .uploading, .upload-progress',
      );
      const hasActiveUpload = Array.from(progress).some((el) => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      });
      const previews = document.querySelectorAll(
        'uploader-file-preview, [data-test-id*="file-preview"], [aria-label*="Remove file"], [aria-label*="移除文件"], img[src^="blob:"], img[src^="data:"]',
      ).length;
      return { hasActiveUpload, previews };
    });
    if (!state.hasActiveUpload && state.previews > 0) {
      await sleep(300);
      return;
    }
    await sleep(300);
  }
}

export async function insertPromptAndSend(
  page: Page,
  prompt: string,
  opts?: { allowEmpty?: boolean },
): Promise<void> {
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
    const disabled =
      (await sendButton.getAttribute("aria-disabled")) === "true" ||
      (await sendButton.isDisabled().catch(() => false));
    if (!disabled) break;
    await sleep(200);
  }

  await sendButton.click({ timeout: 5000 });
}

async function isGenerationActive(page: Page): Promise<boolean> {
  for (const selector of STOP_GENERATION_SELECTORS) {
    if (await page.locator(selector).first().isVisible({ timeout: 150 }).catch(() => false)) {
      return true;
    }
  }
  return page.evaluate(() => {
    const responses = Array.from(document.querySelectorAll("model-response"));
    const latest = responses[responses.length - 1];
    if (!latest) return false;
    const indicators = latest.querySelectorAll(
      'mat-progress-bar, mat-progress-spinner, [role="progressbar"], .loading-indicator, .response-streaming',
    );
    return Array.from(indicators).some((el) => {
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });
  });
}

async function readLatestModelResponseCount(page: Page): Promise<number> {
  return page.locator("model-response").count();
}

async function inspectLatestImageResponse(page: Page, minIndex: number): Promise<{
  hasNewResponse: boolean;
  text: string;
  imageUrls: string[];
}> {
  return page.evaluate((startIdx: number) => {
    const responses = Array.from(document.querySelectorAll("model-response"));
    if (responses.length <= startIdx) {
      return { hasNewResponse: false, text: "", imageUrls: [] };
    }
    const latest = responses[responses.length - 1];
    if (!latest) {
      return { hasNewResponse: false, text: "", imageUrls: [] };
    }
    const text = (latest.textContent ?? "").trim();
    const imgs = Array.from(latest.querySelectorAll("img"));
    const urls: string[] = [];
    for (const img of imgs) {
      const src = img.currentSrc || img.src || "";
      if (!src) continue;
      let host = "";
      try {
        host = new URL(src).hostname.toLowerCase();
      } catch {
        continue;
      }
      const allowedHost =
        host === "googleusercontent.com" ||
        host.endsWith(".googleusercontent.com") ||
        host === "ggpht.com" ||
        host.endsWith(".ggpht.com");
      if (!allowedHost) continue;
      if (src.includes("=s32") || src.includes("=s48") || src.includes("=s64") || src.includes("/a/")) {
        continue;
      }
      if (img.complete && img.naturalWidth >= 128 && img.naturalHeight >= 128) {
        urls.push(src);
      }
    }
    return { hasNewResponse: true, text, imageUrls: urls };
  }, minIndex);
}

function dedupeUrls(urls: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const url of urls) {
    const trimmed = url.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

export async function runImageGeneration(
  page: Page,
  params: ImageGenPageParams,
): Promise<ImageGenPageResult> {
  await openGeminiApp(page, GEMINI_APP_URL);
  await ensureSignedIn(page);
  const modelLabel = await selectModelAndThinking(page, params.modelKey, params.thinking);
  await activateTool(page, "image");

  if (params.aspect) {
    await selectCompanionOption(page, "Aspect ratio", params.aspect);
  }
  if (params.refFiles && params.refFiles.length > 0) {
    await attachLocalFiles(page, params.refFiles);
  }

  const initialResponseCount = await readLatestModelResponseCount(page);
  const passiveImageUrls: string[] = [];

  const onResponse = (response: Response): void => {
    try {
      const url = response.url();
      let host = "";
      try {
        host = new URL(url).hostname.toLowerCase();
      } catch {
        return;
      }
      if (host !== "googleusercontent.com" && !host.endsWith(".googleusercontent.com")) return;
      const status = response.status();
      if (status < 200 || status >= 300) return;
      const contentType = (response.headers()["content-type"] ?? "").toLowerCase();
      if (!contentType.startsWith("image/")) return;
      if (url.includes("/a/") || url.includes("=s32") || url.includes("=s48") || url.includes("=s64")) {
        return;
      }
      passiveImageUrls.push(url);
    } catch {
      // Ignore listener errors
    }
  };

  page.on("response", onResponse);
  try {
    await insertPromptAndSend(page, params.prompt);

    const deadline = Date.now() + params.timeoutMs;
    let settledWithoutActiveCount = 0;
    let lastText = "";

    while (Date.now() < deadline) {
      const snapshot = await inspectLatestImageResponse(page, initialResponseCount);
      const active = await isGenerationActive(page);
      lastText = snapshot.text;

      if (snapshot.hasNewResponse) {
        const urls = dedupeUrls(snapshot.imageUrls);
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
        } else if (!active && urls.length === 0) {
          settledWithoutActiveCount += 1;
          if (settledWithoutActiveCount >= 5) {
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
              throw new QuotaError(
                `Gemini image generation quota reached: ${snapshot.text.slice(0, 240)}`,
              );
            }
            throw new RefusalError(
              "Gemini finished without generating any images.",
              snapshot.text || undefined,
            );
          }
        } else {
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
    throw new TimeoutError(
      `Timed out after ${Math.round(params.timeoutMs / 1000)}s waiting for Gemini image generation.`,
    );
  } finally {
    page.off("response", onResponse);
  }
}

async function configureCdpDownloadDir(page: Page, downloadDir: string): Promise<void> {
  mkdirSync(downloadDir, { recursive: true });
  const browser = page.context().browser();
  let configured = false;

  if (browser) {
    try {
      const browserCdp = await browser.newBrowserCDPSession();
      try {
        await browserCdp.send("Browser.setDownloadBehavior", {
          behavior: "allow",
          downloadPath: downloadDir,
          eventsEnabled: true,
        });
        configured = true;
      } finally {
        await browserCdp.detach().catch(() => {});
      }
    } catch {
      // Try page-level CDP session below
    }
  }

  try {
    const pageCdp = await page.context().newCDPSession(page);
    try {
      await pageCdp.send("Browser.setDownloadBehavior", {
        behavior: "allow",
        downloadPath: downloadDir,
        eventsEnabled: true,
      });
      configured = true;
    } catch {
      await pageCdp
        .send("Page.setDownloadBehavior", {
          behavior: "allow",
          downloadPath: downloadDir,
        })
        .then(() => {
          configured = true;
        })
        .catch(() => {});
    } finally {
      await pageCdp.detach().catch(() => {});
    }
  } catch {
    // Handled below if neither succeeded
  }

  if (!configured) {
    throw new BrowserError(`Failed to configure Chrome CDP download path '${downloadDir}'.`);
  }
}

async function waitForDownloadedFile(
  downloadDir: string,
  beforeFiles: ReadonlySet<string>,
  timeoutMs = 30_000,
): Promise<string> {
  const minBytes = 10 * 1024;
  const deadline = Date.now() + timeoutMs;
  const lastSizes = new Map<string, number>();

  while (Date.now() < deadline) {
    let entries: string[] = [];
    try {
      entries = readdirSync(downloadDir);
    } catch {
      entries = [];
    }

    for (const name of entries) {
      if (beforeFiles.has(name)) continue;
      if (
        name.endsWith(".crdownload") ||
        name.endsWith(".tmp") ||
        name.endsWith(".part") ||
        name.startsWith(".")
      ) {
        continue;
      }
      const fullPath = join(downloadDir, name);
      try {
        const st = statSync(fullPath);
        if (!st.isFile() || st.size <= minBytes) continue;
        const prev = lastSizes.get(fullPath);
        if (prev !== undefined && prev === st.size) {
          return fullPath;
        }
        lastSizes.set(fullPath, st.size);
      } catch {
        // File may still be moving into place
      }
    }

    await sleep(500);
  }

  throw new TimeoutError(
    `Timed out waiting for downloaded track file in '${downloadDir}'.`,
  );
}

async function inspectLatestMusicResponse(page: Page, minIndex: number): Promise<{
  hasNewResponse: boolean;
  text: string;
  videoReady: boolean;
  durationSec: number;
  videoSrc: string;
  trackTitle: string;
}> {
  return page.evaluate((startIdx: number) => {
    const responses = Array.from(document.querySelectorAll("model-response"));
    if (responses.length <= startIdx) {
      return {
        hasNewResponse: false,
        text: "",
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
        videoReady: false,
        durationSec: 0,
        videoSrc: "",
        trackTitle: "",
      };
    }

    const text = (latest.textContent ?? "").trim();
    const videos = Array.from(latest.querySelectorAll("video"));
    let readyVideo: HTMLVideoElement | null = null;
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

    const titleEl = latest.querySelector(
      '[data-test-id*="track-title"], [class*="track-title"], [class*="song-title"], h1, h2, h3',
    );
    const trackTitle = (titleEl?.textContent ?? "").trim();

    return {
      hasNewResponse: true,
      text,
      videoReady: readyVideo !== null,
      durationSec: readyVideo ? readyVideo.duration : 0,
      videoSrc,
      trackTitle,
    };
  }, minIndex);
}

async function clickTrackDownloadMenu(page: Page, format: "mp3" | "mp4"): Promise<void> {
  const latestResponse = page.locator("model-response").last();
  const downloadButtons = [
    latestResponse.getByRole("button", { name: /Download\s*track|下载曲目|下载音乐|下载/i }).first(),
    latestResponse.locator('button[aria-label*="Download" i], button[aria-label*="下载"]').first(),
  ];

  let downloadBtn: Locator | null = null;
  for (const candidate of downloadButtons) {
    if (await candidate.isVisible({ timeout: 2500 }).catch(() => false)) {
      downloadBtn = candidate;
      break;
    }
  }
  if (!downloadBtn) {
    throw new BrowserError("Could not find 'Download track' button in Gemini music response.");
  }

  await downloadBtn.click({ timeout: 5000 });
  await sleep(400);

  const itemMatcher =
    format === "mp3"
      ? /Audio\s*only|仅音频|MP3/i
      : /Video|视频|MP4/i;

  const menuItem = page
    .locator('[role="menuitem"], [role="option"], button')
    .filter({ hasText: itemMatcher })
    .first();

  if (!(await menuItem.isVisible({ timeout: 3000 }).catch(() => false))) {
    await page.keyboard.press("Escape").catch(() => {});
    throw new BrowserError(
      `Could not find '${format === "mp3" ? "Audio only" : "Video"}' download option in track menu.`,
    );
  }

  await menuItem.click({ timeout: 5000 });
}

export async function runMusicGeneration(
  page: Page,
  params: MusicGenPageParams,
): Promise<MusicGenPageResult> {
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
  let readySnapshot: {
    text: string;
    durationSec: number;
    videoSrc: string;
    trackTitle: string;
  } | null = null;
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

      if (!active) {
        settledWithoutVideoCount += 1;
        if (settledWithoutVideoCount >= 6) {
          if (isQuotaText(snapshot.text)) {
            throw new QuotaError(
              `Gemini music generation quota reached: ${snapshot.text.slice(0, 240)}`,
            );
          }
          if (isRefusalText(snapshot.text, "music")) {
            throw new RefusalError("Gemini refused the music generation request.", snapshot.text);
          }
        }
      } else {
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
    throw new TimeoutError(
      `Timed out after ${Math.round(params.timeoutMs / 1000)}s waiting for generated music track.`,
    );
  }

  await configureCdpDownloadDir(page, params.downloadDir);
  const beforeFiles = new Set<string>(readdirSync(params.downloadDir));

  let downloadedPath: string;
  try {
    await clickTrackDownloadMenu(page, params.format);
    downloadedPath = await waitForDownloadedFile(params.downloadDir, beforeFiles, 45_000);
  } catch (downloadErr) {
    if (params.format === "mp4" && readySnapshot.videoSrc) {
      const buf = await downloadBinaryInPage(page, readySnapshot.videoSrc);
      const fallbackPath = join(params.downloadDir, `gemini-track-${Date.now()}.mp4`);
      writeFileSync(fallbackPath, buf);
      downloadedPath = fallbackPath;
    } else {
      throw downloadErr;
    }
  }

  return {
    downloadedPath,
    ...(readySnapshot.trackTitle ? { trackTitle: readySnapshot.trackTitle } : {}),
    durationSec: readySnapshot.durationSec,
    text: readySnapshot.text,
    cid: extractCidFromUrl(page.url()),
  };
}

async function readLatestChatText(page: Page, minIndex: number): Promise<{
  hasNewResponse: boolean;
  text: string;
}> {
  return page.evaluate((startIdx: number) => {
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

export async function runChatTurn(
  page: Page,
  params: ChatPageParams,
): Promise<ChatPageResult> {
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
  let stableSince: number | null = null;

  while (Date.now() < deadline) {
    const snapshot = await readLatestChatText(page, initialResponseCount);
    const active = await isGenerationActive(page);

    if (snapshot.hasNewResponse && !active && snapshot.text.length > 0) {
      if (snapshot.text === lastText) {
        if (stableSince === null) {
          stableSince = Date.now();
        } else if (Date.now() - stableSince >= 1500) {
          const currentUrl = page.url();
          return {
            text: snapshot.text,
            cid: extractCidFromUrl(currentUrl) ?? params.cid,
            url: currentUrl,
          };
        }
      } else {
        lastText = snapshot.text;
        stableSince = Date.now();
      }
    } else {
      lastText = snapshot.text;
      stableSince = null;
    }

    await sleep(400);
  }

  throw new TimeoutError(
    `Timed out after ${Math.round(params.timeoutMs / 1000)}s waiting for Gemini chat response.`,
  );
}
