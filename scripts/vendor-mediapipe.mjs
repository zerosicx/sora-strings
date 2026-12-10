// Copies the MediaPipe Tasks Vision WASM runtime from node_modules into public/
// so the app never fetches code from a CDN at runtime. The hand_landmarker.task
// model is committed in public/mediapipe/ (Apache-2.0, see public/mediapipe/NOTICE.md).
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const dst = join(root, 'public/mediapipe/wasm');
if (!existsSync(src)) {
  console.warn('[vendor] @mediapipe/tasks-vision not installed yet; skipping');
  process.exit(0);
}
mkdirSync(dst, { recursive: true });
cpSync(src, dst, { recursive: true });
console.log('[vendor] copied MediaPipe wasm ->', dst);
