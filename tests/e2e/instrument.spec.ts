import { expect, test } from '@playwright/test';
import { plucks, start, stringGeom } from './helpers';

test('A1: a swipe beside (off) the string and a parallel drag do not pluck', async ({ page }) => {
  await start(page);
  const g = await stringGeom(page, 0);
  const top = g.a.y < g.b.y ? g.a : g.b;
  // Swipe beyond the upper anchor: outside the finite segment.
  await page.mouse.move(top.x - 40, top.y - 30);
  await page.mouse.down();
  await page.mouse.move(top.x + 40, top.y - 30, { steps: 8 });
  await page.mouse.up();
  // Drag along the string, staying on one side.
  await page.mouse.move(g.a.x + 6, g.a.y + (g.b.y > g.a.y ? 20 : -20));
  await page.mouse.down();
  await page.mouse.move(g.b.x + 6, g.b.y + (g.b.y > g.a.y ? -20 : 20), { steps: 10 });
  await page.mouse.up();
  expect(await plucks(page)).toBe(0);
});

test('A2: draw three strings at arbitrary angles, edit one endpoint, others unchanged', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: /clear/i }).click();
  await page.keyboard.press('d');
  const draw = async (x1: number, y1: number, x2: number, y2: number) => {
    await page.mouse.move(x1, y1);
    await page.mouse.down();
    await page.mouse.move(x2, y2, { steps: 6 });
    await page.mouse.up();
  };
  await draw(200, 200, 600, 500);
  await draw(250, 550, 700, 250);
  await draw(900, 150, 950, 600);
  const strings = () => page.evaluate(() => JSON.parse(JSON.stringify((window as any).__sora.instrument.strings)));
  const before = await strings();
  expect(before).toHaveLength(3);
  // drag the end of string 2 (index 1)
  const g = await stringGeom(page, 1);
  await draw(g.b.x, g.b.y, g.b.x + 120, g.b.y - 80);
  const after = await strings();
  expect(after[0]).toEqual(before[0]);
  expect(after[2]).toEqual(before[2]);
  expect(after[1].a).toEqual(before[1].a);
  expect(after[1].b).not.toEqual(before[1].b);

  // Resize keeps image-space endpoints identical.
  await page.setViewportSize({ width: 900, height: 900 });
  await page.waitForTimeout(100);
  const resized = await strings();
  expect(resized.map((s: any) => [s.a, s.b])).toEqual(after.map((s: any) => [s.a, s.b]));
});

test('A4: synthetic ordered strum through the gesture pipeline plays 3 notes in order, audio+visual share ids', async ({ page }) => {
  await start(page);
  const r = await page.evaluate(() => (window as any).__sora.replay('ordered-strum'));
  expect(r.plucks).toBe(3);
  const out = await page.evaluate(() => {
    const s = (window as any).__sora;
    const ids = s.instrument.strings.map((x: any) => x.id); // fixture order: x=0.6, 0.4, 0.5
    return { order: s.log.pluck.map((p: any) => ids.indexOf(p.stringId)), offs: s.log.pluck.map((p: any) => p.at + p.offsetMs), audio: s.audio.scheduledIds.slice(), drawn: s.render.drawnIds.slice() };
  });
  expect(out.order).toEqual([1, 2, 0]); // crossing order x=0.4 -> 0.5 -> 0.6
  for (let i = 1; i < out.offs.length; i++) expect(out.offs[i]).toBeGreaterThanOrEqual(out.offs[i - 1]);
  expect(out.audio).toEqual(out.drawn);
});

test('A3: lost hand mid-draft and reacquire produce no ghost string and no phantom note', async ({ page }) => {
  await start(page);
  const a = await page.evaluate(() => (window as any).__sora.replay('draft-lost-hand'));
  const b = await page.evaluate(() => (window as any).__sora.replay('reacquire-no-phantom'));
  const c = await page.evaluate(() => (window as any).__sora.replay('draft-commit'));
  expect(a).toEqual({ plucks: 0, commits: 0 });
  expect(b).toEqual({ plucks: 0, commits: 0 });
  expect(c).toEqual({ plucks: 0, commits: 1 });
});

test('A9: keyboard-only path plucks strings, toggles mute and yassify', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => (window as any).__sora.started);
  await page.keyboard.press('1');
  await page.keyboard.press('3');
  expect(await plucks(page)).toBe(2);
  await page.keyboard.press('m');
  await expect(page.getByRole('button', { name: 'Unmute' })).toBeVisible();
  await page.keyboard.press('y');
  await expect(page.locator('body')).toHaveClass(/yass/);
});

test('A5: hammering strums keeps voices and particles bounded', async ({ page }) => {
  await start(page);
  for (let k = 0; k < 15; k++) {
    await page.mouse.move(150, 300);
    await page.mouse.down();
    await page.mouse.move(1150, 330, { steps: 12 });
    await page.mouse.move(150, 300, { steps: 12 });
    await page.mouse.up();
  }
  const s = await page.evaluate(() => (window as any).__sora.stats());
  expect(await plucks(page)).toBeGreaterThan(40);
  expect(s.voices).toBeLessThanOrEqual(12);
  expect(s.particles).toBeLessThanOrEqual(180);
});

test('camera look cycles pixel -> smooth -> plain (button and V key) and persists', async ({ page }) => {
  await start(page);
  const btn = page.locator('#btn-camstyle');
  await expect(btn).toHaveText(/Pixel/);
  await btn.click();
  await expect(btn).toHaveText(/Smooth/);
  await page.keyboard.press('v');
  await expect(btn).toHaveText(/Plain/);
  await page.reload();
  await page.getByRole('button', { name: /start instrument/i }).click();
  await expect(page.locator('#btn-camstyle')).toHaveText(/Plain/);
});

test('scale and octave controls: major scale has F, octave down reaches C2, persists', async ({ page }) => {
  await start(page);
  await expect(page.locator('#range-label')).toHaveText('C3–C6');
  await page.keyboard.press('s');
  await expect(page.locator('#btn-scale')).toHaveText(/Major/);
  await page.getByRole('button', { name: 'Octave down' }).click();
  await expect(page.locator('#range-label')).toHaveText('C2–C5');
  await page.keyboard.press('[');
  await expect(page.locator('#range-label')).toHaveText('C1–C4');
  await expect(page.getByRole('button', { name: 'Octave down' })).toBeDisabled();
  // Draw a long string across most of the screen: it should land in the C2 octave.
  await page.keyboard.press(']');
  await page.keyboard.press('d');
  await page.mouse.move(140, 650);
  await page.mouse.down();
  await page.mouse.move(1140, 650, { steps: 10 });
  await page.mouse.up();
  const midi = await page.evaluate(() => {
    const s = (window as any).__sora.instrument.strings;
    return s[s.length - 1].midi;
  });
  expect(midi).toBeGreaterThanOrEqual(36);
  expect(midi).toBeLessThan(48);
  await page.reload();
  await page.getByRole('button', { name: /start instrument/i }).click();
  await expect(page.locator('#range-label')).toHaveText('C2–C5');
  await expect(page.locator('#btn-scale')).toHaveText(/Major/);
});
