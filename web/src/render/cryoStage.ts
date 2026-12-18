import { addEyelet, dilateMask } from '../export/ornamentExport';
import type { CrystalGridSnapshot, SyllableMarker } from '../types';

export type StageViewMode = '2d' | '3d';

export function extractRadialProfile(snap: CrystalGridSnapshot, bins = 72): Float32Array {
  const N = snap.gridSize;
  const mid = (N / 2) | 0;
  const maxHalf = Math.max(1, mid - 4);
  const profile = new Float32Array(bins);
  const { mask } = snap;

  for (let r = 1; r < N - 1; r++) {
    for (let col = 1; col < N - 1; col++) {
      if (!mask[r * N + col]) continue;
      const dx = col - mid + ((r & 1) ? 0.5 : 0) - ((mid & 1) ? 0.5 : 0);
      const dy = (r - mid) * 0.8660254;
      const dist = Math.hypot(dx, dy) / maxHalf;
      let ang = Math.atan2(dy, dx) + Math.PI / 2;
      if (ang < 0) ang += Math.PI * 2;
      if (ang >= Math.PI * 2) ang -= Math.PI * 2;
      const bin = Math.min(bins - 1, Math.floor((ang / (Math.PI * 2)) * bins));
      if (dist > profile[bin]) profile[bin] = dist;
    }
  }
  return profile;
}

export class CryoStageRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private offscreen: HTMLCanvasElement;
  private offCtx: CanvasRenderingContext2D;
  private reliefOffscreen: HTMLCanvasElement;
  private reliefCtx: CanvasRenderingContext2D;
  private snapshot: CrystalGridSnapshot | null = null;
  private syllables: SyllableMarker[] = [];
  private radialProfile: Float32Array = new Float32Array(72);
  private laserAngle = -1; // -1 when idle, 0..2*PI when sweeping
  private dualVoice = false;
  private viewMode: StageViewMode = '2d';
  private reliefDirty = true;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unsupported');
    this.ctx = ctx;

    this.offscreen = document.createElement('canvas');
    const octx = this.offscreen.getContext('2d');
    if (!octx) throw new Error('Offscreen 2D unsupported');
    this.offCtx = octx;

    this.reliefOffscreen = document.createElement('canvas');
    const rctx = this.reliefOffscreen.getContext('2d');
    if (!rctx) throw new Error('Relief 2D unsupported');
    this.reliefCtx = rctx;
  }

  public setSnapshot(snap: CrystalGridSnapshot, syllables: SyllableMarker[], dualVoice: boolean) {
    this.snapshot = snap;
    this.syllables = syllables;
    this.dualVoice = dualVoice;
    this.radialProfile = extractRadialProfile(snap, 72);
    this.reliefDirty = true;
    this.rasterizeCrystal();
    if (this.viewMode === '3d') {
      this.rasterizeRelief();
    }
    this.draw();
  }

  public setViewMode(mode: StageViewMode) {
    this.viewMode = mode;
    if (mode === '3d' && this.reliefDirty && this.snapshot) {
      this.rasterizeRelief();
    }
    this.draw();
  }

  public getViewMode(): StageViewMode {
    return this.viewMode;
  }

  public getContourAtAngle(rad: number): number {
    const bins = this.radialProfile.length;
    if (!bins) return 0;
    const norm = ((rad % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const idx = Math.min(bins - 1, Math.floor((norm / (Math.PI * 2)) * bins));
    return this.radialProfile[idx];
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

  /**
   * True odd-r subpixel hexagonal rasterization (2*N x 2*N) with cross-polarized
   * birefringent ice shading so 60-degree D6 facets align cleanly with zero odd-row shear.
   */
  private rasterizeCrystal() {
    const snap = this.snapshot;
    if (!snap) return;
    const N = snap.gridSize;
    const W = N * 2;
    if (this.offscreen.width !== W || this.offscreen.height !== W) {
      this.offscreen.width = W;
      this.offscreen.height = W;
    }

    const img = this.offCtx.createImageData(W, W);
    const data = img.data;
    const { mask, heightfield, origin } = snap;

    for (let r = 1; r < N - 1; r++) {
      const xShift = (r & 1) ? 1 : 0; // Exact 0.5-cell odd-row hex offset in 2x subpixel space
      const py = r * 2;
      for (let col = 1; col < N - 1; col++) {
        const idx = r * N + col;
        if (!mask[idx]) continue;

        const hL = heightfield[idx - 1];
        const hR = heightfield[idx + 1];
        const hU = heightfield[idx - N];
        const hD = heightfield[idx + N];
        const gx = (hR - hL) * 2.5;
        const gy = (hD - hU) * 2.5;
        const light = Math.max(0.28, Math.min(1.42, 0.80 - gx * 0.48 - gy * 0.48));
        const relief = Math.min(1, heightfield[idx] * 0.58);
        const isEdge = !mask[idx - 1] || !mask[idx + 1] || !mask[idx - N] || !mask[idx + N];

        const isB = this.dualVoice && origin[idx] === 2;
        let cr: number, cg: number, cb: number;
        if (isB) {
          // Warm amber-gold outer halo -> champagne specular crests
          cr = Math.min(255, (210 + relief * 45 + (isEdge ? 25 : 0)) * light);
          cg = Math.min(255, (148 + relief * 78 + (isEdge ? 18 : 0)) * light);
          cb = Math.min(255, (72 + relief * 90) * light);
        } else {
          // Cross-polarized optical-blue troughs -> cyan-ice -> silver-white ridges
          cr = Math.min(255, (86 + relief * 155 + (isEdge ? 32 : 0)) * light);
          cg = Math.min(255, (198 + relief * 57 + (isEdge ? 22 : 0)) * light);
          cb = Math.min(255, (242 + relief * 13) * light);
        }

        const px = col * 2 + xShift;
        if (px + 1 >= W || py + 1 >= W) continue;
        for (let dy = 0; dy < 2; dy++) {
          const rowBase = (py + dy) * W;
          for (let dx = 0; dx < 2; dx++) {
            const p = (rowBase + px + dx) * 4;
            data[p] = cr;
            data[p + 1] = cg;
            data[p + 2] = cb;
            data[p + 3] = 255;
          }
        }
      }
    }
    this.offCtx.putImageData(img, 0, 0);
  }

  /**
   * Render an isometric tilted 3D Ornament Relief preview showing the 2-cell
   * dilated print-safe silhouette, extruded relief layers, and hanging eyelet.
   */
  private rasterizeRelief() {
    const snap = this.snapshot;
    if (!snap) return;
    const N = snap.gridSize;
    const W = N * 2;
    if (this.reliefOffscreen.width !== W || this.reliefOffscreen.height !== W) {
      this.reliefOffscreen.width = W;
      this.reliefOffscreen.height = W;
    }

    const dilated = dilateMask(snap.mask, N, 2);
    const { solid } = addEyelet(dilated, N);
    const ctx = this.reliefCtx;
    ctx.clearRect(0, 0, W, W);

    const img = ctx.createImageData(W, W);
    const data = img.data;
    const tiltY = 0.68;
    const centerY = W * 0.5;

    // Paint stacked extrusion slices from bottom (baseplate) to top
    const layers = 8;
    for (let layer = 0; layer < layers; layer++) {
      const zFrac = layer / (layers - 1);
      const yLift = Math.round(zFrac * 14);
      const isTop = layer === layers - 1;
      for (let r = 2; r < N - 2; r++) {
        const xShift = (r & 1) ? 1 : 0;
        const basePy = Math.round((r * 2 - centerY) * tiltY + centerY) - yLift;
        if (basePy < 0 || basePy + 1 >= W) continue;
        for (let col = 2; col < N - 2; col++) {
          const idx = r * N + col;
          if (!solid[idx]) continue;
          const h = snap.heightfield[idx];
          if (!isTop && zFrac > 0.45 && !snap.mask[idx]) continue;
          if (isTop && h < 0.2 && !snap.mask[idx]) continue;

          const px = col * 2 + xShift;
          if (px + 1 >= W) continue;
          const isB = this.dualVoice && snap.origin[idx] === 2;
          const shade = 0.45 + zFrac * 0.55;
          const cr = isB ? Math.round(240 * shade) : Math.round((isTop ? 160 : 88) * shade);
          const cg = isB ? Math.round(180 * shade) : Math.round((isTop ? 236 : 165) * shade);
          const cb = isB ? Math.round(105 * shade) : Math.round((isTop ? 255 : 210) * shade);

          for (let dy = 0; dy < 2; dy++) {
            const rb = (basePy + dy) * W;
            for (let dx = 0; dx < 2; dx++) {
              const p = (rb + px + dx) * 4;
              data[p] = cr;
              data[p + 1] = cg;
              data[p + 2] = cb;
              data[p + 3] = 255;
            }
          }
        }
      }
    }
    ctx.putImageData(img, 0, 0);
    this.reliefDirty = false;
  }

  public draw() {
    const { width: W, height: H } = this.canvas;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, W, H);

    const cx = W * 0.5;
    const cy = H * 0.5;
    const maxR = Math.min(W, H) * 0.41;

    ctx.save();

    if (this.viewMode === '2d') {
      // 1. Optical cryomicroscopy reticle: 60° crystallographic axes & concentric rings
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

      // 2. Polar Energy Oscilloscope outer ring (actual r(theta) dendritic envelope)
      if (this.snapshot) {
        const bins = this.radialProfile.length;
        ctx.strokeStyle = 'rgba(124, 232, 255, 0.24)';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        for (let i = 0; i <= bins; i++) {
          const idx = i % bins;
          const ang = (idx / bins) * Math.PI * 2 - Math.PI / 2;
          const rEnv = maxR * (0.94 + this.radialProfile[idx] * 0.12);
          const x = cx + Math.cos(ang) * rEnv;
          const y = cy + Math.sin(ang) * rEnv;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }

      // 3. Draw syllable supersaturation rings + crisp monospace callout ticks
      ctx.font = '10px "IBM Plex Mono", monospace';
      for (let i = 0; i < this.syllables.length; i++) {
        const syl = this.syllables[i];
        const r = Math.max(14, syl.progress * maxR * 0.86);
        const isB = syl.voice === 'B';
        ctx.strokeStyle = isB ? 'rgba(245, 185, 113, 0.26)' : 'rgba(124, 232, 255, 0.19)';
        ctx.setLineDash([3, 5]);
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        // Callout tick on upper-right quadrant (-35° + staggered offset)
        const tickAng = -0.58 + i * 0.18;
        const x0 = cx + Math.cos(tickAng) * r;
        const y0 = cy + Math.sin(tickAng) * r;
        const x1 = cx + Math.cos(tickAng) * (maxR * 1.07);
        const y1 = cy + Math.sin(tickAng) * (maxR * 1.07);
        ctx.strokeStyle = isB ? 'rgba(245, 185, 113, 0.45)' : 'rgba(124, 232, 255, 0.35)';
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
        ctx.fillStyle = isB ? '#f5b971' : '#9beeff';
        ctx.fillText(syl.label, x1 + 5, y1 + 3);
      }

      // 4. Draw crystal offscreen buffer scaled cleanly (preserving hex aspect 0.866 vertical)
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

      // 5. Polar Laser Sweep beam during playback
      if (this.laserAngle >= 0) {
        const ang = this.laserAngle - Math.PI / 2;
        const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, maxR * 1.06);
        grad.addColorStop(0, 'rgba(245, 185, 113, 0.95)');
        grad.addColorStop(0.7, 'rgba(245, 185, 113, 0.45)');
        grad.addColorStop(1, 'rgba(245, 185, 113, 0)');

        ctx.strokeStyle = grad;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(ang) * maxR * 1.06, cy + Math.sin(ang) * maxR * 1.06);
        ctx.stroke();

        ctx.fillStyle = 'rgba(245, 185, 113, 0.06)';
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, maxR * 1.02, ang - 0.18, ang);
        ctx.closePath();
        ctx.fill();
      }
    } else {
      // 3D Ornament Relief Preview
      ctx.strokeStyle = 'rgba(218, 234, 250, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(cx, cy + maxR * 0.06, maxR * 1.04, maxR * 0.68, 0, 0, Math.PI * 2);
      ctx.stroke();

      if (this.snapshot) {
        const drawW = maxR * 2.1;
        const drawH = drawW * 0.8660254;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.shadowColor = 'rgba(124, 232, 255, 0.25)';
        ctx.shadowBlur = 22;
        ctx.drawImage(this.reliefOffscreen, cx - drawW / 2, cy - drawH / 2, drawW, drawH);
        ctx.shadowBlur = 0;
      }

      ctx.font = '11px "IBM Plex Mono", monospace';
      ctx.fillStyle = '#8ea1b5';
      ctx.textAlign = 'center';
      ctx.fillText('2.5D EXTRUDED ORNAMENT · 2-CELL WALL CLAMP + HANGING EYELET', cx, cy + maxR * 0.94);
    }

    ctx.restore();
  }
}
