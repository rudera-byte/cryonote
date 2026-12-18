import type { GalleryItem, SimParams, SkyMatchResult, SyllableMarker, VoiceFrame } from '../types';

const API_BASE =
  (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ||
  (typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
    ? 'http://localhost:8787'
    : typeof window !== 'undefined'
      ? window.location.origin
      : 'http://localhost:8787');

export function isAwsConfigured(): boolean {
  return Boolean(import.meta.env.VITE_API_URL) || (typeof window !== 'undefined' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1');
}

export async function checkHealth(): Promise<{ ok: boolean; mode: string; region: string }> {
  try {
    const res = await fetch(`${API_BASE}/api/health`);
    if (!res.ok) return { ok: false, mode: 'offline', region: 'browser-only' };
    return await res.json();
  } catch {
    return { ok: false, mode: 'offline', region: 'browser-only' };
  }
}

export async function startSkyMatch(payload: {
  title: string;
  dual_voice: boolean;
  params: SimParams;
  voice_curve: VoiceFrame[];
}): Promise<{ execution_id: string }> {
  const res = await fetch(`${API_BASE}/api/sky-match`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`SkyMatch failed (${res.status})`);
  return await res.json();
}

export async function pollSkyMatch(executionId: string): Promise<SkyMatchResult> {
  const res = await fetch(`${API_BASE}/api/sky-match/${encodeURIComponent(executionId)}`);
  if (!res.ok) throw new Error(`Poll failed (${res.status})`);
  return await res.json();
}

export async function shareCrystal(payload: {
  title: string;
  crystal_hash: string;
  morphology_class: string;
  branching_index: number;
  radius_ratio: number;
  symmetry_score: number;
  dual_voice: boolean;
  split_ratio: number;
  syllables: SyllableMarker[];
  params: SimParams;
  voice_curve: VoiceFrame[];
  svg_text: string;
  png_b64?: string;
}): Promise<{ crystal_id: string; share_url: string; png_url?: string; svg_url?: string }> {
  const res = await fetch(`${API_BASE}/api/share`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Share failed (${res.status})`);
  return await res.json();
}

export async function fetchOpticalPNG(id: string): Promise<Blob | null> {
  try {
    const res = await fetch(`${API_BASE}/crystals/${encodeURIComponent(id)}/crystal.png`);
    if (!res.ok) return null;
    return await res.blob();
  } catch {
    return null;
  }
}

export async function fetchCrystal(id: string): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(`${API_BASE}/api/crystal/${encodeURIComponent(id)}`);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function fetchGallery(): Promise<GalleryItem[]> {
  try {
    const res = await fetch(`${API_BASE}/api/gallery`);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data.items) ? data.items : [];
  } catch {
    return [];
  }
}
