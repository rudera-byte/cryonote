import assert from 'node:assert/strict';
import { decodeOpticalIceData, encodeOpticalIceData } from '../web/src/audio/opticalIceRecord.ts';

const SIZE = 256;
const rgba = new Uint8ClampedArray(SIZE * SIZE * 4);
// Fill a synthetic hexagonal crystal mask with ~32,000 ice pixels (grayscale 150)
const mid = SIZE >> 1;
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    const dx = x - mid;
    const dy = y - mid;
    const r = Math.hypot(dx, dy);
    const p = (y * SIZE + x) * 4;
    if (r < 105) {
      rgba[p] = 150;
      rgba[p + 1] = 150;
      rgba[p + 2] = 150;
      rgba[p + 3] = 255;
    } else {
      rgba[p] = 8;
      rgba[p + 1] = 11;
      rgba[p + 2] = 15;
      rgba[p + 3] = 255;
    }
  }
}

// 3-second speech-band test signal @ 8 kHz (24,000 samples)
const SR = 8000;
const COUNT = 24000;
const src = new Float32Array(COUNT);
for (let i = 0; i < COUNT; i++) {
  const t = i / SR;
  src[i] = 0.55 * Math.sin(2 * Math.PI * 420 * t) + 0.35 * Math.sin(2 * Math.PI * 1180 * t);
}

const enc = encodeOpticalIceData(rgba, SIZE, src, SR);
assert.equal(enc.encodedSamples, COUNT, 'Expected all 24000 samples encoded');

const dec = decodeOpticalIceData(rgba, SIZE);
assert.equal(dec.sampleRate, SR);
assert.equal(dec.pcm.length, COUNT);

let sigPow = 0;
let errPow = 0;
for (let i = 0; i < COUNT; i++) {
  sigPow += src[i] * src[i];
  const d = src[i] - dec.pcm[i];
  errPow += d * d;
}
const snrDb = 10 * Math.log10(sigPow / Math.max(1e-12, errPow));
assert.ok(snrDb > 28.0, `Expected SNR > 28 dB, got ${snrDb.toFixed(2)} dB`);
console.log(`PASS Optical Ice Record round-trip: samples=${COUNT}, icePixels=${enc.icePixelCount}, SNR=${snrDb.toFixed(2)} dB`);
