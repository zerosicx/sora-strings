import { expect, test } from '@playwright/test';

// Regression: audio started without a user gesture (e.g. hands-only play) stayed suspended forever
// and every pluck was silently dropped. Automated Chromium ignores the autoplay policy (Playwright
// calls carry user activation), so emulate it: contexts start suspended and resume() only succeeds
// after a real input event.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as any;
    w.__gesture = false;
    for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => (w.__gesture = true), true);
    const Orig = window.AudioContext;
    w.AudioContext = class extends Orig {
      constructor(o?: AudioContextOptions) {
        super(o);
        void super.suspend();
      }
      resume(): Promise<void> {
        return w.__gesture ? super.resume() : new Promise<void>(() => undefined);
      }
    };
  });
});

test('audio started without a gesture shows a pill and unlocks on the next real gesture', async ({ page }) => {
  await page.goto('/');
  // Start via script: no user activation, like a page driven only by hand gestures.
  await page.evaluate(() => (document.getElementById('btn-begin') as HTMLButtonElement).click());
  await page.waitForFunction(() => (window as any).__sora.started);
  await expect(page.getByRole('button', { name: 'Enable sound' })).toBeVisible();
  expect(await page.evaluate(() => (window as any).__sora.audio.state)).not.toBe('running');

  // Any real gesture anywhere (here: a key press) wakes audio.
  await page.keyboard.press('1');
  await expect.poll(() => page.evaluate(() => (window as any).__sora.audio.state)).toBe('running');
  await expect(page.getByRole('button', { name: 'Enable sound' })).toBeHidden();

  await page.keyboard.press('2');
  await expect.poll(() => page.evaluate(() => (window as any).__sora.audio.scheduledIds.length)).toBeGreaterThan(0);
});
