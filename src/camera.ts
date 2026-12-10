// Local webcam only. Video, never audio. Nothing is recorded, stored or uploaded.

export type CameraStatus = 'off' | 'starting' | 'on' | 'denied' | 'unavailable' | 'error';

export class Camera {
  readonly video: HTMLVideoElement;
  private stream: MediaStream | null = null;
  status: CameraStatus = 'off';
  error = '';

  constructor() {
    this.video = document.createElement('video');
    this.video.playsInline = true;
    this.video.muted = true;
    this.video.autoplay = true;
    this.video.setAttribute('aria-hidden', 'true');
  }

  get width(): number {
    return this.video.videoWidth;
  }
  get height(): number {
    return this.video.videoHeight;
  }
  get ready(): boolean {
    return this.status === 'on' && this.video.readyState >= 2 && this.video.videoWidth > 0;
  }

  async start(): Promise<CameraStatus> {
    if (this.status === 'on' || this.status === 'starting') return this.status;
    if (!navigator.mediaDevices?.getUserMedia) {
      this.status = 'unavailable';
      this.error = 'This browser has no camera API (needs https or localhost).';
      return this.status;
    }
    this.status = 'starting';
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 }, facingMode: 'user' },
      });
      this.video.srcObject = this.stream;
      await this.video.play();
      if (this.video.videoWidth === 0) await new Promise((r) => this.video.addEventListener('loadedmetadata', r, { once: true }));
      this.status = 'on';
    } catch (e) {
      const name = (e as DOMException)?.name ?? '';
      this.status = name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : name === 'NotFoundError' ? 'unavailable' : 'error';
      this.error = (e as Error)?.message ?? String(e);
      this.stopTracks();
    }
    return this.status;
  }

  private stopTracks(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
  }

  stop(): void {
    this.stopTracks();
    this.status = 'off';
  }

  /** Calls cb once per *new* camera frame (requestVideoFrameCallback where available). */
  onFrame(cb: (nowMs: number) => void): () => void {
    let alive = true;
    const v = this.video as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: (now: number, meta: unknown) => void) => number;
    };
    if (typeof v.requestVideoFrameCallback === 'function') {
      const loop = (now: number) => {
        if (!alive) return;
        if (this.ready) cb(now);
        v.requestVideoFrameCallback!(loop);
      };
      v.requestVideoFrameCallback(loop);
    } else {
      let lastTime = -1;
      const loop = () => {
        if (!alive) return;
        if (this.ready && this.video.currentTime !== lastTime) {
          lastTime = this.video.currentTime;
          cb(performance.now());
        }
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    }
    return () => {
      alive = false;
    };
  }
}
