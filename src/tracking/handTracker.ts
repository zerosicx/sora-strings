// MediaPipe Hand Landmarker (VIDEO mode, two hands), loaded from same-origin files only.
import type { HandLandmarker as HL } from '@mediapipe/tasks-vision';
import type { HandFrame } from '../input/gestures';
import { MP_BASE, loadFileset } from './fileset';

export class HandTracker {
  private landmarker: HL | null = null;
  private loading: Promise<void> | null = null;
  private busy = false;
  private lastTs = -1;
  minIntervalMs = 1000 / 30;
  private lastRun = -Infinity;
  error = '';
  delegate: 'GPU' | 'CPU' | '' = '';
  inferMs: number[] = [];

  private runTimes: number[] = [];
  /** Inferences per second over the last ~2 s. */
  rate(): number {
    const now = performance.now();
    this.runTimes = this.runTimes.filter((t) => now - t < 2000);
    return this.runTimes.length / 2;
  }

  get ready(): boolean {
    return !!this.landmarker;
  }

  load(): Promise<void> {
    if (this.loading) return this.loading;
    this.loading = (async () => {
      const { mp, fs } = await loadFileset();
      const make = (delegate: 'GPU' | 'CPU') =>
        mp.HandLandmarker.createFromOptions(fs, {
          baseOptions: { modelAssetPath: `${MP_BASE}hand_landmarker.task`, delegate },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.6,
          minHandPresenceConfidence: 0.55,
          minTrackingConfidence: 0.5,
        });
      try {
        this.landmarker = await make('GPU');
        this.delegate = 'GPU';
      } catch {
        this.landmarker = await make('CPU');
        this.delegate = 'CPU';
      }
    })().catch((e) => {
      this.error = (e as Error).message ?? String(e);
      this.loading = null;
      throw e;
    });
    return this.loading;
  }

  /**
   * Run at most one inference at a time, throttled. Returns null when skipped.
   * (detectForVideo is synchronous on the main thread; the throttle keeps rendering smooth.)
   */
  detect(video: HTMLVideoElement, nowMs: number): HandFrame | null {
    if (!this.landmarker || this.busy) return null;
    if (nowMs - this.lastRun < this.minIntervalMs - 2) return null;
    const ts = Math.max(Math.round(nowMs), this.lastTs + 1);
    this.busy = true;
    try {
      const t0 = performance.now();
      const res = this.landmarker.detectForVideo(video, ts);
      this.inferMs.push(performance.now() - t0);
      if (this.inferMs.length > 120) this.inferMs.shift();
      this.lastTs = ts;
      this.lastRun = nowMs;
      this.runTimes.push(performance.now());
      return {
        t: nowMs,
        hands: res.landmarks.map((lm, i) => ({
          landmarks: lm.map((p) => ({ x: p.x, y: p.y, z: p.z })),
          handedness: res.handedness[i]?.[0]?.categoryName,
          score: res.handedness[i]?.[0]?.score,
        })),
      };
    } finally {
      this.busy = false;
    }
  }

  close(): void {
    this.landmarker?.close();
    this.landmarker = null;
    this.loading = null;
    this.lastTs = -1;
  }
}
