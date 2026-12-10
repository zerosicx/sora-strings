// MediaPipe selfie segmentation: a person mask so the performer can be drawn *into* the scene
// as a pixel-art spirit, and so presence detection knows someone is actually there.
// The mask lives in memory only and is overwritten every run.
import type { ImageSegmenter } from '@mediapipe/tasks-vision';
import { MP_BASE, loadFileset } from './fileset';

export interface PersonMask {
  data: Float32Array;
  w: number;
  h: number;
  coverage: number; // fraction of pixels that are person
  t: number;
}

export class Segmenter {
  private seg: ImageSegmenter | null = null;
  private loading: Promise<void> | null = null;
  private lastTs = -1;
  private lastRun = -Infinity;
  minIntervalMs = 1000 / 15;
  mask: PersonMask | null = null;
  error = '';

  get ready(): boolean {
    return !!this.seg;
  }

  load(): Promise<void> {
    if (this.loading) return this.loading;
    this.loading = (async () => {
      const { mp, fs } = await loadFileset();
      const make = (delegate: 'GPU' | 'CPU') =>
        mp.ImageSegmenter.createFromOptions(fs, {
          baseOptions: { modelAssetPath: `${MP_BASE}selfie_segmenter.tflite`, delegate },
          runningMode: 'VIDEO',
          outputConfidenceMasks: true,
          outputCategoryMask: false,
        });
      try {
        this.seg = await make('GPU');
      } catch {
        this.seg = await make('CPU');
      }
    })().catch((e) => {
      this.error = (e as Error).message ?? String(e);
      this.loading = null;
      throw e;
    });
    return this.loading;
  }

  run(video: HTMLVideoElement, nowMs: number): boolean {
    if (!this.seg || nowMs - this.lastRun < this.minIntervalMs - 2) return false;
    const ts = Math.max(Math.round(nowMs), this.lastTs + 1);
    this.lastTs = ts;
    this.lastRun = nowMs;
    this.seg.segmentForVideo(video, ts, (res) => {
      const m = res.confidenceMasks?.[0];
      if (!m) return;
      const src = m.getAsFloat32Array();
      const data = this.mask && this.mask.data.length === src.length ? this.mask.data : new Float32Array(src.length);
      data.set(src);
      let on = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] > 0.5) on++;
      this.mask = { data, w: m.width, h: m.height, coverage: on / (data.length / 4), t: nowMs };
    });
    return true;
  }

  close(): void {
    this.seg?.close();
    this.seg = null;
    this.loading = null;
    this.mask = null;
    this.lastTs = -1;
  }
}
