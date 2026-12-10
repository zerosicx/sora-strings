// One shared MediaPipe WASM fileset, loaded from same-origin files only (no CDN).
import type { FilesetResolver as FR } from '@mediapipe/tasks-vision';

type Fileset = Awaited<ReturnType<typeof FR.forVisionTasks>>;
let fileset: Promise<{ mp: typeof import('@mediapipe/tasks-vision'); fs: Fileset }> | null = null;

export const MP_BASE = `${import.meta.env.BASE_URL}mediapipe/`;

export function loadFileset() {
  if (!fileset) {
    fileset = (async () => {
      const mp = await import('@mediapipe/tasks-vision');
      const fs = await mp.FilesetResolver.forVisionTasks(`${MP_BASE}wasm`);
      return { mp, fs };
    })();
    fileset.catch(() => (fileset = null));
  }
  return fileset;
}
