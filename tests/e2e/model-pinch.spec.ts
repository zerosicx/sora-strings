import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { start } from './helpers';

// MODEL-IN-THE-LOOP (still synthetic input): Chromium's fake webcam plays a clip built from
// generated hand photos, so the REAL MediaPipe model + gesture engine + instrument run end to end.
// This proves the pipeline is wired, not that live hand tracking feels right - see README.
const media = (f: string) => resolve('.cache/media', f);
const have = existsSync(media("pinch.y4m")) && existsSync(media("sweep.y4m"));

async function sample(page: Page, ms: number) {
  const seen: { hands: number; gesture: string }[] = [];
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    seen.push(await page.evaluate(() => {
      const s = (window as any).__sora.stats();
      return { hands: s.hands, gesture: s.gesture };
    }));
    await page.waitForTimeout(50);
  }
  return seen;
}

async function wakeCamera(page: Page) {
  await start(page);
  await page.getByRole('button', { name: /wake camera/i }).click();
  await page.waitForFunction(() => (window as any).__sora.stats().delegate !== '', null, { timeout: 30_000 });
}

test.skip(!have, 'run scripts/make-camera-fixtures.sh first (needs ffmpeg)');
test.use({ launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${media('pinch.y4m')}`] } });

test('detects 2 hands, enters draft, and cancels (no ghost string) when hands vanish', async ({ page }) => {
  test.setTimeout(60_000);
  await wakeCamera(page);
  const before = await page.evaluate(() => (window as any).__sora.instrument.strings.length);
  const seen = await sample(page, 7000);
  const maxHands = Math.max(...seen.map((s) => s.hands));
  expect(maxHands).toBe(2);
  expect(seen.some((s) => s.gesture === 'draft')).toBe(true);
  const log = await page.evaluate(() => (window as any).__sora.log.gesture.map((g: any) => g.reason ?? g.type));
  expect(log).toContain('lost');
  const after = await page.evaluate(() => (window as any).__sora.instrument.strings.length);
  expect(after).toBe(before); // tracking loss never commits
});
