import type { CrystalMetrics, SimParams, VoiceFrame } from '../types';

interface WorkerRequest {
  type: 'start';
  params: SimParams;
  frames: VoiceFrame[];
  dualVoice: boolean;
  splitRatio: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function sampleVoice(curve: VoiceFrame[], progress: number): VoiceFrame {
  if (!curve.length) {
    return { energy: 0.5, sharpness: 0.5, warmth: 0.5, pause: 0, pitch_drop: 0, hiss: 0.05 };
  }
  if (curve.length === 1) return curve[0];
  const pos = clamp(progress, 0, 1) * (curve.length - 1);
  const i0 = Math.floor(pos);
  const i1 = Math.min(i0 + 1, curve.length - 1);
  const t = pos - i0;
  const lerp = (a: number, b: number) => a + (b - a) * t;
  return {
    energy: lerp(curve[i0].energy, curve[i1].energy),
    sharpness: lerp(curve[i0].sharpness, curve[i1].sharpness),
    warmth: lerp(curve[i0].warmth, curve[i1].warmth),
    pause: lerp(curve[i0].pause, curve[i1].pause),
    pitch_drop: lerp(curve[i0].pitch_drop, curve[i1].pitch_drop),
    hiss: lerp(curve[i0].hiss, curve[i1].hiss),
  };
}

function classifyMorphology(branchingIndex: number, radiusRatio: number, meanRho: number, meanBeta: number): string {
  if (branchingIndex < 20 && meanBeta > 2.0) return 'Faceted Plate';
  if (branchingIndex < 32 && meanRho < 0.48) return 'Sectored Plate';
  if (branchingIndex < 48) return 'Stellar Plate';
  if (radiusRatio > 0.55 && branchingIndex >= 62) return 'Fernlike Stellar Dendrite';
  return 'Radiating Dendrite';
}

function fastHash(a: Uint8Array, params: SimParams): string {
  let h = 2166136261 >>> 0;
  const sig = `${params.gridSize}:${params.steps}:${params.rho.toFixed(3)}:${params.beta.toFixed(3)}`;
  for (let i = 0; i < sig.length; i++) {
    h ^= sig.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  for (let i = 0; i < a.length; i += 7) {
    if (a[i]) {
      h ^= i & 0xff;
      h = Math.imul(h, 16777619);
    }
  }
  return (h >>> 0).toString(16).padStart(8, '0') + (a.length >>> 0).toString(16).padStart(8, '0');
}

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  if (ev.data.type !== 'start') return;
  const { params, frames, dualVoice, splitRatio } = ev.data;
  const N = params.gridSize;
  const total = N * N;
  const mid = (N / 2) | 0;

  const a = new Uint8Array(total);
  const origin = new Uint8Array(total);
  const birth = new Uint8Array(total);
  let d = new Float32Array(total).fill(params.rho);
  let dNext = new Float32Array(total).fill(params.rho);
  const b = new Float32Array(total);
  const c = new Float32Array(total);

  const seed = mid * N + mid;
  a[seed] = 1;
  origin[seed] = 1;
  birth[seed] = 1;
  c[seed] = 1.0;
  d[seed] = 0;
  dNext[seed] = 0;

  let minR = mid,
    maxR = mid,
    minC = mid,
    maxC = mid;
  let frozenCount = 1;
  let rhoSum = 0;
  let betaSum = 0;
  let rng = 0x9e3779b9 >>> 0;

  const maxHalf = mid - 4;
  const pad = 28;
  let attachList = new Int32Array(16384);
  const nb = new Int32Array(6);

  const fillNeighbors = (r: number, col: number) => {
    if ((r & 1) === 0) {
      nb[0] = r * N + (col - 1);
      nb[1] = r * N + (col + 1);
      nb[2] = (r - 1) * N + (col - 1);
      nb[3] = (r - 1) * N + col;
      nb[4] = (r + 1) * N + (col - 1);
      nb[5] = (r + 1) * N + col;
    } else {
      nb[0] = r * N + (col - 1);
      nb[1] = r * N + (col + 1);
      nb[2] = (r - 1) * N + col;
      nb[3] = (r - 1) * N + (col + 1);
      nb[4] = (r + 1) * N + col;
      nb[5] = (r + 1) * N + (col + 1);
    }
  };

  const emitSnapshot = (step: number, done: boolean) => {
    let perimeter = 0;
    let maxPhysR = 0;
    for (let r = Math.max(1, minR); r <= Math.min(N - 2, maxR); r++) {
      for (let col = Math.max(1, minC); col <= Math.min(N - 2, maxC); col++) {
        const idx = r * N + col;
        if (!a[idx]) continue;
        fillNeighbors(r, col);
        for (let k = 0; k < 6; k++) {
          if (!a[nb[k]]) perimeter++;
        }
        const dx = col - mid + ((r & 1) ? 0.5 : 0) - ((mid & 1) ? 0.5 : 0);
        const dy = (r - mid) * 0.8660254;
        const dist = Math.hypot(dx, dy);
        if (dist > maxPhysR) maxPhysR = dist;
      }
    }
    const radiusRatio = Math.min(1, maxPhysR / maxHalf);
    const branchingIndex = (perimeter * perimeter) / (4 * Math.PI * Math.max(1, frozenCount));
    const meanRho = rhoSum / Math.max(1, step);
    const meanBeta = betaSum / Math.max(1, step);
    const morphologyClass = classifyMorphology(branchingIndex, radiusRatio, meanRho, meanBeta);

    // Real 6-fold D6 rotational symmetry check via odd-r offset -> cube coords -> 60 deg rotation
    let symMatches = 0;
    let symTotal = 0;
    for (let r = Math.max(1, minR); r <= Math.min(N - 2, maxR); r++) {
      for (let col = Math.max(1, minC); col <= Math.min(N - 2, maxC); col++) {
        if (!a[r * N + col]) continue;
        const dr = r - mid;
        const dc = col - mid;
        const q = (mid & 1) === 0 ? dc - ((dr - (dr & 1)) >> 1) : dc - ((dr + (dr & 1)) >> 1);
        const rAx = dr;
        const sAx = -q - rAx;
        const rq = -rAx;
        const rr = -sAx;
        const rOut = mid + rr;
        const cOut = (mid & 1) === 0 ? mid + rq + ((rr - (rr & 1)) >> 1) : mid + rq + ((rr + (rr & 1)) >> 1);
        symTotal++;
        if (rOut >= 0 && rOut < N && cOut >= 0 && cOut < N && a[rOut * N + cOut]) {
          symMatches++;
        }
      }
    }
    const symmetryScore = symTotal > 0 ? symMatches / symTotal : 1.0;

    const metrics: CrystalMetrics = {
      frozenCount,
      radiusRatio,
      branchingIndex,
      symmetryScore,
      morphologyClass,
      step,
      totalSteps: params.steps,
      done,
      crystalHash: fastHash(a, params),
    };

    const maskCopy = new Uint8Array(a);
    const heightCopy = new Float32Array(c);
    const originCopy = new Uint8Array(origin);
    const birthCopy = new Uint8Array(birth);

    // Normalize birth channel to full 1..255 range so GPU bloom fills 0 -> 1 cleanly
    let maxBirth = 1;
    for (let i = 0; i < total; i++) {
      if (birthCopy[i] > maxBirth) maxBirth = birthCopy[i];
    }
    if (maxBirth > 1 && maxBirth < 255) {
      const scale = 255 / maxBirth;
      for (let i = 0; i < total; i++) {
        if (maskCopy[i]) {
          birthCopy[i] = Math.max(1, Math.min(255, Math.round(birthCopy[i] * scale)));
        }
      }
    }

    if (dualVoice) {
      const splitByte = Math.max(1, Math.min(254, Math.round(splitRatio * 255)));
      for (let i = 0; i < total; i++) {
        if (maskCopy[i]) {
          originCopy[i] = birthCopy[i] >= splitByte ? 2 : 1;
        }
      }
    }

    (self as unknown as Worker).postMessage(
      {
        type: 'frame',
        gridSize: N,
        mask: maskCopy,
        heightfield: heightCopy,
        origin: originCopy,
        birth: birthCopy,
        metrics,
      },
      [maskCopy.buffer, heightCopy.buffer, originCopy.buffer, birthCopy.buffer]
    );
  };

  for (let step = 1; step <= params.steps; step++) {
    const progress = step / params.steps;
    const vf = sampleVoice(frames, progress);
    const curOrigin = dualVoice && progress >= splitRatio ? 2 : 1;

    const rhoT = clamp(params.rho + (vf.energy - 0.5) * 0.22 - vf.pause * 0.12, 0.34, 0.74);
    const betaT = clamp(params.beta - (vf.sharpness - 0.5) * 0.65, 1.05, 2.7);
    const kappaT = clamp(params.kappa + (vf.warmth - 0.5) * 0.025, 0.002, 0.09);
    const muT = clamp(params.mu + vf.pause * 0.06, 0.008, 0.16);
    const alphaT = clamp(params.alpha - vf.pitch_drop * 0.06, 0.04, 0.4);
    const sigmaT = clamp(params.sigma * (0.5 + vf.hiss * 2.0), 0, 0.0002);

    rhoSum += rhoT;
    betaSum += betaT;

    const r0 = Math.max(1, minR - pad);
    const r1 = Math.min(N - 2, maxR + pad);
    const c0 = Math.max(1, minC - pad);
    const c1 = Math.min(N - 2, maxC + pad);

    if (r0 > 1) for (let col = c0; col <= c1; col++) d[(r0 - 1) * N + col] = rhoT;
    if (r1 < N - 2) for (let col = c0; col <= c1; col++) d[(r1 + 1) * N + col] = rhoT;
    if (c0 > 1) for (let r = r0; r <= r1; r++) d[r * N + (c0 - 1)] = rhoT;
    if (c1 < N - 2) for (let r = r0; r <= r1; r++) d[r * N + (c1 + 1)] = rhoT;

    for (let r = r0; r <= r1; r++) {
      const rowOff = r * N;
      for (let col = c0; col <= c1; col++) {
        const idx = rowOff + col;
        if (a[idx]) {
          dNext[idx] = 0;
          continue;
        }
        fillNeighbors(r, col);
        const dx = d[idx];
        let sum = dx;
        for (let k = 0; k < 6; k++) {
          const nidx = nb[k];
          sum += a[nidx] ? dx : d[nidx];
        }
        dNext[idx] = sum / 7;
      }
    }

    const br0 = Math.max(1, minR - 2);
    const br1 = Math.min(N - 2, maxR + 2);
    const bc0 = Math.max(1, minC - 2);
    const bc1 = Math.min(N - 2, maxC + 2);

    let attachCount = 0;
    for (let r = br0; r <= br1; r++) {
      const rowOff = r * N;
      for (let col = bc0; col <= bc1; col++) {
        const idx = rowOff + col;
        if (a[idx]) continue;
        fillNeighbors(r, col);
        let nFrozen = 0;
        let nbDSum = 0;
        for (let k = 0; k < 6; k++) {
          const nidx = nb[k];
          if (a[nidx]) nFrozen++;
          else nbDSum += dNext[nidx];
        }
        if (nFrozen === 0) continue;

        const dv = dNext[idx];
        b[idx] += (1 - kappaT) * dv;
        c[idx] += kappaT * dv;
        dNext[idx] = 0;

        let doAttach = false;
        if (nFrozen === 1 || nFrozen === 2) {
          doAttach = b[idx] >= betaT;
        } else if (nFrozen === 3) {
          doAttach = b[idx] >= 1.0 || (nbDSum < params.theta && b[idx] >= alphaT);
        } else {
          doAttach = true;
        }

        if (doAttach) {
          if (attachCount >= attachList.length) {
            const grown = new Int32Array(attachList.length * 2);
            grown.set(attachList);
            attachList = grown;
          }
          attachList[attachCount++] = idx;
        } else {
          dNext[idx] += muT * b[idx] + params.gamma * c[idx];
          b[idx] *= 1 - muT;
          c[idx] *= 1 - params.gamma;
        }
      }
    }

    const birthByte = Math.max(1, Math.min(255, Math.ceil((step / params.steps) * 255)));
    for (let i = 0; i < attachCount; i++) {
      const idx = attachList[i];
      a[idx] = 1;
      origin[idx] = curOrigin;
      birth[idx] = birthByte;
      c[idx] += b[idx];
      b[idx] = 0;
      frozenCount++;
      const r = (idx / N) | 0;
      const col = idx % N;
      if (r < minR) minR = r;
      if (r > maxR) maxR = r;
      if (col < minC) minC = col;
      if (col > maxC) maxC = col;
    }

    if (sigmaT > 0) {
      for (let r = r0; r <= r1; r++) {
        const rowOff = r * N;
        for (let col = c0; col <= c1; col++) {
          const idx = rowOff + col;
          if (!a[idx]) {
            rng ^= rng << 13;
            rng ^= rng >>> 17;
            rng ^= rng << 5;
            dNext[idx] *= (rng & 1) !== 0 ? 1 + sigmaT : 1 - sigmaT;
          }
        }
      }
    }

    const tmp = d;
    d = dNext;
    dNext = tmp;

    const curRad = Math.max(mid - minR, maxR - mid, mid - minC, maxC - mid);
    if (curRad >= maxHalf - 2 || step === params.steps) {
      emitSnapshot(step, true);
      return;
    }
  }
};
