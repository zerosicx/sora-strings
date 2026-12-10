import { expect, test } from '@playwright/test';
import { start } from './helpers';

test('A6: camera is off until clicked, never requests audio, no off-origin or post-load requests', async ({ page }) => {
  const calls: unknown[] = [];
  await page.exposeFunction('__gum', (c: unknown) => calls.push(c));
  await page.addInitScript(() => {
    const md = navigator.mediaDevices;
    if (md) {
      md.getUserMedia = async (c: MediaStreamConstraints) => {
        (window as any).__gum(JSON.parse(JSON.stringify(c)));
        throw new DOMException('denied in test', 'NotAllowedError');
      };
    }
  });
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));

  await start(page);
  await page.waitForTimeout(500);
  expect(calls).toHaveLength(0); // nothing until the user asks

  const loaded = requests.length;
  await page.mouse.move(300, 300);
  await page.mouse.down();
  await page.mouse.move(900, 320, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  expect(requests.slice(loaded)).toEqual([]); // no network while playing

  await page.getByRole('button', { name: /wake camera/i }).click();
  await expect.poll(() => calls.length).toBe(1);
  expect((calls[0] as MediaStreamConstraints).audio).toBe(false);
  // Denied permission: graceful message, pointer instrument still works.
  await expect(page.getByRole('status')).toContainText(/denied/i);
  expect(requests.every((u) => new URL(u).origin === 'http://localhost:4174')).toBe(true);
});
