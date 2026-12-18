import type { CrystalGridSnapshot } from '../types';

export const RECORD_SIZE = 1024;
export const RECORD_SAMPLE_RATE = 8000;
const HEADER_BITS = 80; // 10 bytes: "CRYO" (4) + sampleRate u16 (2) + sampleCount u32 (4)
const ICE_THRESHOLD = 48;
const DELTA_MAX = 34;
const MU = 127.0;

let cachedSpiral: Int32Array | null = null;

/**
 * Deterministic outward square-spiral pixel indices from center (size/2, size/2).
 * Every pixel in [0, size*size) is visited once.
 */
export function buildSpiralOrder(size = RECORD_SIZE): Int32Array {
  if (size === RECORD_SIZE && cachedSpiral) return cachedSpiral;
  const total = size * size;
  const order = new Int32Array(total);
  let x = (size >> 1);
  let y = (size >> 1);
  let idx = 0;

  const push = (px: number, py: number) => {
    if (px >= 0 && px < size && py >= 0 && py < size && idx < total) {
      order[idx++] = py * size + px;
    }
  };

  push(x, y);
  let stepLen = 1;
  const dirs = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ];
  let d = 0;
  while (idx < total) {
    for (let rep = 0; rep < 2; rep++) {
      const [dx, dy] = dirs[d % 4];
      for (let s = 0; s < stepLen; s++) {
        x += dx;
        y += dy;
        push(x, y);
        if (idx >= total) break;
      }
      d++;
      if (idx >= total) break;
    }
    stepLen++;
  }
  if (size === RECORD_SIZE) cachedSpiral = order;
  return order;
}

/** Box-filter anti-aliased downsample to 8 kHz mono, peak-normalized to 0.95. */
export function downsampleTo8kHz(pcm: Float32Array, srcRate: number, targetRate = RECORD_SAMPLE_RATE): Float32Array {
  if (srcRate === targetRate) {
    const out = new Float32Array(pcm);
    normalizePeak(out, 0.95);
    return out;
  }
  const ratio = srcRate / targetRate;
  const outLen = Math.max(1, Math.floor(pcm.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(pcm.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = start; j < end; j++) sum += pcm[j];
    out[i] = sum / (end - start);
  }
  normalizePeak(out, 0.95);
  return out;
}

function normalizePeak(arr: Float32Array, target = 0.95) {
  let peak = 0;
  for (let i = 0; i < arr.length; i++) {
    const a = Math.abs(arr[i]);
    if (a > peak) peak = a;
  }
  if (peak > 1e-4) {
    const gain = target / peak;
    for (let i = 0; i < arr.length; i++) arr[i] *= gain;
  }
}

export function muLawEncode(x: number): number {
  const c = Math.max(-1, Math.min(1, x));
  const s = c < 0 ? -1 : 1;
  const mag = Math.log1p(MU * Math.abs(c)) / Math.log1p(MU);
  return Math.round(s * mag * DELTA_MAX);
}

export function muLawDecode(delta: number): number {
  const y = Math.max(-1, Math.min(1, delta / DELTA_MAX));
  const s = y < 0 ? -1 : 1;
  return s * (Math.pow(1 + MU, Math.abs(y)) - 1) / MU;
}

export interface EncodedIceResult {
  icePixelCount: number;
  encodedSamples: number;
  durationSec: number;
  capacitySec: number;
  spiralPoints: Array<{ x: number; y: number }>;
}

export interface DecodedIceRecord {
  pcm: Float32Array;
  sampleRate: number;
  durationSec: number;
  icePixelCount: number;
  spiralPoints: Array<{ x: number; y: number }>;
}

/**
 * Etch 8 kHz mu-law PCM into RGBA ImageData ice pixels (Clean Refraction Mode):
 * R = v - delta, G = v, B = v + delta, A = 255.
 */
export function encodeOpticalIceData(
  rgba: Uint8ClampedArray,
  size: number,
  pcm8k: Float32Array,
  sampleRate = RECORD_SAMPLE_RATE
): EncodedIceResult {
  const spiral = buildSpiralOrder(size);
  const iceIndices: number[] = [];
  for (let i = 0; i < spiral.length; i++) {
    const pidx = spiral[i];
    if (rgba[pidx * 4 + 1] >= ICE_THRESHOLD) {
      iceIndices.push(pidx);
    }
  }

  const maxSamples = Math.max(0, iceIndices.length - HEADER_BITS);
  const count = Math.min(pcm8k.length, maxSamples);

  // Build 10-byte header: "CRYO" + u16 sampleRate + u32 sampleCount
  const hdr = new Uint8Array(10);
  hdr[0] = 0x43; hdr[1] = 0x52; hdr[2] = 0x59; hdr[3] = 0x4f;
  hdr[4] = sampleRate & 0xff;
  hdr[5] = (sampleRate >> 8) & 0xff;
  hdr[6] = count & 0xff;
  hdr[7] = (count >> 8) & 0xff;
  hdr[8] = (count >> 16) & 0xff;
  hdr[9] = (count >> 24) & 0xff;

  for (let b = 0; b < HEADER_BITS; b++) {
    const pidx = iceIndices[b];
    const off = pidx * 4;
    const v = Math.max(84, Math.min(218, rgba[off + 1]));
    const bit = (hdr[b >> 3] >> (b & 7)) & 1;
    const delta = bit ? 16 : -16;
    rgba[off] = v - delta;
    rgba[off + 1] = v;
    rgba[off + 2] = v + delta;
    rgba[off + 3] = 255;
  }

  const spiralPoints: Array<{ x: number; y: number }> = [];
  const stride = Math.max(1, Math.floor(count / 120));

  for (let i = 0; i < count; i++) {
    const pidx = iceIndices[HEADER_BITS + i];
    const off = pidx * 4;
    const v = Math.max(84, Math.min(218, rgba[off + 1]));
    const delta = muLawEncode(pcm8k[i]);
    rgba[off] = v - delta;
    rgba[off + 1] = v;
    rgba[off + 2] = v + delta;
    rgba[off + 3] = 255;

    if (i % stride === 0) {
      spiralPoints.push({ x: (pidx % size) / size, y: Math.floor(pidx / size) / size });
    }
  }

  return {
    icePixelCount: iceIndices.length,
    encodedSamples: count,
    durationSec: count / sampleRate,
    capacitySec: maxSamples / sampleRate,
    spiralPoints,
  };
}

/** Decode Optical Ice Record audio directly from RGBA ImageData pixels. */
export function decodeOpticalIceData(rgba: Uint8ClampedArray, size: number): DecodedIceRecord {
  const spiral = buildSpiralOrder(size);
  const iceIndices: number[] = [];
  for (let i = 0; i < spiral.length; i++) {
    const pidx = spiral[i];
    if (rgba[pidx * 4 + 1] >= ICE_THRESHOLD) {
      iceIndices.push(pidx);
    }
  }
  if (iceIndices.length < HEADER_BITS) {
    throw new Error('Not enough ice pixels to contain an Optical Ice Record header.');
  }

  const hdr = new Uint8Array(10);
  for (let b = 0; b < HEADER_BITS; b++) {
    const off = iceIndices[b] * 4;
    const bit = rgba[off + 2] > rgba[off] ? 1 : 0;
    hdr[b >> 3] |= bit << (b & 7);
  }
  if (hdr[0] !== 0x43 || hdr[1] !== 0x52 || hdr[2] !== 0x59 || hdr[3] !== 0x4f) {
    throw new Error('Invalid Optical Ice Record PNG (missing CRYO header — was it recompressed as JPEG?).');
  }

  const sampleRate = hdr[4] | (hdr[5] << 8);
  const count = (hdr[6] | (hdr[7] << 8) | (hdr[8] << 16) | (hdr[9] << 24)) >>> 0;
  const avail = iceIndices.length - HEADER_BITS;
  const safeCount = Math.min(count, avail);

  const pcm = new Float32Array(safeCount);
  const spiralPoints: Array<{ x: number; y: number }> = [];
  const stride = Math.max(1, Math.floor(safeCount / 120));

  for (let i = 0; i < safeCount; i++) {
    const pidx = iceIndices[HEADER_BITS + i];
    const off = pidx * 4;
    const delta = Math.round((rgba[off + 2] - rgba[off]) * 0.5);
    pcm[i] = muLawDecode(delta);
    if (i % stride === 0) {
      spiralPoints.push({ x: (pidx % size) / size, y: Math.floor(pidx / size) / size });
    }
  }

  return {
    pcm,
    sampleRate,
    durationSec: safeCount / sampleRate,
    icePixelCount: iceIndices.length,
    spiralPoints,
  };
}

/**
 * Render a crystal snapshot onto a crisp 1024x1024 grayscale macro-glass canvas
 * and etch the real 8 kHz voice PCM into its ice pixels as a lossless PNG.
 */
export async function encodeCrystalToOpticalPNG(
  snap: CrystalGridSnapshot,
  pcm: Float32Array,
  srcSampleRate: number
): Promise<EncodedIceResult & { pngBlob: Blob }> {
  const N = snap.gridSize;
  const cSmall = document.createElement('canvas');
  cSmall.width = N * 2;
  cSmall.height = N * 2;
  const sCtx = cSmall.getContext('2d')!;
  const sImg = sCtx.createImageData(N * 2, N * 2);
  const sData = sImg.data;

  // Render clean grayscale macro-glass ice facets (v in [74, 230])
  for (let r = 1; r < N - 1; r++) {
    const xShift = r & 1 ? 1 : 0;
    const py = r * 2;
    for (let col = 1; col < N - 1; col++) {
      const idx = r * N + col;
      if (!snap.mask[idx]) continue;
      const gx = (snap.heightfield[idx + 1] - snap.heightfield[idx - 1]) * 2.5;
      const gy = (snap.heightfield[idx + N] - snap.heightfield[idx - N]) * 2.5;
      const light = Math.max(0.35, Math.min(1.3, 0.85 - gx * 0.45 - gy * 0.45));
      const relief = Math.min(1, snap.heightfield[idx] * 0.55);
      const isEdge = !snap.mask[idx - 1] || !snap.mask[idx + 1] || !snap.mask[idx - N] || !snap.mask[idx + N];
      const v = Math.max(78, Math.min(228, Math.round((118 + relief * 82 + (isEdge ? 24 : 0)) * light)));

      const px = col * 2 + xShift;
      if (px + 1 >= N * 2 || py + 1 >= N * 2) continue;
      for (let dy = 0; dy < 2; dy++) {
        const rb = (py + dy) * N * 2;
        for (let dx = 0; dx < 2; dx++) {
          const p = (rb + px + dx) * 4;
          sData[p] = v;
          sData[p + 1] = v;
          sData[p + 2] = v;
          sData[p + 3] = 255;
        }
      }
    }
  }
  sCtx.putImageData(sImg, 0, 0);

  const canvas = document.createElement('canvas');
  canvas.width = RECORD_SIZE;
  canvas.height = RECORD_SIZE;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#080b0f';
  ctx.fillRect(0, 0, RECORD_SIZE, RECORD_SIZE);
  const drawW = Math.round(RECORD_SIZE * 0.90);
  const drawH = Math.round(drawW * 0.8660254);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(cSmall, (RECORD_SIZE - drawW) >> 1, (RECORD_SIZE - drawH) >> 1, drawW, drawH);

  const imgData = ctx.getImageData(0, 0, RECORD_SIZE, RECORD_SIZE);
  const pcm8k = downsampleTo8kHz(pcm, srcSampleRate, RECORD_SAMPLE_RATE);
  const res = encodeOpticalIceData(imgData.data, RECORD_SIZE, pcm8k, RECORD_SAMPLE_RATE);
  ctx.putImageData(imgData, 0, 0);

  const pngBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG export failed'))), 'image/png');
  });
  return { ...res, pngBlob };
}

/** Decode an Optical Ice Record PNG Blob/File in the browser (100% offline-capable). */
export async function decodeOpticalIcePNG(blob: Blob): Promise<DecodedIceRecord & { imageUrl: string }> {
  const imageUrl = URL.createObjectURL(blob);
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Failed to load PNG image'));
    el.src = imageUrl;
  });

  const canvas = document.createElement('canvas');
  canvas.width = RECORD_SIZE;
  canvas.height = RECORD_SIZE;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0, RECORD_SIZE, RECORD_SIZE);
  const imgData = ctx.getImageData(0, 0, RECORD_SIZE, RECORD_SIZE);
  const decoded = decodeOpticalIceData(imgData.data, RECORD_SIZE);
  return { ...decoded, imageUrl };
}
