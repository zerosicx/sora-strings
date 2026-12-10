import type { Page } from '@playwright/test';

export type Sora = {
  log: { pluck: { id: number; stringId: number; offsetMs: number }[]; gesture: { type: string }[] };
  instrument: { strings: { id: number; a: { x: number; y: number }; b: { x: number; y: number } }[] };
  transform: { toDisplay(p: { x: number; y: number }): { x: number; y: number } };
  audio: { state: string; voices: number; scheduledIds: number[] };
  render: { drawnIds: number[]; particles: number };
  camera: { status: string };
  started: boolean;
  replay(name: string, o?: { keepStrings?: boolean }): Promise<{ plucks: number; commits: number }>;
  pluckByIndex(i: number): void;
  stats(): Record<string, unknown>;
};

export async function start(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: /start instrument/i }).click();
  await page.waitForFunction(() => (window as unknown as { __sora: Sora }).__sora.started);
}

/** Display-space midpoint of string i, plus its direction. */
export async function stringGeom(page: Page, i: number) {
  return page.evaluate((i) => {
    const s = (window as unknown as { __sora: Sora }).__sora;
    const st = s.instrument.strings[i];
    const a = s.transform.toDisplay(st.a);
    const b = s.transform.toDisplay(st.b);
    return { a, b, m: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, id: st.id };
  }, i);
}

export const plucks = (page: Page) => page.evaluate(() => (window as unknown as { __sora: Sora }).__sora.log.pluck.length);
