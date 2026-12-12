import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  acquireBrowserSession,
  getBrowserDaemonStatus,
  stopBrowserDaemon,
} from "../src/browser/daemon.js";
import { detectBrowsers } from "../src/browser/detector.js";
import { detectRasterFormat } from "../src/browser/media.js";
import { isPidAlive } from "../src/config/profiles.js";

const ORIGINAL_HOME = process.env.GEMWEB_HOME;
const ORIGINAL_PROFILE = process.env.GEMWEB_PROFILE;
const ORIGINAL_WATCHDOG = process.env.GEMWEB_DISABLE_WATCHDOG;

// Isolate every filesystem touch of this file to a throwaway GEMWEB_HOME and
// make sure no idle watchdog process is ever spawned.
const tmpHome = mkdtempSync(join(tmpdir(), "gemweb-test-"));
process.env.GEMWEB_HOME = tmpHome;
process.env.GEMWEB_DISABLE_WATCHDOG = "1";
delete process.env.GEMWEB_PROFILE;

const PROFILE = "smoke";
const detectedBrowsers = detectBrowsers();
const smokeIt = detectedBrowsers.length > 0 ? it : it.skip;

afterAll(async () => {
  try {
    await stopBrowserDaemon(PROFILE);
  } catch {
    // Daemon already gone (or never started).
  }
  rmSync(tmpHome, { recursive: true, force: true });

  if (ORIGINAL_HOME === undefined) delete process.env.GEMWEB_HOME;
  else process.env.GEMWEB_HOME = ORIGINAL_HOME;
  if (ORIGINAL_PROFILE === undefined) delete process.env.GEMWEB_PROFILE;
  else process.env.GEMWEB_PROFILE = ORIGINAL_PROFILE;
  if (ORIGINAL_WATCHDOG === undefined) delete process.env.GEMWEB_DISABLE_WATCHDOG;
  else process.env.GEMWEB_DISABLE_WATCHDOG = ORIGINAL_WATCHDOG;
});

describe("Chrome CDP smoke test", () => {
  it("reports browser candidates with existing executable paths", () => {
    expect(Array.isArray(detectedBrowsers)).toBe(true);
    for (const browser of detectedBrowsers) {
      expect(typeof browser.name).toBe("string");
      expect(browser.name.length).toBeGreaterThan(0);
      expect(existsSync(browser.executablePath)).toBe(true);
    }
  });

  smokeIt(
    "launches a headless daemon, renders a canvas and stops with zero leaked processes",
    async () => {
      expect(process.env.GEMWEB_DISABLE_WATCHDOG).toBe("1");
      expect(process.env.GEMWEB_HOME).toBe(tmpHome);

      const session = await acquireBrowserSession({ profile: PROFILE });
      const { pid, port } = session;

      try {
        // --- daemon is alive and responsive -------------------------------
        expect(isPidAlive(pid)).toBe(true);
        expect(port).toBeGreaterThan(0);
        expect(existsSync(join(tmpHome, "runtime", `${PROFILE}.json`))).toBe(true);

        const status = await getBrowserDaemonStatus(PROFILE);
        expect(status.running).toBe(true);
        expect(status.responsive).toBe(true);
        expect(status.state?.pid).toBe(pid);
        expect(status.state?.port).toBe(port);
        expect(status.state?.profile).toBe(PROFILE);
        expect(status.state?.headed).toBe(false);

        // --- fresh page, automation flag disabled --------------------------
        const page = await session.newPage();
        expect(await page.evaluate(() => navigator.webdriver)).toBe(false);

        // --- canvas round-trip: PNG render -> JPEG re-encode ---------------
        await page.goto(
          "data:text/html,<html><body><canvas id=c width=32 height=16></canvas></body></html>",
        );

        const result = await page.evaluate(async () => {
          const toBase64 = (bytes: Uint8Array): string => {
            let binary = "";
            for (let i = 0; i < bytes.length; i += 1) {
              binary += String.fromCharCode(bytes[i]!);
            }
            return btoa(binary);
          };

          const canvas = document.getElementById("c") as HTMLCanvasElement;
          const ctx = canvas.getContext("2d");
          if (!ctx) throw new Error("2D context unavailable");
          ctx.fillStyle = "#3366ff";
          ctx.fillRect(0, 0, 32, 16);
          ctx.fillStyle = "#ffcc00";
          ctx.fillRect(0, 0, 16, 8);

          const pngBlob = await new Promise<Blob>((resolveBlob, rejectBlob) => {
            canvas.toBlob((blob) => {
              if (blob) resolveBlob(blob);
              else rejectBlob(new Error("canvas.toBlob returned null"));
            }, "image/png");
          });
          const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());

          const bitmap = await createImageBitmap(pngBlob);
          const width = bitmap.width;
          const height = bitmap.height;

          const offscreen = new OffscreenCanvas(width, height);
          const offCtx = offscreen.getContext("2d");
          if (!offCtx) {
            bitmap.close();
            throw new Error("OffscreenCanvas 2D context unavailable");
          }
          offCtx.fillStyle = "#ffffff";
          offCtx.fillRect(0, 0, width, height);
          offCtx.drawImage(bitmap, 0, 0);
          bitmap.close();

          const jpegBlob = await offscreen.convertToBlob({ type: "image/jpeg", quality: 0.95 });
          const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer());

          return {
            width,
            height,
            hasOffscreenCanvas: typeof OffscreenCanvas !== "undefined",
            pngBase64: toBase64(pngBytes),
            jpegBase64: toBase64(jpegBytes),
          };
        });

        expect(result.hasOffscreenCanvas).toBe(true);
        expect(result.width).toBe(32);
        expect(result.height).toBe(16);

        const png = Buffer.from(result.pngBase64, "base64");
        expect(png.length).toBeGreaterThan(0);
        expect(detectRasterFormat(png)).toBe("png");

        const jpeg = Buffer.from(result.jpegBase64, "base64");
        expect(jpeg.length).toBeGreaterThan(0);
        // JPEG magic bytes: FF D8 FF
        expect([jpeg[0], jpeg[1], jpeg[2]]).toEqual([0xff, 0xd8, 0xff]);
        expect(detectRasterFormat(jpeg)).toBe("jpeg");

        await page.close();
        const beforeTouch = (await getBrowserDaemonStatus(PROFILE)).state?.lastActivityAt ?? 0;
        session.touchActivity();
        const afterTouch = (await getBrowserDaemonStatus(PROFILE)).state?.lastActivityAt ?? 0;
        expect(afterTouch).toBeGreaterThanOrEqual(beforeTouch);
      } finally {
        await session.release();
      }

      const afterRelease = await getBrowserDaemonStatus(PROFILE);
      expect(afterRelease.running).toBe(true);
      expect(afterRelease.responsive).toBe(true);

      // --- daemon stops cleanly ------------------------------------------
      expect(await stopBrowserDaemon(PROFILE)).toBe(true);
      expect(isPidAlive(pid)).toBe(false);

      const stopped = await getBrowserDaemonStatus(PROFILE);
      expect(stopped.running).toBe(false);
      expect(stopped.responsive).toBe(false);
      expect(existsSync(join(tmpHome, "runtime", `${PROFILE}.json`))).toBe(false);
    },
    180_000,
  );
});
