import type { SyllableMarker, VoiceFrame, VoiceProfile } from '../types';

function encodeWavFromFloat32(samples: Float32Array, sampleRate: number): string {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  let off = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    off += 2;
  }
  const blob = new Blob([buffer], { type: 'audio/wav' });
  return URL.createObjectURL(blob);
}

/** Synthesize a crystalline vocal-contour audio track from VoiceFrames so presets are audibly playable. */
function synthesizeContourAudio(frames: VoiceFrame[], durationSec: number, splitRatio = 1): string {
  const sr = 22050;
  const total = Math.floor(sr * durationSec);
  const out = new Float32Array(total);
  let phase = 0;
  let phase2 = 0;
  for (let i = 0; i < total; i++) {
    const p = i / total;
    const fIdx = Math.min(frames.length - 1, Math.floor(p * frames.length));
    const vf = frames[fIdx];
    const isB = p >= splitRatio;
    const baseFreq = isB ? 330 : 246.94; // B3 -> E4 harmonic shift for Dual-Voice
    const freq = baseFreq * (1 + vf.energy * 0.55 - vf.pitch_drop * 0.28);
    phase += (2 * Math.PI * freq) / sr;
    phase2 += (2 * Math.PI * freq * 1.5) / sr;
    const amp = Math.max(0.02, vf.energy * (1 - vf.pause * 0.7)) * 0.26;
    const shimmer = Math.sin(phase2) * (0.25 + vf.sharpness * 0.35);
    out[i] = (Math.sin(phase) * 0.75 + shimmer) * amp;
  }
  return encodeWavFromFloat32(out, sr);
}

function makePresetFrames(
  peaks: Array<{ pos: number; width: number; amp: number; sharp: number; drop?: number }>,
  baseHiss = 0.08
): VoiceFrame[] {
  const N = 48;
  const frames: VoiceFrame[] = [];
  for (let i = 0; i < N; i++) {
    const t = i / (N - 1);
    let e = 0.14;
    let sharp = 0.25;
    let drop = 0.08;
    for (const pk of peaks) {
      const d = (t - pk.pos) / pk.width;
      const g = Math.exp(-d * d);
      e += pk.amp * g;
      sharp += pk.sharp * g;
      if (pk.drop) drop += pk.drop * g;
    }
    e = Math.min(1, e);
    frames.push({
      energy: e,
      sharpness: Math.min(1, sharp),
      warmth: Math.min(1, 0.35 + e * 0.5),
      pause: e < 0.24 ? 0.85 : 0.05,
      pitch_drop: Math.min(1, drop),
      hiss: baseHiss + sharp * 0.12,
    });
  }
  return frames;
}

export function getBuiltinPresets(): VoiceProfile[] {
  const f1 = makePresetFrames(
    [
      { pos: 0.14, width: 0.07, amp: 0.62, sharp: 0.65 },
      { pos: 0.33, width: 0.08, amp: 0.78, sharp: 0.75 },
      { pos: 0.58, width: 0.09, amp: 0.85, sharp: 0.60, drop: 0.35 },
      { pos: 0.82, width: 0.10, amp: 0.70, sharp: 0.45, drop: 0.55 },
    ],
    0.05
  );
  const p1: VoiceProfile = {
    id: 'preset-happy-new-year',
    title: 'Happy New Year, Ma',
    subtitle: '4-syllable festive greeting · Fernlike Dendrite',
    dualVoice: false,
    splitRatio: 1,
    durationSec: 4.2,
    frames: f1,
    syllables: [
      { label: 'Hap-', progress: 0.14, voice: 'A' },
      { label: 'New', progress: 0.33, voice: 'A' },
      { label: 'Year', progress: 0.58, voice: 'A' },
      { label: 'Ma', progress: 0.82, voice: 'A' },
    ],
    audioUrlA: synthesizeContourAudio(f1, 4.2, 1),
  };

  const f2 = makePresetFrames(
    [
      { pos: 0.20, width: 0.12, amp: 0.34, sharp: 0.22 },
      { pos: 0.52, width: 0.14, amp: 0.42, sharp: 0.28, drop: 0.4 },
      { pos: 0.80, width: 0.11, amp: 0.30, sharp: 0.18, drop: 0.6 },
    ],
    0.02
  );
  const p2: VoiceProfile = {
    id: 'preset-shimla-dawn',
    title: 'Foggy Shimla Dawn',
    subtitle: 'Soft breath cadence · Sectored Plate',
    dualVoice: false,
    splitRatio: 1,
    durationSec: 3.8,
    frames: f2,
    syllables: [
      { label: 'Cold', progress: 0.20, voice: 'A' },
      { label: 'mist', progress: 0.52, voice: 'A' },
      { label: 'falls', progress: 0.80, voice: 'A' },
    ],
    audioUrlA: synthesizeContourAudio(f2, 3.8, 1),
  };

  const f3 = makePresetFrames(
    [
      { pos: 0.14, width: 0.08, amp: 0.52, sharp: 0.35 },
      { pos: 0.34, width: 0.09, amp: 0.64, sharp: 0.48 },
      { pos: 0.60, width: 0.08, amp: 0.86, sharp: 0.80 },
      { pos: 0.84, width: 0.09, amp: 0.76, sharp: 0.72, drop: 0.45 },
    ],
    0.09
  );
  const p3: VoiceProfile = {
    id: 'preset-dual-city',
    title: 'Dual-City Toast: Delhi × London',
    subtitle: '2 voices · Inner Core (A) + Outer Halo (B)',
    dualVoice: true,
    splitRatio: 0.5,
    durationSec: 5.0,
    frames: f3,
    syllables: [
      { label: 'Delhi: "Warm"', progress: 0.14, voice: 'A' },
      { label: 'Delhi: "wishes"', progress: 0.34, voice: 'A' },
      { label: 'London: "Happy"', progress: 0.60, voice: 'B' },
      { label: 'London: "winter!"', progress: 0.84, voice: 'B' },
    ],
    audioUrlA: synthesizeContourAudio(f3, 5.0, 0.5),
  };

  return [p1, p2, p3];
}

/** Extract 48 normalized acoustic frames from an AudioBuffer. */
export function extractFramesFromBuffer(buffer: AudioBuffer, numFrames = 48): {
  frames: VoiceFrame[];
  syllables: SyllableMarker[];
} {
  const data = buffer.getChannelData(0);
  const win = Math.max(1, Math.floor(data.length / numFrames));
  const rawRms: number[] = [];
  const rawZcr: number[] = [];

  for (let i = 0; i < numFrames; i++) {
    const start = i * win;
    const end = Math.min(data.length, start + win);
    let sumSq = 0;
    let zc = 0;
    for (let j = start; j < end; j++) {
      const s = data[j];
      sumSq += s * s;
      if (j > start && ((s >= 0 && data[j - 1] < 0) || (s < 0 && data[j - 1] >= 0))) {
        zc++;
      }
    }
    const len = Math.max(1, end - start);
    rawRms.push(Math.sqrt(sumSq / len));
    rawZcr.push(zc / len);
  }

  const maxRms = Math.max(0.01, ...rawRms);
  const maxZcr = Math.max(0.05, ...rawZcr);
  const frames: VoiceFrame[] = [];
  const syllables: SyllableMarker[] = [];

  for (let i = 0; i < numFrames; i++) {
    const energy = Math.min(1, rawRms[i] / maxRms);
    const zcr = Math.min(1, rawZcr[i] / maxZcr);
    const sharpness = Math.min(1, zcr * 0.85 + (i > 0 ? Math.max(0, energy - rawRms[i - 1] / maxRms) * 1.4 : 0));
    const pause = energy < 0.14 ? 0.9 : 0.05;
    const warmth = Math.max(0, Math.min(1, energy * (1 - zcr * 0.5)));
    const pitch_drop = i > 0 ? Math.max(0, Math.min(1, (rawRms[i - 1] / maxRms - energy) * 1.2)) : 0;
    const hiss = Math.min(0.4, zcr * 0.25);

    frames.push({ energy, sharpness, warmth, pause, pitch_drop, hiss });

    if (
      i > 1 &&
      i < numFrames - 1 &&
      energy > 0.42 &&
      energy >= rawRms[i - 1] / maxRms &&
      energy > rawRms[i + 1] / maxRms &&
      syllables.length < 6
    ) {
      syllables.push({
        label: `Peak ${syllables.length + 1}`,
        progress: i / (numFrames - 1),
        voice: 'A',
      });
    }
  }

  return { frames, syllables };
}

export function combineDualVoice(
  a: { frames: VoiceFrame[]; syllables: SyllableMarker[]; durationSec: number; url?: string },
  b: { frames: VoiceFrame[]; syllables: SyllableMarker[]; durationSec: number; url?: string }
): VoiceProfile {
  const half = 24;
  const framesA = a.frames.slice(0, half);
  const framesB = b.frames.slice(0, half);
  const combined = [...framesA, ...framesB];
  const syllables: SyllableMarker[] = [
    ...a.syllables.map((s) => ({ ...s, progress: s.progress * 0.5, voice: 'A' as const })),
    ...b.syllables.map((s) => ({ ...s, progress: 0.5 + s.progress * 0.5, voice: 'B' as const })),
  ];
  return {
    id: `dual-${Date.now()}`,
    title: 'Dual-Voice Interference Crystal',
    subtitle: 'Voice A (Inner Core) × Voice B (Outer Halo)',
    dualVoice: true,
    splitRatio: 0.5,
    durationSec: a.durationSec + b.durationSec,
    frames: combined,
    syllables,
    audioUrlA: a.url,
    audioUrlB: b.url,
  };
}
