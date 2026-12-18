import './styles.css';
import { combineDualVoice, extractFramesFromBuffer, getBuiltinPresets } from './audio/analyzer';
import { checkHealth, fetchCrystal, fetchGallery, pollSkyMatch, shareCrystal, startSkyMatch } from './api/awsClient';
import { exportLaserSVG, exportWatertightSTL } from './export/ornamentExport';
import { CryoStageRenderer } from './render/cryoStage';
import { CryoWebGLStage } from './render/cryoWebGLStage';
import { Ornament3DViewer } from './render/ornament3d';
import type { CrystalGridSnapshot, GalleryItem, SimParams, SkyMatchResult, SyllableMarker, VoiceProfile } from './types';

const presets = getBuiltinPresets();
let activeProfile: VoiceProfile = presets[0];
let activeTab: 'capture' | 'physics' | 'aws' | 'export' = 'capture';
let dualVoiceMode = false;
let voiceAData: { frames: VoiceProfile['frames']; syllables: VoiceProfile['syllables']; durationSec: number; url?: string } | null = null;
let isRecording = false;
let recTarget: 'A' | 'B' = 'A';
let mediaRecorder: MediaRecorder | null = null;
let recChunks: Blob[] = [];

const simParams: SimParams = {
  gridSize: 224,
  steps: 1800,
  rho: 0.56,
  beta: 1.48,
  alpha: 0.14,
  theta: 0.025,
  kappa: 0.022,
  mu: 0.048,
  gamma: 0.0001,
  sigma: 0.00003,
};

let latestSnapshot: CrystalGridSnapshot | null = null;
let skyResult: SkyMatchResult | null = null;
let skyBusy = false;
let shareUrl: string | null = null;
let galleryItems: GalleryItem[] = [];
let chimeEnabled = true;

// Audio & Polar Laser playback state
let activeAudio: HTMLAudioElement | null = null;
let laserRaf = 0;
let chimeCtx: AudioContext | null = null;
let chimeOsc: OscillatorNode | null = null;
let chimeGain: GainNode | null = null;

const app = document.getElementById('app')!;
app.innerHTML = `
  <div class="lab-shell">
    <header class="lab-header">
      <div class="brand">
        <div class="brand-mark"></div>
        <span>CRYONOTE</span>
        <span class="brand-sub">OPTICAL CRYOMICROSCOPY · GRAVNER–GRIFFEATH (2008)</span>
      </div>
      <div class="header-badges">
        <span class="pill" id="backend-pill"><span class="dot"></span><span id="backend-label">Checking AWS...</span></span>
        <span class="pill" id="hash-pill">HASH: ——</span>
      </div>
    </header>

    <main class="stage-pane">
      <div class="stage-canvas-wrap">
        <canvas id="cryo-canvas"></canvas>
        <canvas id="cryo-hud-canvas"></canvas>
        <canvas id="cryo-3d-canvas" hidden></canvas>
        <div class="stage-overlay-top">
          <div class="reticle-readout" id="stage-readout">
            SPECIMEN: <strong id="specimen-title">${activeProfile.title}</strong><br/>
            CLASS: <strong id="specimen-class">Nucleating…</strong> · DUAL: <span class="amber" id="specimen-dual">OFF</span>
          </div>
          <div class="reticle-readout" id="laser-readout">
            POLAR LASER: <strong id="laser-state">STANDBY</strong>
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
          <button class="btn" id="btn-view-mode" title="Toggle 2D Cryomicrograph / 3D Ornament Relief">2D / 3D Relief</button>
          <button class="btn amber" id="btn-laser">▶ Polar Laser Sweep</button>
          <button class="btn primary" id="btn-regrow">↻ Regrow</button>
        </div>
      </div>
    </main>

    <aside class="rail-pane">
      <nav class="rail-tabs">
        <button class="rail-tab active" data-tab="capture">1. Capture</button>
        <button class="rail-tab" data-tab="physics">2. Physics</button>
        <button class="rail-tab" data-tab="aws">3. AWS Sky</button>
        <button class="rail-tab" data-tab="export">4. Export</button>
      </nav>
      <div class="rail-body" id="rail-body"></div>
    </aside>
  </div>
`;

const canvas = document.getElementById('cryo-canvas') as HTMLCanvasElement;
const hudCanvas = document.getElementById('cryo-hud-canvas') as HTMLCanvasElement;
const canvas3d = document.getElementById('cryo-3d-canvas') as HTMLCanvasElement;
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
  latestSnapshot = ev.data;
  if (useGLStage) glStage.setSnapshot(ev.data, activeProfile.syllables, activeProfile.dualVoice);
  else fallbackRenderer?.setSnapshot(ev.data, activeProfile.syllables, activeProfile.dualVoice);
  if (ev.data.metrics.done && viewer3d.isSupported()) {
    viewer3d.setSnapshot(ev.data, activeProfile.dualVoice);
  }
  updateTelemetry(ev.data);
};

function updateTelemetry(snap: CrystalGridSnapshot) {
  const m = snap.metrics;
  (document.getElementById('tel-frozen')!).textContent = m.frozenCount.toLocaleString();
  (document.getElementById('tel-branch')!).textContent = m.branchingIndex.toFixed(2);
  (document.getElementById('tel-sym')!).textContent = m.symmetryScore.toFixed(3);
  (document.getElementById('tel-rad')!).textContent = `${Math.round(m.radiusRatio * 100)}%`;
  (document.getElementById('tel-step')!).textContent = `${m.step} / ${m.totalSteps}`;
  (document.getElementById('specimen-title')!).textContent = activeProfile.title;
  (document.getElementById('specimen-class')!).textContent = m.morphologyClass;
  (document.getElementById('specimen-dual')!).textContent = activeProfile.dualVoice ? 'ON (A+B)' : 'OFF';
  (document.getElementById('hash-pill')!).textContent = `HASH: ${m.crystalHash}`;
}

function runSimulation() {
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
  if (activeAudio) {
    activeAudio.pause();
    activeAudio = null;
  }
  if (chimeGain && chimeCtx) {
    try {
      chimeGain.gain.setTargetAtTime(0, chimeCtx.currentTime, 0.02);
      chimeOsc?.stop(chimeCtx.currentTime + 0.05);
    } catch {
      // ignore
    }
    chimeOsc = null;
    chimeGain = null;
  }
  if (laserRaf) {
    cancelAnimationFrame(laserRaf);
    laserRaf = 0;
  }
  if (useGLStage) glStage.setLaserAngle(-1);
  else fallbackRenderer?.setLaserAngle(-1);
  (document.getElementById('laser-state')!).textContent = 'STANDBY';
  (document.getElementById('btn-laser')!).textContent = '▶ Polar Laser Sweep';
}

function startLaserSweep() {
  if (laserRaf) {
    stopLaser();
    return;
  }
  if (is3DView) {
    toggleViewMode();
  }
  const durMs = Math.max(2500, activeProfile.durationSec * 1000);
  const start = performance.now();
  (document.getElementById('laser-state')!).textContent = 'SCANNING 360°';
  (document.getElementById('btn-laser')!).textContent = '■ Stop Sweep';

  if (activeProfile.audioUrlA) {
    activeAudio = new Audio(activeProfile.audioUrlA);
    activeAudio.play().catch(() => {});
  }

  if (chimeEnabled) {
    try {
      chimeCtx = chimeCtx || new AudioContext();
      if (chimeCtx.state === 'suspended') chimeCtx.resume().catch(() => {});
      chimeOsc = chimeCtx.createOscillator();
      chimeGain = chimeCtx.createGain();
      chimeOsc.type = 'sine';
      chimeOsc.frequency.value = 523.25;
      chimeGain.gain.value = 0.03;
      chimeOsc.connect(chimeGain);
      chimeGain.connect(chimeCtx.destination);
      chimeOsc.start();
    } catch {
      // ignore audio autoplay restrictions
    }
  }

  const tick = (now: number) => {
    const t = (now - start) / durMs;
    if (t >= 1) {
      stopLaser();
      return;
    }
    const ang = t * Math.PI * 2;
    if (useGLStage) glStage.setLaserAngle(ang);
    else fallbackRenderer?.setLaserAngle(ang);
    if (chimeOsc && chimeGain && chimeCtx) {
      const contour = useGLStage ? glStage.getContourAtAngle(ang) : (fallbackRenderer?.getContourAtAngle(ang) ?? 0);
      chimeOsc.frequency.setTargetAtTime(440 + contour * 660, chimeCtx.currentTime, 0.02);
      chimeGain.gain.setTargetAtTime(0.015 + contour * 0.045, chimeCtx.currentTime, 0.02);
    }
    laserRaf = requestAnimationFrame(tick);
  };
  laserRaf = requestAnimationFrame(tick);
}

async function loadCrystalById(id: string) {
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
    stopLaser();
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
    mediaRecorder = new MediaRecorder(stream);
    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) recChunks.push(e.data);
    };
    mediaRecorder.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(recChunks, { type: 'audio/webm' });
      const url = URL.createObjectURL(blob);
      const ctx = new AudioContext();
      const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
      const { frames, syllables } = extractFramesFromBuffer(buf);
      if (dualVoiceMode && recTarget === 'A') {
        voiceAData = { frames, syllables, durationSec: buf.duration, url };
        renderRail();
        return;
      }
      if (dualVoiceMode && recTarget === 'B' && voiceAData) {
        activeProfile = combineDualVoice(voiceAData, { frames, syllables, durationSec: buf.duration, url });
      } else {
        activeProfile = {
          id: `mic-${Date.now()}`,
          title: 'Live Voice Crystal',
          subtitle: `${buf.duration.toFixed(1)}s captured greeting`,
          dualVoice: false,
          splitRatio: 1,
          durationSec: buf.duration,
          frames,
          syllables,
          audioUrlA: url,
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
    alert('Microphone access was denied or unavailable. Use a preset or upload an audio file.');
  }
}

async function handleAudioFile(file: File) {
  const ctx = new AudioContext();
  const buf = await ctx.decodeAudioData(await file.arrayBuffer());
  const url = URL.createObjectURL(file);
  const { frames, syllables } = extractFramesFromBuffer(buf);
  activeProfile = {
    id: `file-${Date.now()}`,
    title: file.name.replace(/\.[^.]+$/, ''),
    subtitle: `${buf.duration.toFixed(1)}s uploaded audio`,
    dualVoice: false,
    splitRatio: 1,
    durationSec: buf.duration,
    frames,
    syllables,
    audioUrlA: url,
  };
  runSimulation();
  renderRail();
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
      renderRail();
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
    renderRail();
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
        <div class="section-label">1-Click Festive Voice Specimens</div>
        <div class="preset-list">
          ${presets
            .map(
              (p) => `
            <button class="preset-btn ${activeProfile.id === p.id ? 'selected' : ''}" data-preset="${p.id}">
              <div class="preset-title"><span>${p.title}</span><span>${p.dualVoice ? 'DUAL' : 'SOLO'}</span></div>
              <div class="preset-sub">${p.subtitle}</div>
            </button>`
            )
            .join('')}
        </div>
      </div>

      <div class="card">
        <div class="section-label">Microphone & Dual-Voice Interference</div>
        <label class="mono-note" style="display:flex;align-items:center;gap:8px;cursor:pointer;">
          <input type="checkbox" id="chk-dual" ${dualVoiceMode ? 'checked' : ''}/>
          Dual-Voice Mode (Voice A inner core + Voice B outer halo)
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
        ${voiceAData && dualVoiceMode ? `<div class="mono-note">Voice A captured (${voiceAData.durationSec.toFixed(1)}s). Now record Voice B.</div>` : ''}
      </div>

      <div class="card">
        <div class="section-label" style="display:flex;justify-content:space-between;align-items:center;">
          <span>Acoustic Trajectory (48 Frames)</span>
          <label style="cursor:pointer;color:var(--text-secondary);">
            <input type="checkbox" id="chk-chime" ${chimeEnabled ? 'checked' : ''}/> Crystal Chime
          </label>
        </div>
        <div class="envelope-bars">${barsHtml}</div>
        <div class="mono-note">
          Energy → supersaturation (ρ); sharpness → attachment (β); breath noise → symmetry breaking (σ).
        </div>
      </div>

      ${
        galleryItems.length
          ? `<div class="card">
              <div class="section-label">Live DynamoDB Crystal Archive (${galleryItems.length})</div>
              <div class="preset-list">
                ${galleryItems
                  .slice(0, 5)
                  .map(
                    (g) => `
                  <button class="preset-btn ${activeProfile.id === g.crystal_id ? 'selected' : ''}" data-gallery="${g.crystal_id}">
                    <div class="preset-title"><span>${g.title}</span><span>${g.dual_voice ? 'DUAL' : g.crystal_id.slice(-4)}</span></div>
                    <div class="preset-sub">${g.morphology_class} · ${g.crystal_hash}</div>
                  </button>`
                  )
                  .join('')}
              </div>
            </div>`
          : ''
      }
    `;

    body.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
      btn.onclick = () => {
        const found = presets.find((p) => p.id === btn.dataset.preset);
        if (found) {
          activeProfile = found;
          stopLaser();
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
      voiceAData = null;
      renderRail();
    };
    (document.getElementById('chk-chime') as HTMLInputElement).onchange = (e) => {
      chimeEnabled = (e.target as HTMLInputElement).checked;
    };
    document.getElementById('btn-rec-a')!.onclick = () => toggleRecord('A');
    document.getElementById('btn-rec-b')?.addEventListener('click', () => toggleRecord('B'));
    (document.getElementById('inp-audio') as HTMLInputElement).onchange = (e) => {
      const f = (e.target as HTMLInputElement).files?.[0];
      if (f) handleAudioFile(f);
    };
  } else if (activeTab === 'physics') {
    const sliders: Array<{ key: keyof SimParams; label: string; min: number; max: number; step: number }> = [
      { key: 'rho', label: 'Ambient Vapor ρ', min: 0.38, max: 0.70, step: 0.01 },
      { key: 'beta', label: 'Attachment β', min: 1.10, max: 2.50, step: 0.05 },
      { key: 'kappa', label: 'Direct Freeze κ', min: 0.004, max: 0.06, step: 0.002 },
      { key: 'mu', label: 'Boundary Melt μ', min: 0.01, max: 0.14, step: 0.005 },
      { key: 'sigma', label: 'Vapor Noise σ', min: 0, max: 0.00012, step: 0.00001 },
      { key: 'steps', label: 'Growth Ticks', min: 800, max: 2600, step: 200 },
    ];
    body.innerHTML = `
      <div class="card">
        <div class="section-label">Gravner–Griffeath (2008) PDE Parameters</div>
        ${sliders
          .map(
            (s) => `
          <div class="param-row">
            <span>${s.label}</span>
            <span>${simParams[s.key]}</span>
            <input type="range" data-param="${s.key}" min="${s.min}" max="${s.max}" step="${s.step}" value="${simParams[s.key]}"/>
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
          Fans out 8 winter atmospheric soundings (live Open-Meteo temperatures + December climatology) across parallel C++ Lambda workers, logs provenance to DynamoDB + S3, and authors a grounded Cloud Biography.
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
              <div class="section-label">Execution: ${skyResult.status} (${skyResult.total_elapsed_ms ? Math.round(skyResult.total_elapsed_ms) + ' ms' : '…'})</div>
              ${
                skyResult.matched_sounding
                  ? `<div class="mono-note">Closest Sky: <strong style="color:var(--ice-cyan)">${skyResult.matched_sounding.location} (${skyResult.matched_sounding.temp_c}°C)</strong> · ${skyResult.matched_sounding.morphology_class}</div>`
                  : ''
              }
              ${
                skyResult.cloud_biography
                  ? `<div class="bio-box">${skyResult.cloud_biography}</div>
                     <div class="mono-note">Source: ${skyResult.narrative_source === 'bedrock' ? `Amazon Bedrock (${skyResult.bedrock_model})` : 'Deterministic Physics Narrator (fallback)'}</div>`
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
                            <td>${c.location} (${c.temp_c}°C)</td>
                            <td>${c.morphology_class}</td>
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
                        SFN Exec: ${skyResult.execution_id}<br/>
                        DynamoDB ID: ${skyResult.crystal_id || '—'}<br/>
                        S3 Key: ${skyResult.s3_key || '—'}<br/>
                        Weather: ${skyResult.weather_source || 'december-climatology'}<br/>
                        Worker Req: ${skyResult.candidates?.[0]?.aws_request_id?.slice(0, 18) || 'local'}…
                      </div>
                    </div>`
                  : ''
              }
              ${skyResult.error ? `<div class="mono-note" style="color:#fca5a5;">${skyResult.error}</div>` : ''}
            </div>`
          : ''
      }
    `;
    document.getElementById('btn-sky-match')!.onclick = () => triggerSkyMatch();
  } else if (activeTab === 'export') {
    body.innerHTML = `
      <div class="card">
        <div class="section-label">Physical Ornament Export (2.5D Dilation Clamp)</div>
        <div class="mono-note">
          Applies a 2-cell morphological dilation clamp so thin dendritic necks survive 3D printing and laser cutting, plus a top hanging eyelet. Use <strong>2D / 3D Relief</strong> below the stage to preview extrusion.
        </div>
        <div class="btn-row">
          <button class="btn primary" id="btn-stl" ${!latestSnapshot ? 'disabled' : ''}>⬇ Download Watertight .STL</button>
          <button class="btn" id="btn-svg" ${!latestSnapshot ? 'disabled' : ''}>⬇ Download Laser .SVG</button>
        </div>
      </div>
      <div class="card">
        <div class="section-label">Permanent DynamoDB + S3 Share Link</div>
        <div class="mono-note">Saves crystal seed, dual-voice split, syllable markers, and SVG ornament to DynamoDB + S3.</div>
        <div class="btn-row">
          <button class="btn amber" id="btn-share" ${!latestSnapshot ? 'disabled' : ''}>↗ Publish Share Link</button>
        </div>
        ${
          shareUrl
            ? `<div class="share-link-box" style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                <a href="${shareUrl}" target="_blank" style="color:var(--ice-cyan);text-decoration:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${shareUrl}</a>
                <button class="btn" id="btn-copy-share" style="padding:4px 8px;flex-shrink:0;">Copy</button>
              </div>`
            : ''
        }
      </div>
    `;
    document.getElementById('btn-stl')!.onclick = () => {
      if (!latestSnapshot) return;
      const stl = exportWatertightSTL(latestSnapshot, 2);
      downloadBlob(stl as unknown as BlobPart, 'application/octet-stream', `cryonote-${latestSnapshot.metrics.crystalHash}.stl`);
    };
    document.getElementById('btn-svg')!.onclick = () => {
      if (!latestSnapshot) return;
      const svg = exportLaserSVG(latestSnapshot, 2);
      downloadBlob(svg, 'image/svg+xml', `cryonote-${latestSnapshot.metrics.crystalHash}.svg`);
    };
    document.getElementById('btn-share')!.onclick = async () => {
      if (!latestSnapshot) return;
      try {
        const svg = exportLaserSVG(latestSnapshot, 2);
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
        });
        shareUrl = `${window.location.origin}/#crystal=${res.crystal_id}`;
        refreshGallery();
        renderRail();
      } catch (err) {
        alert(err instanceof Error ? err.message : 'Share failed');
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
    renderRail();
  };
});

function toggleViewMode() {
  is3DView = !is3DView;
  if (is3DView && viewer3d.isSupported()) {
    stopLaser();
    canvas.hidden = true;
    hudCanvas.hidden = true;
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

document.getElementById('btn-view-mode')!.onclick = () => toggleViewMode();
document.getElementById('btn-regrow')!.onclick = () => runSimulation();
document.getElementById('btn-laser')!.onclick = () => startLaserSweep();

window.addEventListener('keydown', (e) => {
  const tag = (e.target as HTMLElement | null)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  if (e.code === 'Space') {
    e.preventDefault();
    startLaserSweep();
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
    runSimulation();
  }
})();
