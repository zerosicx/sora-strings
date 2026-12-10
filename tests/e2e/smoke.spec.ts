import { expect, test } from '@playwright/test';
import { plucks, start, stringGeom } from './helpers';

// Smoke: the app loads, audio starts, a real pointer swipe across a string plucks exactly once.
test('smoke: load, start, one swipe = one pluck heard and seen', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await start(page);
  await expect(page.getByRole('navigation', { name: 'Instrument controls' })).toBeVisible();

  const g = await stringGeom(page, 0);
  // Perpendicular-ish horizontal swipe through the middle of string 0.
  await page.mouse.move(g.m.x - 40, g.m.y);
  await page.mouse.down();
  await page.mouse.move(g.m.x + 40, g.m.y, { steps: 8 });
  await page.mouse.up();

  await expect.poll(() => plucks(page)).toBe(1);
  const ids = await page.evaluate(() => {
    const s = (window as any).__sora;
    return { audio: s.audio.scheduledIds.slice(), drawn: s.render.drawnIds.slice(), state: s.audio.state };
  });
  expect(ids.state).toBe('running');
  expect(ids.audio).toEqual(ids.drawn);
  expect(errors).toEqual([]);
});
