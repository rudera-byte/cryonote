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
 * Every pixel in [0, size*size) is visited exactly once.
 */
export function buildSpiralOrder(size = RECORD_SIZE): Int32Array {
  if (size === RECORD_SIZE && cachedSpiral) return cachedSpiral;
  const total = size * size;
  const order = new Int32Array(total);
  let x = size >> 1;
  let y = size >> 1;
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

/** Anti-aliased box-filter downsample to 8 kHz mono with safe RMS-guarded normalization. */
export function downsampleTo8kHz(pcm: Float32Array, srcRate: number, targetRate = RECORD_SAMPLE_RATE): Float32Array {
  if (srcRate === targetRate) {
    const out = new Float32Array(pcm);
    normalizeSafe(out, 0.95);
    return out;
  }
  const ratio = srcRate / targetRate;
  const outLen = Math.max(1, Math.floor(pcm.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const fStart = i * ratio;
    const fEnd = Math.min(pcm.length, fStart + ratio);
    const iStart = Math.floor(fStart);
    const iEnd = Math.min(pcm.length - 1, Math.floor(fEnd));
    let sum = 0;
    let wSum = 0;
    for (let j = iStart; j <= iEnd; j++) {
      const w = Math.min(fEnd, j + 1) - Math.max(fStart, j);
      if (w > 0) {
        sum += pcm[j] * w;
        wSum += w;
      }
    }
    out[i] = wSum > 0 ? sum / wSum : 0;
  }
  normalizeSafe(out, 0.95);
  return out;
}

function normalizeSafe(arr: Float32Array, target = 0.95) {
  let peak = 0;
  for (let i = 0; i < arr.length; i++) {
    const a = Math.abs(arr[i]);
    if (a > peak) peak = a;
  }
  if (peak > 1e-4) {
    const gain = Math.min(8.0, target / peak);
    for (let i = 0; i < arr.length; i++) {
      arr[i] = Math.max(-1, Math.min(1, arr[i] * gain));
    }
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
  return (s * (Math.pow(1 + MU, Math.abs(y)) - 1)) / MU;
}

export interface EncodedIceResult {
  icePixelCount: number;
  encodedSamples: number;
  totalInputSamples: number;
  truncated: boolean;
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
  const truncated = pcm8k.length > maxSamples;

  // Build 10-byte header: "CRYO" + u16 sampleRate + u32 sampleCount
  const hdr = new Uint8Array(10);
  hdr[0] = 0x43;
  hdr[1] = 0x52;
  hdr[2] = 0x59;
  hdr[3] = 0x4f;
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
    totalInputSamples: pcm8k.length,
    truncated,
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
  if (sampleRate < 4000 || sampleRate > 48000) {
    throw new Error(`Invalid Optical Ice Record sample rate (${sampleRate} Hz).`);
  }
  const avail = iceIndices.length - HEADER_BITS;
  const safeCount = Math.min(count, avail);
  if (safeCount <= 0) {
    throw new Error('Optical Ice Record PNG contains zero audio samples.');
  }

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
 * Render a crystal snapshot onto a 1024x1024 grayscale macro-glass canvas,
 * auto-cropping and uniformly zooming its bounding box to fill ~86% of the frame
 * so even compact plates hold 10–30+ seconds of 8 kHz voice with ZERO truncation.
 */
export async function encodeCrystalToOpticalPNG(
  snap: CrystalGridSnapshot,
  pcm: Float32Array,
  srcSampleRate: number
): Promise<EncodedIceResult & { pngBlob: Blob }> {
  const N = snap.gridSize;

  // Find tight crystal bounding box
  let minR = N,
    maxR = 0,
    minC = N,
    maxC = 0;
  for (let r = 1; r < N - 1; r++) {
    for (let col = 1; col < N - 1; col++) {
      if (snap.mask[r * N + col]) {
        if (r < minR) minR = r;
        if (r > maxR) maxR = r;
        if (col < minC) minC = col;
        if (col > maxC) maxC = col;
      }
    }
  }
  if (minR > maxR || minC > maxC) {
    minR = 0; maxR = N - 1; minC = 0; maxC = N - 1;
  }

  const cSmall = document.createElement('canvas');
  cSmall.width = N * 2;
  cSmall.height = N * 2;
  const sCtx = cSmall.getContext('2d')!;
  const sImg = sCtx.createImageData(N * 2, N * 2);
  const sData = sImg.data;

  // Render clean grayscale macro-glass ice facets (v in [84, 218])
  for (let r = 1; r < N - 1; r++) {
    const xShift = r & 1 ? 1 : 0;
    const py = r * 2;
    for (let col = 1; col < N - 1; col++) {
      const idx = r * N + col;
      if (!snap.mask[idx]) continue;
      const gx = (snap.heightfield[idx + 1] - snap.heightfield[idx - 1]) * 2.5;
      const gy = (snap.heightfield[idx + N] - snap.heightfield[idx - N]) * 2.5;
      const light = Math.max(0.4, Math.min(1.25, 0.85 - gx * 0.45 - gy * 0.45));
      const relief = Math.min(1, snap.heightfield[idx] * 0.55);
      const isEdge = !snap.mask[idx - 1] || !snap.mask[idx + 1] || !snap.mask[idx - N] || !snap.mask[idx + N];
      const v = Math.max(88, Math.min(216, Math.round((122 + relief * 76 + (isEdge ? 20 : 0)) * light)));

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

  // Auto-crop and uniformly scale crystal to fill ~86% of 1024x1024
  const padCells = 3;
  const srcX = Math.max(0, (minC - padCells) * 2);
  const srcY = Math.max(0, (minR - padCells) * 2);
  const srcW = Math.min(N * 2 - srcX, (maxC - minC + 1 + padCells * 2) * 2);
  const srcH = Math.min(N * 2 - srcY, (maxR - minR + 1 + padCells * 2) * 2);
  const physH = srcH * 0.8660254;
  const scale = (RECORD_SIZE * 0.86) / Math.max(1, Math.max(srcW, physH));
  const drawW = Math.round(srcW * scale);
  const drawH = Math.round(physH * scale);

  const canvas = document.createElement('canvas');
  canvas.width = RECORD_SIZE;
  canvas.height = RECORD_SIZE;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#080b0f';
  ctx.fillRect(0, 0, RECORD_SIZE, RECORD_SIZE);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(cSmall, srcX, srcY, srcW, srcH, (RECORD_SIZE - drawW) >> 1, (RECORD_SIZE - drawH) >> 1, drawW, drawH);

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
export async function decodeOpticalIcePNG(blob: Blob, revokeUrlAfter = false): Promise<DecodedIceRecord & { imageUrl: string }> {
  const imageUrl = URL.createObjectURL(blob);
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => {
      URL.revokeObjectURL(imageUrl);
      reject(new Error('Failed to load PNG image'));
    };
    el.src = imageUrl;
  });

  if (img.naturalWidth !== RECORD_SIZE || img.naturalHeight !== RECORD_SIZE) {
    URL.revokeObjectURL(imageUrl);
    throw new Error(`Expected ${RECORD_SIZE}x${RECORD_SIZE} lossless PNG, got ${img.naturalWidth}x${img.naturalHeight}.`);
  }

  const canvas = document.createElement('canvas');
  canvas.width = RECORD_SIZE;
  canvas.height = RECORD_SIZE;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, 0, 0, RECORD_SIZE, RECORD_SIZE);
  const imgData = ctx.getImageData(0, 0, RECORD_SIZE, RECORD_SIZE);
  let decoded: DecodedIceRecord;
  try {
    decoded = decodeOpticalIceData(imgData.data, RECORD_SIZE);
  } catch (err) {
    URL.revokeObjectURL(imageUrl);
    throw err;
  }
  if (revokeUrlAfter) {
    URL.revokeObjectURL(imageUrl);
  }
  return { ...decoded, imageUrl };
}
