import type { SyllableMarker, VoiceFrame, VoiceProfile } from '../types';

function makeFallbackFrames(peaks: number[]): VoiceFrame[] {
  return Array.from({ length: 48 }, (_, i) => {
    const t = i / 47;
    const e = peaks.reduce((acc, p) => acc + 0.55 * Math.exp(-Math.pow((t - p) / 0.08, 2)), 0.16);
    return {
      energy: Math.min(1, e),
      sharpness: Math.min(1, 0.35 + e * 0.45),
      warmth: 0.55,
      pause: e < 0.24 ? 0.8 : 0.05,
      pitch_drop: 0.2,
      hiss: 0.05,
    };
  });
}

export function getBuiltinPresets(): VoiceProfile[] {
  return [
    {
      id: 'preset-apollo8-christmas',
      title: 'Apollo 8: Christmas Eve (1968)',
      subtitle: 'NASA Public Domain · Lunar Orbit Greeting · 12.8s',
      dualVoice: false,
      splitRatio: 1,
      durationSec: 12.8,
      audioPath: '/voices/apollo8_christmas.wav',
      frames: makeFallbackFrames([0.14, 0.34, 0.56, 0.78]),
      syllables: [
        { label: 'Good night', progress: 0.22, voice: 'A' },
        { label: 'Merry Christmas', progress: 0.52, voice: 'A' },
        { label: 'God bless', progress: 0.72, voice: 'A' },
        { label: 'Good Earth', progress: 0.90, voice: 'A' },
      ],
    },
    {
      id: 'preset-apollo11-step',
      title: 'Apollo 11: One Small Step (1969)',
      subtitle: 'NASA Public Domain · Neil Armstrong · 5.7s',
      dualVoice: false,
      splitRatio: 1,
      durationSec: 5.7,
      audioPath: '/voices/apollo11_small_step.wav',
      frames: makeFallbackFrames([0.18, 0.52, 0.80]),
      syllables: [
        { label: 'Small step', progress: 0.22, voice: 'A' },
        { label: 'Giant leap', progress: 0.58, voice: 'A' },
        { label: 'Mankind', progress: 0.84, voice: 'A' },
      ],
    },
    {
      id: 'preset-dual-city',
      title: 'Apollo 11 × Apollo 8 (Two-Voice Duet)',
      subtitle: 'Neil Armstrong (Core) + Frank Borman (Halo) · 12.3s',
      dualVoice: true,
      splitRatio: 0.44,
      durationSec: 12.3,
      audioPath: '/voices/apollo_duet.wav',
      frames: makeFallbackFrames([0.16, 0.34, 0.62, 0.84]),
      syllables: [
        { label: 'Tranquility', progress: 0.16, voice: 'A' },
        { label: 'Eagle landed', progress: 0.34, voice: 'A' },
        { label: 'Good night', progress: 0.60, voice: 'B' },
        { label: 'Good Earth', progress: 0.86, voice: 'B' },
      ],
    },
  ];
}

/** Fetch and decode a preset's real WAV audio into raw PCM + acoustic frames. */
export async function hydratePresetAudio(profile: VoiceProfile): Promise<VoiceProfile> {
  if (profile.pcm || !profile.audioPath) return profile;
  const res = await fetch(profile.audioPath);
  if (!res.ok) throw new Error(`Failed to fetch ${profile.audioPath}`);
  const arr = await res.arrayBuffer();
  const ctx = new AudioContext();
  const buf = await ctx.decodeAudioData(arr);
  const { frames, syllables } = extractFramesFromBuffer(buf);
  const pcm = new Float32Array(buf.getChannelData(0));
  await ctx.close();
  profile.pcm = pcm;
  profile.sampleRate = buf.sampleRate;
  profile.durationSec = buf.duration;
  profile.frames = frames;
  if (!profile.dualVoice && syllables.length) {
    profile.syllables = syllables;
  }
  return profile;
}

/** Extract 48 normalized acoustic frames from an AudioBuffer (downmixing stereo to mono). */
export function extractFramesFromBuffer(buffer: AudioBuffer, numFrames = 48): {
  frames: VoiceFrame[];
  syllables: SyllableMarker[];
} {
  const lenSamples = buffer.length;
  const nCh = buffer.numberOfChannels;
  const data = new Float32Array(lenSamples);
  for (let ch = 0; ch < nCh; ch++) {
    const chData = buffer.getChannelData(ch);
    for (let i = 0; i < lenSamples; i++) data[i] += chData[i] / nCh;
  }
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
      syllables.length < 5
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

function resampleFrames(frames: VoiceFrame[], targetLen: number): VoiceFrame[] {
  if (frames.length === targetLen) return frames;
  const out: VoiceFrame[] = [];
  for (let i = 0; i < targetLen; i++) {
    const pos = (i / Math.max(1, targetLen - 1)) * Math.max(0, frames.length - 1);
    const idx = Math.round(pos);
    out.push(frames[Math.min(frames.length - 1, idx)]);
  }
  return out;
}

function resamplePcmLinear(pcm: Float32Array, srcRate: number, dstRate: number): Float32Array {
  if (srcRate === dstRate) return pcm;
  const outLen = Math.max(1, Math.round((pcm.length * dstRate) / srcRate));
  const out = new Float32Array(outLen);
  const ratio = srcRate / dstRate;
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(pcm.length - 1, i0 + 1);
    const t = pos - i0;
    out[i] = pcm[i0] * (1 - t) + pcm[i1] * t;
  }
  return out;
}

export function concatFloat32(a: Float32Array, b: Float32Array, sr: number): Float32Array {
  const gap = Math.floor(sr * 0.25);
  const out = new Float32Array(a.length + gap + b.length);
  out.set(a, 0);
  out.set(b, a.length + gap);
  return out;
}

export function combineDualVoice(
  a: { frames: VoiceFrame[]; syllables: SyllableMarker[]; durationSec: number; pcm: Float32Array; sampleRate: number },
  b: { frames: VoiceFrame[]; syllables: SyllableMarker[]; durationSec: number; pcm: Float32Array; sampleRate: number }
): VoiceProfile {
  const combined = [...resampleFrames(a.frames, 24), ...resampleFrames(b.frames, 24)];
  const bPcm = resamplePcmLinear(b.pcm, b.sampleRate, a.sampleRate);
  const syllables: SyllableMarker[] = [
    ...a.syllables.map((s) => ({ ...s, progress: s.progress * 0.5, voice: 'A' as const })),
    ...b.syllables.map((s) => ({ ...s, progress: 0.5 + s.progress * 0.5, voice: 'B' as const })),
  ];
  return {
    id: `dual-${Date.now()}`,
    title: 'Dual-Voice Keepsake',
    subtitle: 'Voice A (Inner Core) × Voice B (Outer Halo)',
    dualVoice: true,
    splitRatio: 0.5,
    durationSec: a.durationSec + 0.25 + b.durationSec,
    frames: combined,
    syllables,
    pcm: concatFloat32(a.pcm, bPcm, a.sampleRate),
    sampleRate: a.sampleRate,
  };
}
