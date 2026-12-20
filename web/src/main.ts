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
let activeTab: 'capture' | 'physics' | 'aws' | 'export' = 'capture';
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
        <span>CRYONOTE</span>
        <span class="brand-sub">Freeze a loved one's voice inside a playable snowflake .PNG</span>
      </div>
      <div class="header-badges">
        <span class="pill" id="backend-pill"><span class="dot"></span><span id="backend-label">Checking AWS...</span></span>
        <span class="pill" id="hash-pill">HASH: ——</span>
      </div>
    </header>

    <main class="stage-pane" id="stage-dropzone">
      <div class="stage-canvas-wrap">
        <canvas id="cryo-canvas"></canvas>
        <img id="optical-png-preview" hidden alt="Loaded Optical Ice Record" style="position:absolute;inset:0;width:100%;height:100%;object-fit:contain;pointer-events:none;"/>
        <canvas id="cryo-hud-canvas"></canvas>
        <canvas id="cryo-3d-canvas" hidden></canvas>
        <div class="stage-overlay-top">
          <div class="reticle-readout" id="stage-readout">
            SPECIMEN: <strong id="specimen-title">${esc(activeProfile.title)}</strong><br/>
            CLASS: <strong id="specimen-class">Nucleating…</strong> · DUAL: <span class="amber" id="specimen-dual">OFF</span>
          </div>
          <div class="reticle-readout" id="laser-readout">
            OPTICAL SCANNER: <strong id="laser-state">STANDBY</strong>
          </div>
        </div>
      </div>

      <div class="stage-controls">
        <div class="telemetry-strip">
          <div class="telemetry-item"><span>Frozen Cells</span><strong id="tel-frozen">0</strong></div>
          <div class="telemetry-item"><span>Branching (P²/4πA)</span><strong id="tel-branch">1.00</strong></div>
          <div class="telemetry-item"><span>D₆ Symmetry</span><strong id="tel-sym">1.000</strong></div>
          <div class="telemetry-item"><span>Radius</span><strong id="tel-rad">0%</strong></div>
          <div class="telemetry-item"><span>Step</span><strong id="tel-step">0 / ${simParams.steps}</strong></div>
        </div>
        <div class="laser-controls">
          <button class="btn" id="btn-view-mode" title="Toggle 2D Cryomicrograph / 3D Ornament Orbit">2D / 3D Relief</button>
          <button class="btn amber" id="btn-laser">▶ Play From Ice Pixels</button>
          <button class="btn primary" id="btn-regrow">↻ Regrow</button>
        </div>
      </div>
    </main>

    <aside class="rail-pane">
      <nav class="rail-tabs" role="tablist">
        <button class="rail-tab active" role="tab" data-tab="capture">1. Capture</button>
        <button class="rail-tab" role="tab" data-tab="physics">2. Physics</button>
        <button class="rail-tab" role="tab" data-tab="aws">3. AWS Sky</button>
        <button class="rail-tab" role="tab" data-tab="export">4. Export</button>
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
  if (useGLStage) {
    // Worker ran the full PDE off-thread with zero mid-sim stalls.
    // Animate the birth-time channel smoothly on the GPU at locked 60 FPS.
    glStage.setSnapshot(snap, activeProfile.syllables, activeProfile.dualVoice, 0.0);
    updateTelemetry(snap);
    const m = snap.metrics;
    const t0 = performance.now();
    const durationMs = 2400;
    const tick = (now: number) => {
      const linear = Math.min(1, (now - t0) / durationMs);
      const eased = 1 - Math.pow(1 - linear, 1.25);
      glStage.setGrowthProgress(eased);
      (document.getElementById('tel-frozen')!).textContent = Math.round(m.frozenCount * eased).toLocaleString();
      (document.getElementById('tel-rad')!).textContent = `${Math.round(m.radiusRatio * eased * 100)}%`;
      (document.getElementById('tel-step')!).textContent = `${Math.round(m.step * eased)} / ${m.totalSteps}`;
      if (linear < 1) {
        growthRaf = requestAnimationFrame(tick);
      } else {
        growthRaf = 0;
        glStage.setGrowthProgress(1.0);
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
  (document.getElementById('tel-frozen')!).textContent = m.frozenCount.toLocaleString();
  (document.getElementById('tel-branch')!).textContent = m.branchingIndex.toFixed(2);
  (document.getElementById('tel-sym')!).textContent = m.symmetryScore.toFixed(3);
  (document.getElementById('tel-rad')!).textContent = `${Math.round(m.radiusRatio * 100)}%`;
  (document.getElementById('tel-step')!).textContent = `${m.step} / ${m.totalSteps}`;
  (document.getElementById('specimen-title')!).textContent = loadedOpticalRecord ? loadedOpticalRecord.filename : activeProfile.title;
  (document.getElementById('specimen-class')!).textContent = m.morphologyClass;
  (document.getElementById('specimen-dual')!).textContent = activeProfile.dualVoice ? 'ON (A+B)' : 'OFF';
  (document.getElementById('hash-pill')!).textContent = `HASH: ${m.crystalHash}`;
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
  (document.getElementById('laser-state')!).textContent = 'STANDBY';
  (document.getElementById('btn-laser')!).textContent = '▶ Play From Ice Pixels';
}

async function playFromIcePixels() {
  if (laserRaf || isDecoding) {
    stopLaser();
    return;
  }
  if (is3DView) toggleViewMode();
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
  (document.getElementById('laser-state')!).textContent = 'DECODING SPIRAL';
  (document.getElementById('btn-laser')!).textContent = '■ Stop Playback';

  const tick = (now: number) => {
    const t = (now - start) / durMs;
    if (t >= 1) {
      stopLaser();
      return;
    }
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
    showToast(`Crystal ${id} not found — showing default specimen.`, true);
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

    body.innerHTML = `
      <div>
        <div class="section-label">Warm Voice Keepsakes (Polly Neural Presets)</div>
        <div class="preset-list">
          ${presets
            .map(
              (p) => `
            <button class="preset-btn ${activeProfile.id === p.id && !loadedOpticalRecord ? 'selected' : ''}" data-preset="${esc(p.id)}">
              <div class="preset-title"><span>${esc(p.title)}</span><span>${p.dualVoice ? 'DUAL' : 'VOICE'}</span></div>
              <div class="preset-sub">${esc(p.subtitle)}</div>
            </button>`
            )
            .join('')}
        </div>
      </div>

      <div class="card">
        <div class="section-label">Record Loved One's Voice / Dual-Voice</div>
        <label class="mono-note" style="display:flex;align-items:center;gap:8px;cursor:pointer;">
          <input type="checkbox" id="chk-dual" ${dualVoiceMode ? 'checked' : ''}/>
          Dual-Voice Duet (Voice A inner core + Voice B outer halo)
        </label>
        <div class="btn-row">
          <button class="btn ${isRecording && recTarget === 'A' ? 'recording' : 'primary'}" id="btn-rec-a">
            ${isRecording && recTarget === 'A' ? '■ Stop Voice A' : dualVoiceMode ? '● Record Voice A (Core)' : '● Record Voice (≤10s)'}
          </button>
          ${
            dualVoiceMode
              ? `<button class="btn ${isRecording && recTarget === 'B' ? 'recording' : 'amber'}" id="btn-rec-b" ${!voiceAData ? 'disabled' : ''}>
                  ${isRecording && recTarget === 'B' ? '■ Stop Voice B' : '● Record Voice B (Halo)'}
                </button>`
              : ''
          }
          <label class="btn" style="cursor:pointer;">
            Upload WAV/MP3
            <input type="file" id="inp-audio" accept="audio/*" hidden/>
          </label>
        </div>
        ${voiceAData && dualVoiceMode ? `<div class="mono-note" style="color:var(--ok-green);">Voice A saved (${voiceAData.durationSec.toFixed(1)}s). Record Voice B next.</div>` : ''}
      </div>

      <div class="card">
        <div class="section-label">Decode Optical Ice Record (.PNG) Offline</div>
        <div class="mono-note">
          Drop any <strong>cryonote-record-*.png</strong> onto the stage—or load it here—to play the etched voice straight from the pixels with zero internet.
        </div>
        <div class="btn-row">
          <label class="btn amber" style="cursor:pointer;">
            Load Optical Ice .PNG
            <input type="file" id="inp-png" accept="image/png" hidden/>
          </label>
        </div>
        ${
          loadedOpticalRecord
            ? `<div class="mono-note" style="color:var(--ok-green);">Decoded ${loadedOpticalRecord.durationSec.toFixed(1)}s @ ${loadedOpticalRecord.sampleRate} Hz from ${loadedOpticalRecord.icePixelCount.toLocaleString()} ice pixels. Press Play!</div>`
            : ''
        }
      </div>

      <div class="card">
        <div class="section-label">Acoustic Trajectory (48 Frames)</div>
        <div class="envelope-bars">${barsHtml}</div>
      </div>

      ${
        galleryItems.length
          ? `<div class="card">
              <div class="section-label">Live DynamoDB Crystal Archive (${galleryItems.length})</div>
              <div class="preset-list">
                ${galleryItems
                  .slice(0, 6)
                  .map(
                    (g) => `
                  <button class="preset-btn ${activeProfile.id === g.crystal_id ? 'selected' : ''}" data-gallery="${esc(g.crystal_id)}">
                    <div class="preset-title"><span>${esc(g.title)}</span><span>${g.dual_voice ? 'DUAL' : esc(g.crystal_id.slice(-4))}</span></div>
                    <div class="preset-sub">${esc(g.morphology_class)} · ${esc(g.crystal_hash)}</div>
                  </button>`
                  )
                  .join('')}
              </div>
            </div>`
          : ''
      }
    `;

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
    (document.getElementById('chk-dual') as HTMLInputElement).onchange = (e) => {
      dualVoiceMode = (e.target as HTMLInputElement).checked;
      renderRail();
    };
    document.getElementById('btn-rec-a')!.onclick = () => toggleRecord('A');
    document.getElementById('btn-rec-b')?.addEventListener('click', () => toggleRecord('B'));
    (document.getElementById('inp-audio') as HTMLInputElement).onchange = (e) => {
      const f = (e.target as HTMLInputElement).files?.[0];
      if (f) handleAudioFile(f);
    };
    (document.getElementById('inp-png') as HTMLInputElement).onchange = (e) => {
      const f = (e.target as HTMLInputElement).files?.[0];
      if (f) loadOpticalPNGFile(f, f.name, true);
    };
  } else if (activeTab === 'physics') {
    const sliders: Array<{ key: keyof SimParams; label: string; min: number; max: number; step: number }> = [
      { key: 'rho', label: 'Ambient Vapor ρ', min: 0.38, max: 0.70, step: 0.01 },
      { key: 'beta', label: 'Attachment β', min: 1.10, max: 2.50, step: 0.05 },
      { key: 'kappa', label: 'Direct Freeze κ', min: 0.004, max: 0.06, step: 0.002 },
      { key: 'mu', label: 'Boundary Melt μ', min: 0.01, max: 0.14, step: 0.005 },
      { key: 'sigma', label: 'Vapor Noise σ', min: 0, max: 0.00012, step: 0.00001 },
      { key: 'steps', label: 'Growth Ticks', min: 1000, max: 3600, step: 200 },
    ];
    body.innerHTML = `
      <div class="card">
        <div class="section-label">Gravner–Griffeath (2008) PDE Parameters</div>
        ${sliders
          .map(
            (s) => `
          <div class="param-row">
            <span>${esc(s.label)}</span>
            <span>${esc(simParams[s.key])}</span>
            <input type="range" data-param="${esc(s.key)}" min="${s.min}" max="${s.max}" step="${s.step}" value="${simParams[s.key]}"/>
          </div>`
          )
          .join('')}
        <div class="btn-row">
          <button class="btn primary" id="btn-apply-phys">Apply & Regrow</button>
        </div>
      </div>
    `;
    body.querySelectorAll<HTMLInputElement>('[data-param]').forEach((inp) => {
      inp.oninput = () => {
        const k = inp.dataset.param as keyof SimParams;
        (simParams[k] as number) = Number(inp.value);
        inp.previousElementSibling!.textContent = inp.value;
      };
    });
    document.getElementById('btn-apply-phys')!.onclick = () => runSimulation();
  } else if (activeTab === 'aws') {
    body.innerHTML = `
      <div class="card">
        <div class="section-label">Inverse Sky Matching (AWS Step Functions Map)</div>
        <div class="aws-flow-strip">
          <span class="aws-flow-node">API Gateway</span> →
          <span class="aws-flow-node">Step Functions (8×)</span> →
          <span class="aws-flow-node">C++ Lambda</span> →
          <span class="aws-flow-node">DynamoDB + S3 + Bedrock</span>
        </div>
        <div class="mono-note">
          Fans out 8 winter cloud-deck soundings (Open-Meteo live weather + climatology) across parallel C++17 Lambda workers, logs provenance to DynamoDB + S3, and authors a grounded Cloud Biography.
        </div>
        <div class="btn-row">
          <button class="btn primary" id="btn-sky-match" ${skyBusy ? 'disabled' : ''}>
            ${skyBusy ? 'Running 8 Lambda Workers…' : '⚡ Run AWS Sky Match'}
          </button>
        </div>
      </div>
      ${
        skyResult
          ? `<div class="card">
              <div class="section-label">Execution: ${esc(skyResult.status)} (${skyResult.total_elapsed_ms ? Math.round(skyResult.total_elapsed_ms) + ' ms' : '…'})</div>
              ${
                skyResult.matched_sounding
                  ? `<div class="mono-note">Closest Sky: <strong style="color:var(--ice-cyan)">${esc(skyResult.matched_sounding.location)} (${esc(skyResult.matched_sounding.temp_c)}°C cloud deck)</strong> · ${esc(skyResult.matched_sounding.morphology_class)}</div>`
                  : ''
              }
              ${
                skyResult.cloud_biography
                  ? `<div class="bio-box">${esc(skyResult.cloud_biography)}</div>
                     <div class="mono-note">Source: ${skyResult.narrative_source === 'bedrock' ? `Amazon Bedrock (${esc(skyResult.bedrock_model)})` : 'Deterministic Physics Narrator (fallback)'}</div>`
                  : ''
              }
              ${
                skyResult.candidates?.length
                  ? `<table class="candidate-table">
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
                    </table>`
                  : ''
              }
              ${
                skyResult.execution_arn
                  ? `<div class="card" style="padding:8px;gap:4px;margin-top:4px;">
                      <div class="section-label" style="margin-bottom:2px;">AWS Execution Provenance</div>
                      <div class="mono-note" style="font-size:10px;word-break:break-all;">
                        SFN Exec: ${esc(skyResult.execution_id)}<br/>
                        DynamoDB ID: ${esc(skyResult.crystal_id || '—')}<br/>
                        S3 Key: ${esc(skyResult.s3_key || '—')}<br/>
                        Weather: ${esc(skyResult.weather_source || 'december-climatology')}<br/>
                        Worker Req: ${esc(skyResult.candidates?.[0]?.aws_request_id?.slice(0, 18) || 'local')}…
                      </div>
                    </div>`
                  : ''
              }
              ${skyResult.error ? `<div class="mono-note" style="color:#fca5a5;">${esc(skyResult.error)}</div>` : ''}
            </div>`
          : ''
      }
    `;
    document.getElementById('btn-sky-match')!.onclick = () => triggerSkyMatch();
  } else if (activeTab === 'export') {
    const done = Boolean(latestSnapshot?.metrics.done);
    const recInfo = cachedOpticalRecord
      ? `${cachedOpticalRecord.encodedSamples.toLocaleString()} samples etched into ${cachedOpticalRecord.icePixelCount.toLocaleString()} ice pixels · 8 kHz μ-law (${cachedOpticalRecord.durationSec.toFixed(1)}s / ${cachedOpticalRecord.capacitySec.toFixed(1)}s max).`
      : 'Computing 1024×1024 Optical Ice Record…';
    const truncWarn = cachedOpticalRecord?.truncated
      ? `<div class="mono-note" style="color:#fca5a5;">Warning: Audio exceeded pixel capacity (${cachedOpticalRecord.capacitySec.toFixed(1)}s). Increase Growth Ticks in Physics tab.</div>`
      : cachedOpticalRecord
        ? `<div class="mono-note" style="color:var(--ok-green);">100% of voice fits cleanly inside the snowflake PNG (0% truncated).</div>`
        : '';
    body.innerHTML = `
      <div class="card">
        <div class="section-label">Optical Ice Record (.PNG) — Playable Keepsake</div>
        <div class="mono-note">${esc(recInfo)}</div>
        ${truncWarn}
        <div class="mono-note" style="color:var(--amber-gold);">Lossless PNG only — do not recompress as JPEG.</div>
        <div class="btn-row">
          <button class="btn primary" id="btn-png" ${!done ? 'disabled' : ''}>⬇ Download Optical Ice Record (.PNG)</button>
        </div>
      </div>
      <div class="card">
        <div class="section-label">3D Print & Laser-Cut Ornaments</div>
        <div class="btn-row">
          <button class="btn" id="btn-stl" ${!done ? 'disabled' : ''}>⬇ Watertight .STL</button>
          <button class="btn" id="btn-svg" ${!done ? 'disabled' : ''}>⬇ Laser .SVG</button>
        </div>
      </div>
      <div class="card">
        <div class="section-label">Share Optical Ice Record via S3</div>
        <div class="mono-note">Uploads <strong>crystal.png</strong> to S3 (zero audio files stored). Anyone opening the link decodes the voice straight from the PNG pixels.</div>
        <div class="btn-row">
          <button class="btn amber" id="btn-share" ${!done ? 'disabled' : ''}>↗ Publish crystal.png Link</button>
        </div>
        ${
          shareUrl
            ? `<div class="share-link-box" style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                <a href="${esc(shareUrl)}" target="_blank" rel="noopener" style="color:var(--ice-cyan);text-decoration:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(shareUrl)}</a>
                <button class="btn" id="btn-copy-share" style="padding:4px 8px;flex-shrink:0;">Copy</button>
              </div>`
            : ''
        }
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
    document.getElementById('btn-share')!.onclick = async () => {
      if (!latestSnapshot) return;
      try {
        const rec = await ensureOpticalRecord();
        if (!rec) {
          showToast('Voice audio not ready yet — cannot publish crystal.png.', true);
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
  if (is3DView && viewer3d.isSupported()) {
    stopLaser();
    canvas.hidden = true;
    hudCanvas.hidden = true;
    pngPreview.hidden = true;
    canvas3d.hidden = false;
    viewer3d.resize();
    if (latestSnapshot) viewer3d.setSnapshot(latestSnapshot, activeProfile.dualVoice);
    viewer3d.setActive(true);
    document.getElementById('btn-view-mode')!.textContent = '3D Orbit (Active)';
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
    document.getElementById('btn-view-mode')!.textContent = '2D / 3D Relief';
  }
}

// Offline Drag-and-Drop Optical Ice Record PNG or audio file support on the stage
const dropzone = document.getElementById('stage-dropzone')!;
dropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
});
dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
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
    await hydratePresetAudio(activeProfile).catch(() => {});
    runSimulation();
    renderRail();
  }
})();
