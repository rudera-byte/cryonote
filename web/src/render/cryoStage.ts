import type { CrystalGridSnapshot, SyllableMarker } from '../types';

export class CryoStageRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private offscreen: HTMLCanvasElement;
  private offCtx: CanvasRenderingContext2D;
  private snapshot: CrystalGridSnapshot | null = null;
  private syllables: SyllableMarker[] = [];
  private laserAngle = -1; // -1 when idle, 0..2*PI when sweeping
  private dualVoice = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unsupported');
    this.ctx = ctx;

    this.offscreen = document.createElement('canvas');
    const octx = this.offscreen.getContext('2d');
    if (!octx) throw new Error('Offscreen 2D unsupported');
    this.offCtx = octx;
  }

  public setSnapshot(snap: CrystalGridSnapshot, syllables: SyllableMarker[], dualVoice: boolean) {
    this.snapshot = snap;
    this.syllables = syllables;
    this.dualVoice = dualVoice;
    this.rasterizeCrystal();
    this.draw();
  }

  public setLaserAngle(rad: number) {
    this.laserAngle = rad;
    this.draw();
  }

  public resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(300, Math.floor(rect.width * dpr));
    const h = Math.max(300, Math.floor(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.draw();
  }

  private rasterizeCrystal() {
    const snap = this.snapshot;
    if (!snap) return;
    const N = snap.gridSize;
    if (this.offscreen.width !== N || this.offscreen.height !== N) {
      this.offscreen.width = N;
      this.offscreen.height = N;
    }

    const img = this.offCtx.createImageData(N, N);
    const data = img.data;
    const { mask, heightfield, origin } = snap;

    for (let r = 1; r < N - 1; r++) {
      for (let col = 1; col < N - 1; col++) {
        const idx = r * N + col;
        if (!mask[idx]) continue;

        // Compute local surface gradient for interferometric specular shading
        const hL = heightfield[idx - 1];
        const hR = heightfield[idx + 1];
        const hU = heightfield[idx - N];
        const hD = heightfield[idx + N];
        const gx = (hR - hL) * 2.2;
        const gy = (hD - hU) * 2.2;
        const light = Math.max(0.25, Math.min(1.35, 0.78 - gx * 0.45 - gy * 0.45));
        const relief = Math.min(1, heightfield[idx] * 0.55);

        const isB = this.dualVoice && origin[idx] === 2;
        let cr: number, cg: number, cb: number;
        if (isB) {
          // Warm amber-gold outer halo for Voice B
          cr = Math.min(255, (215 + relief * 40) * light);
          cg = Math.min(255, (152 + relief * 65) * light);
          cb = Math.min(255, (78 + relief * 75) * light);
        } else {
          // Interferometric cyan-ice for Voice A
          cr = Math.min(255, (112 + relief * 130) * light);
          cg = Math.min(255, (218 + relief * 37) * light);
          cb = Math.min(255, (245 + relief * 10) * light);
        }

        // Shift odd rows by 0.5 px visually via slight x-dither
        const p = idx * 4;
        data[p] = cr;
        data[p + 1] = cg;
        data[p + 2] = cb;
        data[p + 3] = 255;
      }
    }
    this.offCtx.putImageData(img, 0, 0);
  }

  public draw() {
    const { width: W, height: H } = this.canvas;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, W, H);

    const cx = W * 0.5;
    const cy = H * 0.5;
    const maxR = Math.min(W, H) * 0.42;

    // 1. Optical cryomicroscopy reticle: 60° crystallographic axes & concentric rings
    ctx.save();
    ctx.strokeStyle = 'rgba(218, 234, 250, 0.08)';
    ctx.lineWidth = 1;
    for (let ring = 1; ring <= 4; ring++) {
      ctx.beginPath();
      ctx.arc(cx, cy, (maxR * ring) / 4, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (let k = 0; k < 6; k++) {
      const ang = (k * Math.PI) / 3;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(ang) * maxR * 1.06, cy + Math.sin(ang) * maxR * 1.06);
      ctx.stroke();
    }

    // 2. Draw syllable supersaturation rings
    for (const syl of this.syllables) {
      const r = Math.max(12, syl.progress * maxR * 0.88);
      ctx.strokeStyle = syl.voice === 'B' ? 'rgba(245, 185, 113, 0.24)' : 'rgba(124, 232, 255, 0.18)';
      ctx.setLineDash([3, 5]);
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 3. Draw crystal offscreen buffer scaled cleanly (preserving hex aspect ~0.866 vertical)
    if (this.snapshot) {
      const drawW = maxR * 2.08;
      const drawH = drawW * 0.8660254;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.shadowColor = 'rgba(124, 232, 255, 0.22)';
      ctx.shadowBlur = 18;
      ctx.drawImage(this.offscreen, cx - drawW / 2, cy - drawH / 2, drawW, drawH);
      ctx.shadowBlur = 0;
    }

    // 4. Polar Laser Sweep beam during playback
    if (this.laserAngle >= 0) {
      const ang = this.laserAngle - Math.PI / 2;
      const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, maxR * 1.05);
      grad.addColorStop(0, 'rgba(245, 185, 113, 0.95)');
      grad.addColorStop(0.7, 'rgba(245, 185, 113, 0.45)');
      grad.addColorStop(1, 'rgba(245, 185, 113, 0)');

      ctx.strokeStyle = grad;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(ang) * maxR * 1.05, cy + Math.sin(ang) * maxR * 1.05);
      ctx.stroke();

      // Swept sector glow
      ctx.fillStyle = 'rgba(245, 185, 113, 0.06)';
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, maxR * 1.02, ang - 0.18, ang);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }
}
