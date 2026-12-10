// Real-device demo capture. Opens the built app in a *headed* Chromium using the Mac's real
// webcam (the fake-ui flag only auto-accepts the permission prompt; it does NOT fake the video),
// records the page to demo/raw/*.webm and logs tracking telemetry once every 250 ms to demo/session-*.json.
//
//   npm run build && npm run preview   (in another terminal)
//   node scripts/capture-demo.mjs --seconds 60 [--yass] [--chrome]
//
// The JSON log is what tells you whether real hands were tracked: look at framesWithHands,
// commits and plucks. Video frames are only written when YOU run this script.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const seconds = Number(args[args.indexOf('--seconds') + 1]) || 45;
const yass = args.includes('--yass');
const url = args.includes('--url') ? args[args.indexOf('--url') + 1] : 'http://localhost:4173/';
const outDir = 'demo';
mkdirSync(join(outDir, 'raw'), { recursive: true });

// --chrome uses the installed Google Chrome (which usually already holds macOS camera permission)
// with a throwaway profile; default is Playwright's bundled Chromium.
const browser = await chromium.launch({
  headless: false,
  ...(args.includes('--chrome') ? { channel: 'chrome' } : {}),
  args: ['--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
});
const context = await browser.newContext({
  viewport: { width: 1280, height: 720 },
  permissions: ['camera'],
  recordVideo: { dir: join(outDir, 'raw'), size: { width: 1280, height: 720 } },
});
const page = await context.newPage();
await page.goto(url);
await page.getByRole('button', { name: /start instrument/i }).click();
if (yass) await page.keyboard.press('y');
await page.getByRole('button', { name: /wake camera/i }).click();
await page.waitForFunction(() => window.__sora.camera.status !== 'starting', null, { timeout: 20000 });
const camStatus = await page.evaluate(() => window.__sora.camera.status);
console.log('camera status:', camStatus);

const samples = [];
const t0 = Date.now();
while (Date.now() - t0 < seconds * 1000) {
  const s = await page.evaluate(() => window.__sora.stats());
  samples.push({ ms: Date.now() - t0, ...s });
  if (samples.length % 8 === 0) process.stdout.write(`\r${Math.round((Date.now() - t0) / 1000)}s hands=${s.hands} presence=${s.presence} strings=${s.strings} gesture=${s.gesture}   `);
  await page.waitForTimeout(250);
}
const final = await page.evaluate(() => ({
  stats: window.__sora.stats(),
  plucks: window.__sora.log.pluck.length,
  gesture: window.__sora.log.gesture.map((g) => g.type),
  ua: navigator.userAgent,
}));
await context.close();
await browser.close();

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const vids = readdirSync(join(outDir, 'raw')).filter((f) => f.endsWith('.webm'));
const latest = vids.sort().pop();
if (latest) renameSync(join(outDir, 'raw', latest), join(outDir, 'raw', `session-${stamp}.webm`));
const summary = {
  stamp,
  seconds,
  cameraStatus: camStatus,
  samples: samples.length,
  samplesWithHands: samples.filter((s) => s.hands > 0).length,
  maxHands: Math.max(0, ...samples.map((s) => s.hands)),
  presenceSeen: [...new Set(samples.map((s) => s.presence))],
  commits: final.gesture.filter((g) => g === 'commit').length,
  cancels: final.gesture.filter((g) => g === 'cancel').length,
  plucks: final.plucks,
  final,
};
writeFileSync(join(outDir, `session-${stamp}.json`), JSON.stringify({ summary, samples }, null, 2));
console.log('\n', JSON.stringify(summary, null, 2));
