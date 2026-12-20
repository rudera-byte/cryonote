import './styles.css';
import { combineDualVoice, extractFramesFromBuffer, getBuiltinPresets, hydratePresetAudio } from './audio/analyzer';
import { decodeOpticalIcePNG, encodeCrystalToOpticalPNG, type DecodedIceRecord } from './audio/opticalIceRecord';
import { checkHealth, fetchCrystal, fetchGallery, fetchOpticalPNG, pollSkyMatch, shareCrystal, startSkyMatch } from './api/awsClient';
import { exportLaserSVG, exportWatertightSTL } from './export/ornamentExport';
import { CryoStageRenderer } from './render/cryoStage';
import { CryoWebGLStage } from './render/cryoWebGLStage';
import { Ornament3DViewer } from './render/ornament3d';
import type { CrystalGridSnapshot, GalleryItem, SimParams, SkyMatchResult, SyllableMarker, VoiceProfile } from './types';

function esc(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

let toastTimer = 0;
function showToast(msg: string, warn = false) {
  const existing = document.getElementById('cryo-toast');
  if (existing) existing.remove();
  const el = document.createElement('div');
  el.id = 'cryo-toast';
  el.className = warn ? 'toast-banner warn' : 'toast-banner';
  el.textContent = msg;
  document.body.appendChild(el);
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.remove(), 4200);
}

const presets = getBuiltinPresets();
let activeProfile: VoiceProfile = presets[0];
let activeTab: 'capture' | 'export' | 'aws' | 'physics' = 'capture';
let captureMode: 'presets' | 'record' | 'dual' | 'decode' = 'presets';
let archiveOpen = false;
let dualVoiceMode = false;
let voiceAData: { frames: VoiceProfile['frames']; syllables: VoiceProfile['syllables']; durationSec: number; pcm: Float32Array; sampleRate: number } | null = null;
let isRecording = false;
let recTarget: 'A' | 'B' = 'A';
let mediaRecorder: MediaRecorder | null = null;
let recChunks: Blob[] = [];

const simParams: SimParams = {
  gridSize: 224,
  steps: 2600,
  rho: 0.59,
  beta: 1.38,
  alpha: 0.14,
  theta: 0.025,
  kappa: 0.024,
  mu: 0.044,
  gamma: 0.0001,
  sigma: 0.00003,
};

let latestSnapshot: CrystalGridSnapshot | null = null;
let cachedOpticalRecord: {
  hash: string;
  pngBlob: Blob;
  icePixelCount: number;
  encodedSamples: number;
  totalInputSamples: number;
  truncated: boolean;
  durationSec: number;
  capacitySec: number;
} | null = null;
let loadedOpticalRecord: (DecodedIceRecord & { imageUrl: string; filename: string }) | null = null;
let skyResult: SkyMatchResult | null = null;
let skyBusy = false;
let shareUrl: string | null = null;
let galleryItems: GalleryItem[] = [];

// Real Optical Ice Record WebAudio playback state (no fake sine oscillators)
let playCtx: AudioContext | null = null;
let playSource: AudioBufferSourceNode | null = null;
let laserRaf = 0;
let growthRaf = 0;
let isDecoding = false;

function cancelGrowthAnim() {
  if (growthRaf) {
    cancelAnimationFrame(growthRaf);
    growthRaf = 0;
  }
}

const app = document.getElementById('app')!;
app.innerHTML = `
  <div class="lab-shell">
    <header class="lab-header">
      <div class="brand">
        <div class="brand-mark"></div>
        <span>CryoNote</span>
        <span class="brand-sub">Freeze a loved one's voice inside a playable snowflake .PNG</span>
      </div>
      <div class="header-badges">
        <span class="pill" id="backend-pill"><span class="dot"></span><span id="backend-label">Checking AWS...</span></span>
      </div>
    </header>

    <main class="stage-pane" id="stage-dropzone">
      <div class="stage-canvas-wrap">
        <canvas id="cryo-canvas"></canvas>
        <img id="optical-png-preview" hidden alt="Loaded Optical Ice Record" style="position:absolute;inset:0;width:100%;height:100%;object-fit:contain;pointer-events:none;"/>
        <canvas id="cryo-hud-canvas"></canvas>
        <canvas id="cryo-3d-canvas" hidden></canvas>

        <div class="stage-overlay-top">
          <div class="keepsake-hero" id="stage-readout">
            <div class="keepsake-title" id="specimen-title">${esc(activeProfile.title)}</div>
            <div class="keepsake-meta">
              <span class="badge cyan" id="specimen-class">Nucleating…</span>
              <span class="badge amber" id="specimen-dual">Single Voice</span>
            </div>
          </div>

          <button class="view-toggle" id="btn-view-mode" title="Toggle 3D Orbit / 2D Glass (Shortcut: 3)">
            <span class="seg active" id="seg-3d">3D Orbit</span>
            <span class="seg" id="seg-2d">2D Glass</span>
          </button>
        </div>

        <div class="playback-dock">
          <button class="dock-play-btn" id="btn-laser" title="Play voice etched inside the snowflake pixels (Space)">▶ Play Voice From Ice</button>
          <div class="dock-status">
            <span class="dock-status-label" id="laser-state">READY</span>
            <div class="dock-progress-track"><div class="dock-progress-fill" id="playback-progress-fill"></div></div>
          </div>
          <div class="dock-divider"></div>
          <button class="dock-icon-btn" id="btn-regrow" title="Regrow crystal animation (R)">↻ Regrow</button>
          <button class="dock-icon-btn" id="btn-quick-png" title="Download lossless Optical Ice Record .PNG">⬇ .PNG</button>
        </div>

        <div class="stage-drop-overlay" id="stage-drop-overlay">
          <div class="drop-title">Drop Optical Ice Record (.PNG)</div>
          <div class="drop-sub">Or drop any WAV / MP3 audio clip to grow a new crystal</div>
        </div>
      </div>

      <footer class="stage-footer">
        <div class="telemetry-strip">
          <div class="telemetry-item"><span>Ice Pixels</span><strong id="tel-frozen">0</strong></div>
          <div class="telemetry-item"><span>Crystal Size</span><strong id="tel-rad">0%</strong></div>
          <div class="telemetry-item"><span>Voice Fit</span><strong id="tel-fit">Ready</strong></div>
        </div>
        <div class="footer-hint">Space: Play · R: Regrow · 3: 3D Orbit · Drop .PNG anytime</div>
      </footer>
    </main>

    <aside class="rail-pane">
      <nav class="rail-tabs" role="tablist">
        <button class="rail-tab active" role="tab" data-tab="capture">Create</button>
        <button class="rail-tab" role="tab" data-tab="export">Save &amp; Share</button>
        <button class="rail-tab" role="tab" data-tab="aws">AWS Sky</button>
        <button class="rail-tab" role="tab" data-tab="physics">Physics</button>
      </nav>
      <div class="rail-body" id="rail-body"></div>
    </aside>
  </div>
`;

const canvas = document.getElementById('cryo-canvas') as HTMLCanvasElement;
const hudCanvas = document.getElementById('cryo-hud-canvas') as HTMLCanvasElement;
const canvas3d = document.getElementById('cryo-3d-canvas') as HTMLCanvasElement;
const pngPreview = document.getElementById('optical-png-preview') as HTMLImageElement;

const glStage = new CryoWebGLStage(canvas, hudCanvas);
const useGLStage = glStage.isSupported();
const fallbackRenderer = useGLStage ? null : new CryoStageRenderer(canvas);
if (!useGLStage) hudCanvas.hidden = true;
const viewer3d = new Ornament3DViewer(canvas3d);
let is3DView = false;

window.addEventListener('resize', () => {
  if (useGLStage) glStage.resize();
  else fallbackRenderer?.resize();
  viewer3d.resize();
});
if (useGLStage) glStage.resize();
else fallbackRenderer?.resize();
viewer3d.resize();

const worker = new Worker(new URL('./physics/ggWorker.ts', import.meta.url), { type: 'module' });
worker.onmessage = (ev: MessageEvent<{ type: string } & CrystalGridSnapshot>) => {
  if (ev.data.type !== 'frame') return;
  const snap = ev.data;
  latestSnapshot = snap;
  if (snap.metrics.done && viewer3d.isSupported()) {
    viewer3d.setSnapshot(snap, activeProfile.dualVoice);
  }
  if (snap.metrics.done && activeTab === 'export') {
    ensureOpticalRecord().then(() => {
      if (activeTab === 'export') renderRail();
    });
  }

  cancelGrowthAnim();
  if (useGLStage || viewer3d.isSupported()) {
    // Worker ran the full PDE off-thread with zero mid-sim stalls.
    // Animate the birth-time channel smoothly on GPU in BOTH 2D Glass and 3D Orbit!
    if (useGLStage) glStage.setSnapshot(snap, activeProfile.syllables, activeProfile.dualVoice, 0.0);
    if (viewer3d.isSupported()) viewer3d.setGrowthProgress(0.0);
    updateTelemetry(snap);
    const m = snap.metrics;
    const t0 = performance.now();
    const durationMs = 2400;
    const tick = (now: number) => {
      const linear = Math.min(1, (now - t0) / durationMs);
      const eased = 1 - Math.pow(1 - linear, 1.25);
      if (useGLStage) glStage.setGrowthProgress(eased);
      if (viewer3d.isSupported()) viewer3d.setGrowthProgress(eased);
      const frozenEl = document.getElementById('tel-frozen');
      const radEl = document.getElementById('tel-rad');
      const stepEl = document.getElementById('tel-step');
      if (frozenEl) frozenEl.textContent = Math.round(m.frozenCount * eased).toLocaleString();
      if (radEl) radEl.textContent = `${Math.round(m.radiusRatio * eased * 100)}%`;
      if (stepEl) stepEl.textContent = `${Math.round(m.step * eased)} / ${m.totalSteps}`;
      if (linear < 1) {
        growthRaf = requestAnimationFrame(tick);
      } else {
        growthRaf = 0;
        if (useGLStage) glStage.setGrowthProgress(1.0);
        if (viewer3d.isSupported()) viewer3d.setGrowthProgress(1.0);
        updateTelemetry(snap);
      }
    };
    growthRaf = requestAnimationFrame(tick);
  } else {
    fallbackRenderer?.setSnapshot(snap, activeProfile.syllables, activeProfile.dualVoice);
    updateTelemetry(snap);
  }
};

function updateTelemetry(snap: CrystalGridSnapshot) {
  const m = snap.metrics;
  const frozenEl = document.getElementById('tel-frozen');
  const branchEl = document.getElementById('tel-branch');
  const symEl = document.getElementById('tel-sym');
  const radEl = document.getElementById('tel-rad');
  const stepEl = document.getElementById('tel-step');
  const fitEl = document.getElementById('tel-fit');
  const hashEl = document.getElementById('hash-pill');
  if (frozenEl) frozenEl.textContent = m.frozenCount.toLocaleString();
  if (branchEl) branchEl.textContent = m.branchingIndex.toFixed(2);
  if (symEl) symEl.textContent = m.symmetryScore.toFixed(3);
  if (radEl) radEl.textContent = `${Math.round(m.radiusRatio * 100)}%`;
  if (stepEl) stepEl.textContent = `${m.step} / ${m.totalSteps}`;
  if (fitEl) {
    fitEl.textContent = cachedOpticalRecord
      ? `${cachedOpticalRecord.durationSec.toFixed(1)}s / ${cachedOpticalRecord.capacitySec.toFixed(1)}s`
      : m.done ? `${activeProfile.durationSec.toFixed(1)}s audio` : 'Growing…';
  }
  (document.getElementById('specimen-title')!).textContent = loadedOpticalRecord ? loadedOpticalRecord.filename : activeProfile.title;
  (document.getElementById('specimen-class')!).textContent = m.morphologyClass;
  const dualBadge = document.getElementById('specimen-dual')!;
  dualBadge.textContent = activeProfile.dualVoice ? 'Dual-Voice (A+B)' : 'Single Voice';
  dualBadge.className = activeProfile.dualVoice ? 'badge amber' : 'badge';
  if (hashEl) hashEl.textContent = `HASH: ${m.crystalHash}`;
}

async function ensureOpticalRecord() {
  if (!latestSnapshot || !latestSnapshot.metrics.done) return null;
  if (cachedOpticalRecord && cachedOpticalRecord.hash === latestSnapshot.metrics.crystalHash) {
    return cachedOpticalRecord;
  }
  if (!activeProfile.pcm && activeProfile.audioPath) {
    await hydratePresetAudio(activeProfile);
  }
  if (!activeProfile.pcm) return null;
  const res = await encodeCrystalToOpticalPNG(
    latestSnapshot,
    activeProfile.pcm,
    activeProfile.sampleRate || 8000
  );
  cachedOpticalRecord = {
    hash: latestSnapshot.metrics.crystalHash,
    pngBlob: res.pngBlob,
    icePixelCount: res.icePixelCount,
    encodedSamples: res.encodedSamples,
    totalInputSamples: res.totalInputSamples,
    truncated: res.truncated,
    durationSec: res.durationSec,
    capacitySec: res.capacitySec,
  };
  return cachedOpticalRecord;
}

function clearLoadedOptical() {
  if (loadedOpticalRecord?.imageUrl) {
    URL.revokeObjectURL(loadedOpticalRecord.imageUrl);
  }
  loadedOpticalRecord = null;
  pngPreview.hidden = true;
}

function runSimulation() {
  cancelGrowthAnim();
  clearLoadedOptical();
  cachedOpticalRecord = null;
  skyResult = null;
  shareUrl = null;
  worker.postMessage({
    type: 'start',
    params: { ...simParams },
    frames: activeProfile.frames,
    dualVoice: activeProfile.dualVoice,
    splitRatio: activeProfile.splitRatio,
  });
}

function stopLaser() {
  isDecoding = false;
  if (playSource) {
    try {
      playSource.stop();
    } catch {
      // ignore
    }
    playSource = null;
  }
  if (laserRaf) {
    cancelAnimationFrame(laserRaf);
    laserRaf = 0;
  }
  if (useGLStage) {
    glStage.setLaserAngle(-1);
    glStage.setOpticalScanPoint(null);
  } else {
    fallbackRenderer?.setLaserAngle(-1);
  }
  viewer3d.setPlaybackState(false, -1);
  (document.getElementById('laser-state')!).textContent = 'READY';
  const playBtn = document.getElementById('btn-laser')!;
  playBtn.textContent = '▶ Play Voice From Ice';
  playBtn.classList.remove('playing');
  const fill = document.getElementById('playback-progress-fill');
  if (fill) fill.style.width = '0%';
}

async function playFromIcePixels() {
  if (laserRaf || isDecoding) {
    stopLaser();
    return;
  }
  isDecoding = true;

  let decoded: DecodedIceRecord;
  try {
    if (loadedOpticalRecord) {
      decoded = loadedOpticalRecord;
    } else {
      (document.getElementById('laser-state')!).textContent = 'ETCHING PNG…';
      const rec = await ensureOpticalRecord();
      if (!isDecoding) return;
      if (!rec) {
        showToast('Wait for crystal growth to complete first.', true);
        stopLaser();
        return;
      }
      // Honest round-trip: decode straight back out of the PNG pixels & revoke temp URL
      decoded = await decodeOpticalIcePNG(rec.pngBlob, true);
      if (!isDecoding) return;
    }
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Optical PNG decode failed', true);
    stopLaser();
    return;
  }
  isDecoding = false;

  playCtx = playCtx || new AudioContext();
  if (playCtx.state === 'suspended') {
    await playCtx.resume().catch(() => {});
  }
  const buf = playCtx.createBuffer(1, decoded.pcm.length, decoded.sampleRate);
  buf.getChannelData(0).set(decoded.pcm);
  playSource = playCtx.createBufferSource();
  playSource.buffer = buf;
  playSource.connect(playCtx.destination);
  playSource.start();

  const durMs = Math.max(1000, decoded.durationSec * 1000);
  const start = performance.now();
  (document.getElementById('laser-state')!).textContent = 'DECODING PIXELS';
  const playBtn = document.getElementById('btn-laser')!;
  playBtn.textContent = '■ Stop Playback';
  playBtn.classList.add('playing');
  const fill = document.getElementById('playback-progress-fill');

  const tick = (now: number) => {
    const t = (now - start) / durMs;
    if (t >= 1) {
      stopLaser();
      return;
    }
    if (fill) fill.style.width = `${(t * 100).toFixed(1)}%`;
    viewer3d.setPlaybackState(true, t);
    const ang = t * Math.PI * 2;
    if (useGLStage) {
      glStage.setLaserAngle(ang);
      if (decoded.spiralPoints.length) {
        const pt = decoded.spiralPoints[Math.min(decoded.spiralPoints.length - 1, Math.floor(t * decoded.spiralPoints.length))];
        glStage.setOpticalScanPoint(pt);
      }
    } else {
      fallbackRenderer?.setLaserAngle(ang);
    }
    laserRaf = requestAnimationFrame(tick);
  };
  laserRaf = requestAnimationFrame(tick);
}

async function loadOpticalPNGFile(blob: Blob, filename: string, autoPlay = false) {
  stopLaser();
  try {
    const decoded = await decodeOpticalIcePNG(blob, false);
    clearLoadedOptical();
    loadedOpticalRecord = { ...decoded, filename };
    if (is3DView) toggleViewMode();
    pngPreview.src = decoded.imageUrl;
    pngPreview.hidden = false;
    (document.getElementById('specimen-title')!).textContent = filename;
    (document.getElementById('specimen-class')!).textContent = `Optical PNG (${decoded.icePixelCount.toLocaleString()} px)`;
    showToast(`Decoded ${decoded.durationSec.toFixed(1)}s @ ${decoded.sampleRate} Hz from PNG pixels.`);
    renderRail();
    if (autoPlay) playFromIcePixels();
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Invalid Optical Ice Record PNG', true);
  }
}

async function loadCrystalById(id: string) {
  stopLaser();
  const pngBlob = await fetchOpticalPNG(id);
  if (pngBlob) {
    await loadOpticalPNGFile(pngBlob, `${id}.png`, false);
    return;
  }
  const saved = await fetchCrystal(id);
  if (saved && Array.isArray(saved.voice_curve)) {
    const isDual = Boolean(saved.dual_voice);
    const split = saved.split_ratio ? Number(saved.split_ratio) : 1;
    const syl = Array.isArray(saved.syllables) ? (saved.syllables as SyllableMarker[]) : [];
    if (saved.params && typeof saved.params === 'object') {
      Object.assign(simParams, saved.params);
    }
    activeProfile = {
      id: String(saved.crystal_id || id),
      title: String(saved.title || 'Shared Crystal'),
      subtitle: `Loaded from DynamoDB · ${saved.morphology_class || ''}`,
      dualVoice: isDual,
      splitRatio: split,
      durationSec: 4.2,
      frames: saved.voice_curve as VoiceProfile['frames'],
      syllables: syl,
    };
    runSimulation();
    renderRail();
  } else {
    showToast(`Crystal ${id} not found. Showing default specimen.`, true);
    await hydratePresetAudio(activeProfile).catch(() => {});
    runSimulation();
    renderRail();
  }
}

async function refreshGallery() {
  galleryItems = await fetchGallery();
  if (activeTab === 'capture') renderRail();
}

async function toggleRecord(target: 'A' | 'B') {
  if (isRecording) {
    mediaRecorder?.stop();
    isRecording = false;
    renderRail();
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recChunks = [];
    recTarget = target;
    const mime = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '';
    mediaRecorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) recChunks.push(e.data);
    };
    mediaRecorder.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(recChunks, { type: mediaRecorder?.mimeType || 'audio/webm' });
      const ctx = new AudioContext();
      const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
      const { frames, syllables } = extractFramesFromBuffer(buf);
      const pcm = new Float32Array(buf.getChannelData(0));
      const sr = buf.sampleRate;
      await ctx.close();

      if (dualVoiceMode && recTarget === 'A') {
        voiceAData = { frames, syllables, durationSec: buf.duration, pcm, sampleRate: sr };
        showToast(`Voice A saved (${buf.duration.toFixed(1)}s). Now record Voice B.`);
        renderRail();
        return;
      }
      if (dualVoiceMode && recTarget === 'B' && voiceAData) {
        activeProfile = combineDualVoice(voiceAData, { frames, syllables, durationSec: buf.duration, pcm, sampleRate: sr });
      } else {
        activeProfile = {
          id: `mic-${Date.now()}`,
          title: 'Recorded Voice Keepsake',
          subtitle: `${buf.duration.toFixed(1)}s captured greeting`,
          dualVoice: false,
          splitRatio: 1,
          durationSec: buf.duration,
          frames,
          syllables,
          pcm,
          sampleRate: sr,
        };
      }
      runSimulation();
      renderRail();
    };
    mediaRecorder.start();
    isRecording = true;
    renderRail();
    setTimeout(() => {
      if (isRecording) mediaRecorder?.stop();
    }, 10000);
  } catch {
    showToast('Microphone access denied or unavailable. Use a keepsake preset or upload audio.', true);
  }
}

async function handleAudioFile(file: File) {
  try {
    const ctx = new AudioContext();
    const buf = await ctx.decodeAudioData(await file.arrayBuffer());
    const { frames, syllables } = extractFramesFromBuffer(buf);
    const len = buf.length;
    const pcm = new Float32Array(len);
    for (let ch = 0; ch < buf.numberOfChannels; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) pcm[i] += d[i] / buf.numberOfChannels;
    }
    const sr = buf.sampleRate;
    await ctx.close();
    activeProfile = {
      id: `file-${Date.now()}`,
      title: file.name.replace(/\.[^.]+$/, ''),
      subtitle: `${buf.duration.toFixed(1)}s uploaded voice`,
      dualVoice: false,
      splitRatio: 1,
      durationSec: buf.duration,
      frames,
      syllables,
      pcm,
      sampleRate: sr,
    };
    runSimulation();
    renderRail();
  } catch {
    showToast('Could not decode audio file. Try WAV or MP3.', true);
  }
}

async function triggerSkyMatch() {
  if (skyBusy) return;
  skyBusy = true;
  skyResult = { execution_id: 'pending', status: 'RUNNING' };
  renderRail();
  try {
    const { execution_id } = await startSkyMatch({
      title: activeProfile.title,
      dual_voice: activeProfile.dualVoice,
      params: simParams,
      voice_curve: activeProfile.frames,
    });
    for (let i = 0; i < 40; i++) {
      const res = await pollSkyMatch(execution_id);
      skyResult = res;
      if (activeTab === 'aws') renderRail();
      if (res.status === 'SUCCEEDED' || res.status === 'FAILED') break;
      await new Promise((r) => setTimeout(r, 900));
    }
  } catch (err) {
    skyResult = {
      execution_id: 'error',
      status: 'FAILED',
      error: err instanceof Error ? err.message : 'Unable to reach backend',
    };
  } finally {
    skyBusy = false;
    if (activeTab === 'aws') renderRail();
  }
}

function downloadBlob(data: BlobPart, mime: string, filename: string) {
  const url = URL.createObjectURL(new Blob([data], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 8192) {
    bin += String.fromCharCode(...buf.subarray(i, i + 8192));
  }
  return btoa(bin);
}

function renderRail() {
  const body = document.getElementById('rail-body')!;
  if (activeTab === 'capture') {
    const barsHtml = activeProfile.frames
      .map((f, idx) => {
        const isB = activeProfile.dualVoice && idx / activeProfile.frames.length >= activeProfile.splitRatio;
        return `<div class="env-bar ${isB ? 'voice-b' : ''}" style="height:${Math.max(8, Math.round(f.energy * 100))}%"></div>`;
      })
      .join('');

    let modeBody = '';
    if (captureMode === 'presets') {
      modeBody = `
        <div class="preset-list">
          ${presets
            .map(
              (p) => `
            <button class="preset-btn ${activeProfile.id === p.id && !loadedOpticalRecord ? 'selected' : ''}" data-preset="${esc(p.id)}">
              <div class="preset-title">
                <span>${esc(p.title)}</span>
                <span class="badge ${p.dualVoice ? 'amber' : 'cyan'}">${p.dualVoice ? 'Dual-Voice' : 'Voice'}</span>
              </div>
              <div class="preset-sub">${esc(p.subtitle)}</div>
            </button>`
            )
            .join('')}
        </div>
        <div class="card">
          <div class="section-label">Voice Energy Envelope</div>
          <div class="envelope-bars">${barsHtml}</div>
          <div class="card-copy">Each syllable peak shifts vapor density and branching during growth. Press <strong>Play Voice From Ice</strong> on the stage to listen directly from the PNG pixels.</div>
        </div>
      `;
    } else if (captureMode === 'record') {
      modeBody = `
        <div class="card">
          <div class="card-title"><span>Record a Greeting</span><span class="badge cyan">Up to 10s</span></div>
          <div class="card-copy">Speak directly into your mic to grow a one-of-a-kind snowflake sculpted by your pitch, pauses, and warmth.</div>
          <button class="btn full ${isRecording && recTarget === 'A' ? 'recording' : 'primary'}" id="btn-rec-a">
            ${isRecording && recTarget === 'A' ? '■ Stop Recording' : '● Record Voice (≤10s)'}
          </button>
          <label class="btn full" style="cursor:pointer;">
            Upload WAV or MP3
            <input type="file" id="inp-audio" accept="audio/*" hidden/>
          </label>
        </div>
        <div class="card">
          <div class="section-label">Active Acoustic Trajectory</div>
          <div class="envelope-bars">${barsHtml}</div>
        </div>
      `;
    } else if (captureMode === 'dual') {
      modeBody = `
        <div class="card">
          <div class="card-title"><span>Dual-Voice Duet</span><span class="badge amber">Core + Halo</span></div>
          <div class="card-copy">Blend two voices into one crystal: <strong>Voice A</strong> grows the inner cyan core, and <strong>Voice B</strong> grows the outer amber halo.</div>
          <div class="btn-row">
            <button class="btn full ${isRecording && recTarget === 'A' ? 'recording' : 'primary'}" id="btn-rec-a">
              ${isRecording && recTarget === 'A' ? '■ Stop Voice A' : '1. ● Record Voice A (Core)'}
            </button>
            <button class="btn full ${isRecording && recTarget === 'B' ? 'recording' : 'amber'}" id="btn-rec-b" ${!voiceAData ? 'disabled' : ''}>
              ${isRecording && recTarget === 'B' ? '■ Stop Voice B' : '2. ● Record Voice B (Halo)'}
            </button>
          </div>
          ${voiceAData ? `<div class="badge green">Voice A saved (${voiceAData.durationSec.toFixed(1)}s). Ready for Voice B</div>` : ''}
        </div>
        <div class="card">
          <div class="section-label">Dual-City Preset</div>
          ${presets
            .filter((p) => p.dualVoice)
            .map(
              (p) => `
            <button class="preset-btn ${activeProfile.id === p.id && !loadedOpticalRecord ? 'selected' : ''}" data-preset="${esc(p.id)}">
              <div class="preset-title"><span>${esc(p.title)}</span><span class="badge amber">Dual-Voice</span></div>
              <div class="preset-sub">${esc(p.subtitle)}</div>
            </button>`
            )
            .join('')}
        </div>
      `;
    } else {
      modeBody = `
        <div class="card">
          <div class="card-title"><span>Play Any Optical Ice .PNG</span><span class="badge green">Offline</span></div>
          <div class="card-copy">No server or database required. Open or drop any lossless <strong>cryonote-record-*.png</strong> to decode the etched voice straight from its pixels.</div>
          <label class="drop-card">
            <span style="font-size:20px;color:var(--ice-cyan);">⤓</span>
            <span style="font-size:13px;font-weight:600;color:var(--text-primary);">Choose Optical Ice Record (.PNG)</span>
            <span style="font-size:11.5px;color:var(--text-secondary);">or drag &amp; drop it anywhere on the snowflake stage</span>
            <input type="file" id="inp-png" accept="image/png" hidden/>
          </label>
          ${
            loadedOpticalRecord
              ? `<div class="badge green">Decoded ${loadedOpticalRecord.durationSec.toFixed(1)}s @ ${loadedOpticalRecord.sampleRate} Hz from ${loadedOpticalRecord.icePixelCount.toLocaleString()} px</div>`
              : ''
          }
        </div>
      `;
    }

    body.innerHTML = `
      <div class="rail-intro">Pick a voice keepsake, record your own, or drop a snowflake <strong>.PNG</strong> onto the stage to play it offline.</div>
      <div class="segmented" role="tablist" aria-label="Creation mode">
        <button class="seg-btn ${captureMode === 'presets' ? 'active' : ''}" data-cmode="presets">Keepsakes</button>
        <button class="seg-btn ${captureMode === 'record' ? 'active' : ''}" data-cmode="record">Record</button>
        <button class="seg-btn ${captureMode === 'dual' ? 'active' : ''}" data-cmode="dual">Dual-Voice</button>
        <button class="seg-btn ${captureMode === 'decode' ? 'active' : ''}" data-cmode="decode">Decode PNG</button>
      </div>
      ${modeBody}
      ${
        galleryItems.length
          ? `<div class="accordion">
              <button class="accordion-toggle" id="btn-toggle-archive">
                <span>Saved Cloud Archive</span>
                <span class="badge">${galleryItems.length} ${archiveOpen ? '▾' : '▸'}</span>
              </button>
              ${
                archiveOpen
                  ? `<div class="accordion-body">
                      ${galleryItems
                        .slice(0, 6)
                        .map(
                          (g) => `
                        <button class="preset-btn ${activeProfile.id === g.crystal_id ? 'selected' : ''}" data-gallery="${esc(g.crystal_id)}">
                          <div class="preset-title"><span>${esc(g.title)}</span><span class="badge">${g.dual_voice ? 'Dual' : esc(g.crystal_id.slice(-4))}</span></div>
                          <div class="preset-sub">${esc(g.morphology_class)}</div>
                        </button>`
                        )
                        .join('')}
                    </div>`
                  : ''
              }
            </div>`
          : ''
      }
    `;

    body.querySelectorAll<HTMLButtonElement>('[data-cmode]').forEach((btn) => {
      btn.onclick = () => {
        captureMode = btn.dataset.cmode as typeof captureMode;
        dualVoiceMode = captureMode === 'dual';
        renderRail();
      };
    });
    body.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
      btn.onclick = async () => {
        const found = presets.find((p) => p.id === btn.dataset.preset);
        if (found) {
          activeProfile = found;
          stopLaser();
          await hydratePresetAudio(activeProfile).catch(() => {});
          runSimulation();
          renderRail();
        }
      };
    });
    body.querySelectorAll<HTMLButtonElement>('[data-gallery]').forEach((btn) => {
      btn.onclick = () => {
        if (btn.dataset.gallery) loadCrystalById(btn.dataset.gallery);
      };
    });
    document.getElementById('btn-toggle-archive')?.addEventListener('click', () => {
      archiveOpen = !archiveOpen;
      renderRail();
    });
    document.getElementById('btn-rec-a')?.addEventListener('click', () => toggleRecord('A'));
    document.getElementById('btn-rec-b')?.addEventListener('click', () => toggleRecord('B'));
    document.getElementById('inp-audio')?.addEventListener('change', (e) => {
      const f = (e.target as HTMLInputElement).files?.[0];
      if (f) handleAudioFile(f);
    });
    document.getElementById('inp-png')?.addEventListener('change', (e) => {
      const f = (e.target as HTMLInputElement).files?.[0];
      if (f) loadOpticalPNGFile(f, f.name, true);
    });
  } else if (activeTab === 'physics') {
    const sliders: Array<{ key: keyof SimParams; label: string; hint: string; min: number; max: number; step: number }> = [
      { key: 'rho', label: 'Ambient Vapor ρ', hint: 'Higher vapor drives sprawling dendritic arms vs compact plates.', min: 0.38, max: 0.70, step: 0.01 },
      { key: 'beta', label: 'Attachment Threshold β', hint: 'Lower values lock sharp spikes faster; higher stays convex.', min: 1.10, max: 2.50, step: 0.05 },
      { key: 'kappa', label: 'Direct Freezing κ', hint: 'Splits incoming vapor between solid ice and mobile liquid.', min: 0.004, max: 0.06, step: 0.002 },
      { key: 'mu', label: 'Boundary Melt μ', hint: 'Strips excess rim mass to carve open, delicate fern gaps.', min: 0.01, max: 0.14, step: 0.005 },
      { key: 'sigma', label: 'Vapor Noise σ', hint: 'At 0, all six arms are identical. Tiny noise adds handwriting.', min: 0, max: 0.00012, step: 0.00001 },
      { key: 'steps', label: 'Growth Ticks', hint: 'Longer growth builds more ice pixels for longer audio.', min: 1000, max: 3600, step: 200 },
    ];
    body.innerHTML = `
      <div class="rail-intro">Tune the Gravner–Griffeath (2008) vapor-diffusion PDE directly, or pick a morphology preset below.</div>
      ${
        latestSnapshot
          ? `<div class="card">
              <div class="section-label">Crystal Physics Readout</div>
              <div class="btn-grid-3" style="text-align:center;">
                <div><div class="param-hint" style="margin:0;">Branching</div><strong class="param-value" id="tel-branch">${latestSnapshot.metrics.branchingIndex.toFixed(2)}</strong></div>
                <div><div class="param-hint" style="margin:0;">D₆ Symmetry</div><strong class="param-value" id="tel-sym">${latestSnapshot.metrics.symmetryScore.toFixed(3)}</strong></div>
                <div><div class="param-hint" style="margin:0;">Step</div><strong class="param-value" id="tel-step">${latestSnapshot.metrics.step} / ${latestSnapshot.metrics.totalSteps}</strong></div>
              </div>
              <div class="mono-note" id="hash-pill" style="text-align:center;">HASH: ${esc(latestSnapshot.metrics.crystalHash)}</div>
            </div>`
          : ''
      }
      <div class="btn-grid-3">
        <button class="btn sm" data-morph="plate">Sectored Plate</button>
        <button class="btn sm" data-morph="stellar">Stellar Star</button>
        <button class="btn sm" data-morph="fern">Fern Dendrite</button>
      </div>
      <div class="card">
        <div class="section-label">Diffusion &amp; Attachment Parameters</div>
        ${sliders
          .map(
            (s) => `
          <div class="param-row">
            <span class="param-label">${esc(s.label)}</span>
            <span class="param-value">${esc(simParams[s.key])}</span>
            <span class="param-hint">${esc(s.hint)}</span>
            <input type="range" data-param="${esc(s.key)}" min="${s.min}" max="${s.max}" step="${s.step}" value="${simParams[s.key]}"/>
          </div>`
          )
          .join('')}
        <button class="btn primary full" id="btn-apply-phys">Apply &amp; Regrow Crystal</button>
      </div>
    `;
    body.querySelectorAll<HTMLButtonElement>('[data-morph]').forEach((btn) => {
      btn.onclick = () => {
        const m = btn.dataset.morph;
        if (m === 'plate') Object.assign(simParams, { rho: 0.44, beta: 2.1, kappa: 0.014, mu: 0.06, steps: 2200 });
        else if (m === 'stellar') Object.assign(simParams, { rho: 0.53, beta: 1.55, kappa: 0.02, mu: 0.05, steps: 2400 });
        else Object.assign(simParams, { rho: 0.59, beta: 1.38, kappa: 0.024, mu: 0.044, steps: 2600 });
        renderRail();
        runSimulation();
      };
    });
    body.querySelectorAll<HTMLInputElement>('[data-param]').forEach((inp) => {
      inp.oninput = () => {
        const k = inp.dataset.param as keyof SimParams;
        (simParams[k] as number) = Number(inp.value);
        const valEl = inp.parentElement?.querySelector('.param-value');
        if (valEl) valEl.textContent = inp.value;
      };
    });
    document.getElementById('btn-apply-phys')!.onclick = () => runSimulation();
  } else if (activeTab === 'aws') {
    body.innerHTML = `
      <div class="rail-intro">Match your snowflake against <strong>8 real winter cloud-deck soundings</strong> using parallel C++17 AWS Lambda workers.</div>
      <div class="card">
        <div class="section-label">Serverless Pipeline</div>
        <div class="aws-flow-strip">
          <span class="aws-flow-node">API Gateway</span>
          <span class="aws-flow-arrow">→</span>
          <span class="aws-flow-node">Step Functions (8×)</span>
          <span class="aws-flow-arrow">→</span>
          <span class="aws-flow-node">C++ Lambda</span>
          <span class="aws-flow-arrow">→</span>
          <span class="aws-flow-node">DynamoDB + S3</span>
        </div>
        <button class="btn primary full" id="btn-sky-match" ${skyBusy ? 'disabled' : ''}>
          ${skyBusy ? 'Running 8 Parallel Workers…' : '⚡ Match Against Live Skies'}
        </button>
      </div>
      ${
        skyResult
          ? `${
              skyResult.matched_sounding
                ? `<div class="card hero-match">
                    <div class="section-label">Closest Atmospheric Match</div>
                    <div class="hero-city">
                      <span class="hero-city-name">${esc(skyResult.matched_sounding.location)}</span>
                      <span class="badge cyan">${esc(skyResult.matched_sounding.temp_c)}°C Deck</span>
                    </div>
                    <div class="mono-note">${esc(skyResult.matched_sounding.morphology_class)} · Completed in ${skyResult.total_elapsed_ms ? Math.round(skyResult.total_elapsed_ms) + ' ms' : '…'}</div>
                    ${skyResult.cloud_biography ? `<div class="bio-box">${esc(skyResult.cloud_biography)}</div>` : ''}
                    <div class="mono-note">Narrator: ${skyResult.narrative_source === 'bedrock' ? `Amazon Bedrock (${esc(skyResult.bedrock_model)})` : 'Deterministic Physics Narrator (fallback)'}</div>
                  </div>`
                : ''
            }
            ${
              skyResult.candidates?.length
                ? `<div class="card">
                    <div class="section-label">8 Parallel Sounding Candidates</div>
                    <table class="candidate-table">
                      <thead><tr><th>Sounding</th><th>Class</th><th>P²/4πA</th><th>ms</th></tr></thead>
                      <tbody>
                        ${skyResult.candidates
                          .map(
                            (c, i) => `
                          <tr class="${i === 0 ? 'winner' : ''}">
                            <td>${esc(c.location)} (${esc(c.temp_c)}°C)</td>
                            <td>${esc(c.morphology_class)}</td>
                            <td>${c.branching_index.toFixed(1)}</td>
                            <td>${Math.round(c.elapsed_ms)}</td>
                          </tr>`
                          )
                          .join('')}
                      </tbody>
                    </table>
                  </div>`
                : ''
            }
            ${
              skyResult.execution_arn
                ? `<details class="provenance">
                    <summary>Execution Provenance &amp; Request IDs</summary>
                    <div class="mono-note">
                      SFN Exec: ${esc(skyResult.execution_id)}<br/>
                      DynamoDB ID: ${esc(skyResult.crystal_id || '--')}<br/>
                      S3 Key: ${esc(skyResult.s3_key || '--')}<br/>
                      Weather: ${esc(skyResult.weather_source || 'december-climatology')}<br/>
                      Worker Req: ${esc(skyResult.candidates?.[0]?.aws_request_id?.slice(0, 18) || 'local')}…
                    </div>
                  </details>`
                : ''
            }
            ${skyResult.error ? `<div class="card"><div class="mono-note" style="color:#fca5a5;">${esc(skyResult.error)}</div></div>` : ''}`
          : ''
      }
    `;
    document.getElementById('btn-sky-match')!.onclick = () => triggerSkyMatch();
  } else if (activeTab === 'export') {
    const done = Boolean(latestSnapshot?.metrics.done);
    const pct = cachedOpticalRecord
      ? Math.min(100, Math.round((cachedOpticalRecord.durationSec / Math.max(0.1, cachedOpticalRecord.capacitySec)) * 100))
      : 0;
    const recMeta = cachedOpticalRecord
      ? `${cachedOpticalRecord.durationSec.toFixed(1)}s / ${cachedOpticalRecord.capacitySec.toFixed(1)}s max`
      : 'Computing capacity…';
    body.innerHTML = `
      <div class="rail-intro">Save your greeting as a lossless playable <strong>.PNG</strong>, publish a link to S3, or export a 3D-printable ornament.</div>
      <div class="card">
        <div class="card-title">
          <span>Optical Ice Record (.PNG)</span>
          <span class="badge ${cachedOpticalRecord?.truncated ? 'amber' : 'green'}">${cachedOpticalRecord ? (cachedOpticalRecord.truncated ? 'Trimmed' : '0% truncated') : 'Encoding…'}</span>
        </div>
        <div class="capacity-header">
          <span>Ice pixel voice capacity</span>
          <strong>${esc(recMeta)}</strong>
        </div>
        <div class="meter-track"><div class="meter-fill ${cachedOpticalRecord?.truncated ? 'warn' : ''}" style="width:${pct}%"></div></div>
        <div class="card-copy">
          ${cachedOpticalRecord ? `${cachedOpticalRecord.encodedSamples.toLocaleString()} samples etched into ${cachedOpticalRecord.icePixelCount.toLocaleString()} ice pixels (8 kHz μ-law). ` : ''}
          <strong>Lossless PNG only.</strong> Do not recompress as JPEG.
        </div>
        <button class="btn primary full" id="btn-png" ${!done ? 'disabled' : ''}>⬇ Download Playable .PNG</button>
      </div>

      <div class="card">
        <div class="card-title">
          <span>Publish Shareable Link</span>
          <span class="badge cyan">0 audio files</span>
        </div>
        <div class="card-copy">Uploads only <strong>crystal.png</strong> to S3. Anyone opening the link decodes the voice straight from the image pixels.</div>
        <button class="btn amber full" id="btn-share" ${!done ? 'disabled' : ''}>↗ Publish crystal.png Link</button>
        ${
          shareUrl
            ? `<div class="share-link-box">
                <a href="${esc(shareUrl)}" target="_blank" rel="noopener">${esc(shareUrl)}</a>
                <button class="btn sm" id="btn-copy-share" style="flex-shrink:0;">Copy</button>
              </div>`
            : ''
        }
      </div>

      <div class="card">
        <div class="card-title"><span>Physical Keepsake Files</span></div>
        <div class="card-copy">Turn this crystal into a 3D-printed tree ornament or a laser-cut acrylic pendant.</div>
        <div class="btn-grid-2">
          <button class="btn" id="btn-stl" ${!done ? 'disabled' : ''}>⬇ Watertight .STL</button>
          <button class="btn" id="btn-svg" ${!done ? 'disabled' : ''}>⬇ Laser .SVG</button>
        </div>
        <button class="btn sm full" id="btn-inspect-3d">Inspect Extruded Ornament in 3D</button>
      </div>
    `;
    document.getElementById('btn-png')!.onclick = async () => {
      const rec = await ensureOpticalRecord();
      if (!rec) return;
      downloadBlob(rec.pngBlob, 'image/png', `cryonote-record-${rec.hash}.png`);
      showToast('Downloaded lossless Optical Ice Record PNG.');
    };
    document.getElementById('btn-stl')!.onclick = () => {
      if (!latestSnapshot) return;
      const stl = exportWatertightSTL(latestSnapshot, 2);
      downloadBlob(stl as unknown as BlobPart, 'application/octet-stream', `cryonote-${latestSnapshot.metrics.crystalHash}.stl`);
      showToast('Downloaded watertight 3D-printable .STL.');
    };
    document.getElementById('btn-svg')!.onclick = () => {
      if (!latestSnapshot) return;
      const svg = exportLaserSVG(latestSnapshot, 2);
      downloadBlob(svg, 'image/svg+xml', `cryonote-${latestSnapshot.metrics.crystalHash}.svg`);
      showToast('Downloaded laser-cut .SVG.');
    };
    document.getElementById('btn-inspect-3d')?.addEventListener('click', () => {
      if (!is3DView) toggleViewMode();
    });
    document.getElementById('btn-share')!.onclick = async () => {
      if (!latestSnapshot) return;
      try {
        const rec = await ensureOpticalRecord();
        if (!rec) {
          showToast('Voice audio not ready yet. Cannot publish crystal.png.', true);
          return;
        }
        const svg = exportLaserSVG(latestSnapshot, 2);
        const png_b64 = await blobToBase64(rec.pngBlob);
        const res = await shareCrystal({
          title: activeProfile.title,
          crystal_hash: latestSnapshot.metrics.crystalHash,
          morphology_class: latestSnapshot.metrics.morphologyClass,
          branching_index: latestSnapshot.metrics.branchingIndex,
          radius_ratio: latestSnapshot.metrics.radiusRatio,
          symmetry_score: latestSnapshot.metrics.symmetryScore,
          dual_voice: activeProfile.dualVoice,
          split_ratio: activeProfile.splitRatio,
          syllables: activeProfile.syllables,
          params: simParams,
          voice_curve: activeProfile.frames,
          svg_text: svg,
          png_b64,
        });
        shareUrl = `${window.location.origin}/#crystal=${res.crystal_id}`;
        showToast('Published crystal.png to S3 & DynamoDB.');
        refreshGallery();
        renderRail();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Share failed', true);
      }
    };
    document.getElementById('btn-copy-share')?.addEventListener('click', () => {
      if (!shareUrl) return;
      navigator.clipboard
        .writeText(shareUrl)
        .then(() => {
          const b = document.getElementById('btn-copy-share');
          if (b) b.textContent = 'Copied!';
        })
        .catch(() => {});
    });
  }
}

document.querySelectorAll<HTMLButtonElement>('.rail-tab').forEach((tab) => {
  tab.onclick = () => {
    activeTab = tab.dataset.tab as typeof activeTab;
    document.querySelectorAll('.rail-tab').forEach((t) => t.classList.toggle('active', t === tab));
    if (activeTab === 'export') {
      ensureOpticalRecord().then(() => {
        if (activeTab === 'export') renderRail();
      });
    }
    renderRail();
  };
});

function toggleViewMode() {
  is3DView = !is3DView;
  const seg2d = document.getElementById('seg-2d');
  const seg3d = document.getElementById('seg-3d');
  if (is3DView && viewer3d.isSupported()) {
    canvas.hidden = true;
    hudCanvas.hidden = true;
    pngPreview.hidden = true;
    canvas3d.hidden = false;
    viewer3d.resize();
    if (latestSnapshot) viewer3d.setSnapshot(latestSnapshot, activeProfile.dualVoice);
    viewer3d.setActive(true);
    seg2d?.classList.remove('active');
    seg3d?.classList.add('active');
  } else {
    is3DView = false;
    viewer3d.setActive(false);
    canvas3d.hidden = true;
    canvas.hidden = false;
    if (loadedOpticalRecord) pngPreview.hidden = false;
    if (useGLStage) {
      hudCanvas.hidden = false;
      glStage.resize();
    } else {
      fallbackRenderer?.setViewMode('2d');
      fallbackRenderer?.resize();
    }
    seg2d?.classList.add('active');
    seg3d?.classList.remove('active');
  }
}

// Offline Drag-and-Drop Optical Ice Record PNG or audio file support on the stage
const dropzone = document.getElementById('stage-dropzone')!;
const dropOverlay = document.getElementById('stage-drop-overlay')!;
let dragDepth = 0;
dropzone.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
  dropOverlay.classList.add('drag-active');
});
dropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
});
dropzone.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropOverlay.classList.remove('drag-active');
});
dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  dropOverlay.classList.remove('drag-active');
  const file = e.dataTransfer?.files?.[0];
  if (!file) return;
  if (file.type === 'image/png') {
    loadOpticalPNGFile(file, file.name, true);
  } else if (file.type.startsWith('audio/')) {
    handleAudioFile(file);
  } else {
    showToast('Drop a lossless .PNG Optical Ice Record or an audio file (.wav/.mp3).', true);
  }
});

document.getElementById('btn-view-mode')!.onclick = () => toggleViewMode();
document.getElementById('btn-regrow')!.onclick = () => runSimulation();
document.getElementById('btn-laser')!.onclick = () => playFromIcePixels();
document.getElementById('btn-quick-png')!.onclick = async () => {
  const rec = await ensureOpticalRecord();
  if (!rec) {
    showToast('Wait for the snowflake to finish growing first.', true);
    return;
  }
  downloadBlob(rec.pngBlob, 'image/png', `cryonote-record-${rec.hash}.png`);
  showToast('Downloaded lossless Optical Ice Record PNG.');
};

window.addEventListener('keydown', (e) => {
  const tag = (e.target as HTMLElement | null)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  if (e.code === 'Space') {
    e.preventDefault();
    playFromIcePixels();
  } else if (e.key === 'r' || e.key === 'R') {
    runSimulation();
  } else if (e.key === '3') {
    toggleViewMode();
  }
});

// Boot sequence
(async () => {
  renderRail();
  const h = await checkHealth();
  const pill = document.getElementById('backend-pill')!;
  const label = document.getElementById('backend-label')!;
  if (h.ok) {
    pill.classList.toggle('local', h.mode === 'local');
    label.textContent = h.mode === 'local' ? 'LOCAL SERVER (C++ ENGINE)' : `AWS ${h.region.toUpperCase()} LIVE`;
  } else {
    pill.classList.add('local');
    label.textContent = 'BROWSER WORKER';
  }

  refreshGallery();

  const hashMatch = window.location.hash.match(/crystal=([a-zA-Z0-9_-]+)/);
  if (hashMatch) {
    await loadCrystalById(hashMatch[1]);
  } else {
    if (viewer3d.isSupported() && !is3DView) toggleViewMode();
    await hydratePresetAudio(activeProfile).catch(() => {});
    runSimulation();
    renderRail();
  }
})();
