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
test.use({ launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${media('sweep.y4m')}`] } });

test('a tracked fingertip sweeping across the sample harp plucks strings', async ({ page }) => {
  test.setTimeout(60_000);
  await wakeCamera(page);
  await sample(page, 6000);
  const n = await page.evaluate(() => (window as any).__sora.log.pluck.length);
  const ids = await page.evaluate(() => ({ a: (window as any).__sora.audio.scheduledIds.slice(), d: (window as any).__sora.render.drawnIds.slice() }));
  expect(n).toBeGreaterThan(2);
  expect(ids.a).toEqual(ids.d);
});
