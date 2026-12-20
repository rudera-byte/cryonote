import { extractRadialProfile } from './cryoStage';
import type { CrystalGridSnapshot, SyllableMarker } from '../types';

const VS_QUAD = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const FS_STAGE = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;

uniform sampler2D uGridTex;
uniform float uGridSize;
uniform vec2 uRes;
uniform float uLaserAngle;
uniform float uDualVoice;
uniform float uGrowthProgress;
uniform float uTime;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

// Sample odd-r hex lattice smoothly in physical crystal coordinates
vec4 sampleHex(vec2 uv) {
  // uv in [0,1]^2 -> grid coords
  float r = uv.y * (uGridSize - 1.0);
  float r0 = floor(r);
  float r1 = min(uGridSize - 1.0, r0 + 1.0);
  float fr = r - r0;

  float shift0 = mod(r0, 2.0) * 0.5;
  float shift1 = mod(r1, 2.0) * 0.5;

  float c0 = clamp((uv.x * (uGridSize - 1.0) - shift0) / (uGridSize - 1.0), 0.0, 1.0);
  float c1 = clamp((uv.x * (uGridSize - 1.0) - shift1) / (uGridSize - 1.0), 0.0, 1.0);

  vec4 s0 = texture(uGridTex, vec2(c0, (r0 + 0.5) / uGridSize));
  vec4 s1 = texture(uGridTex, vec2(c1, (r1 + 0.5) / uGridSize));
  return mix(s0, s1, fr);
}

void main() {
  // Aspect-correct centered stage coordinates in [-1, 1]
  float minDim = min(uRes.x, uRes.y);
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / (minDim * 0.43);
  p.y = -p.y; // top-down match

  // Macro optical glass-slide background + subtle out-of-focus frost droplet bokeh
  float bgGrad = smoothstep(1.8, 0.0, length(p));
  vec3 bg = mix(vec3(0.031, 0.043, 0.059), vec3(0.075, 0.105, 0.145), bgGrad * 0.85);

  // Subtle procedural bokeh droplets (inspired by macro glass photomicrography)
  for (int i = 0; i < 14; i++) {
    float fi = float(i);
    vec2 center = vec2(hash21(vec2(fi, 1.3)) * 2.6 - 1.3, hash21(vec2(fi, 7.9)) * 2.0 - 1.0);
    float rad = 0.03 + hash21(vec2(fi, 3.7)) * 0.09;
    float d = length(p - center);
    float ring = smoothstep(rad, rad - 0.015, d) * (0.04 + 0.04 * smoothstep(rad * 0.5, rad, d));
    bg += vec3(0.55, 0.78, 0.95) * ring;
  }

  // Ultra-fine 60-degree crystallographic reticle & 4 concentric rings
  float rDist = length(p);
  float ang = atan(p.y, p.x);
  float ringLine = smoothstep(0.006, 0.0, abs(fract(rDist * 4.0) - 0.5) / 4.0) * step(rDist, 1.05);
  float spoke = smoothstep(0.003, 0.0, abs(sin(ang * 3.0)) * rDist) * step(rDist, 1.06);
  bg += vec3(0.75, 0.88, 1.0) * (ringLine * 0.05 + spoke * 0.06);

  // Map p to crystal UV (preserving 0.8660254 hex aspect)
  vec2 cUv = vec2(p.x * 0.5 + 0.5, (p.y / 0.8660254) * 0.5 + 0.5);

  vec3 col = bg;
  if (cUv.x > 0.01 && cUv.x < 0.99 && cUv.y > 0.01 && cUv.y < 0.99) {
    float eps = 1.0 / uGridSize;
    vec4 cC = sampleHex(cUv);
    float mC = cC.r;

    if (mC > 0.15) {
      float birthT = cC.a;
      float growMask = uGrowthProgress >= 0.999
        ? 1.0
        : smoothstep(uGrowthProgress + 0.015, uGrowthProgress - 0.025, birthT);

      if (growMask > 0.004) {
        float hC = cC.g;
        float hL = sampleHex(cUv - vec2(eps, 0.0)).g;
        float hR = sampleHex(cUv + vec2(eps, 0.0)).g;
        float hU = sampleHex(cUv - vec2(0.0, eps)).g;
        float hD = sampleHex(cUv + vec2(0.0, eps)).g;

        float mL = sampleHex(cUv - vec2(eps, 0.0)).r;
        float mR = sampleHex(cUv + vec2(eps, 0.0)).r;
        float mU = sampleHex(cUv - vec2(0.0, eps)).r;
        float mD = sampleHex(cUv + vec2(0.0, eps)).r;

        vec2 grad = vec2(hR - hL, hD - hU) * 4.5;
        float lap = (hL + hR + hU + hD) - 4.0 * hC;
        vec3 N = normalize(vec3(-grad.x, -grad.y, 0.42));

        vec3 L1 = normalize(vec3(0.55, -0.65, 0.75));
        vec3 L2 = normalize(vec3(-0.7, 0.5, 0.45));
        vec3 V = vec3(0.0, 0.0, 1.0);

        float diff = max(dot(N, L1), 0.0) * 0.85 + max(dot(N, L2), 0.0) * 0.35;
        vec3 H = normalize(L1 + V);
        float spec = pow(max(dot(N, H), 0.0), 48.0);

        // Total-internal-reflection dark internal facet ribs (like macro ice photo)
        float edgeMask = 1.0 - smoothstep(0.4, 0.98, (mL + mR + mU + mD) * 0.25);
        float internalRib = smoothstep(0.04, 0.28, abs(lap)) * 0.52;

        float isB = uDualVoice * smoothstep(0.2, 0.8, cC.b);
        vec3 glassBase = mix(vec3(0.66, 0.90, 0.99), vec3(0.98, 0.75, 0.44), isB);
        vec3 glassDeep = mix(vec3(0.10, 0.22, 0.34), vec3(0.28, 0.16, 0.06), isB);

        // Translucent glass body: dark refractive ribs + bright specular edges + frosty core
        vec3 iceCol = mix(glassDeep, glassBase, 0.42 + diff * 0.58);
        iceCol *= (1.0 - internalRib * 0.72);
        iceCol += vec3(0.95, 0.99, 1.0) * (spec * 1.15 + edgeMask * 0.48);

        // Subtle luminous glint along the active crystallization front
        float frontGlint = (uGrowthProgress < 0.999)
          ? smoothstep(0.032, 0.0, abs(birthT - uGrowthProgress)) * 0.65
          : 0.0;
        iceCol += vec3(0.88, 0.97, 1.0) * frontGlint;

        float alpha = smoothstep(0.15, 0.55, mC) * growMask;
        col = mix(col, iceCol, alpha);
      }
    }
  }

  // GPU Polar Laser Sweep Beam (trail behind sweeping head)
  if (uLaserAngle >= 0.0 && rDist < 1.06) {
    float beamAng = uLaserAngle - 1.5707963;
    float dAng = mod(beamAng - ang + 6.2831853, 6.2831853);
    float beam = smoothstep(0.028, 0.0, min(dAng, 6.2831853 - dAng));
    float trail = smoothstep(0.32, 0.0, dAng) * step(dAng, 0.32) * 0.14;
    col += vec3(0.96, 0.73, 0.44) * (beam * 0.85 + trail) * smoothstep(1.06, 0.0, rDist);
  }

  outColor = vec4(col, 1.0);
}`;

export class CryoWebGLStage {
  private glCanvas: HTMLCanvasElement;
  private hudCanvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private hudCtx: CanvasRenderingContext2D | null = null;
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private tex: WebGLTexture | null = null;
  private texData: Uint8Array | null = null;
  private gridSize = 0;

  private snapshot: CrystalGridSnapshot | null = null;
  private syllables: SyllableMarker[] = [];
  private radialProfile: Float32Array = new Float32Array(72);
  private dualVoice = false;
  private laserAngle = -1;
  private growthProgress = 1.0;
  private scanPoint: { x: number; y: number } | null = null;
  private hudDirty = true;

  constructor(glCanvas: HTMLCanvasElement, hudCanvas: HTMLCanvasElement) {
    this.glCanvas = glCanvas;
    this.hudCanvas = hudCanvas;
    this.hudCtx = hudCanvas.getContext('2d');
    const gl = glCanvas.getContext('webgl2', { antialias: false, alpha: false });
    if (!gl) return;
    this.gl = gl;
    this.initGL(gl);
  }

  public isSupported(): boolean {
    return Boolean(this.gl && this.program && this.tex);
  }

  private initGL(gl: WebGL2RenderingContext) {
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        gl.deleteShader(s);
        return null;
      }
      return s;
    };
    const vs = compile(gl.VERTEX_SHADER, VS_QUAD);
    const fs = compile(gl.FRAGMENT_SHADER, FS_STAGE);
    if (!vs || !fs) return;
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      return;
    }
    this.program = prog;

    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  public setSnapshot(snap: CrystalGridSnapshot, syllables: SyllableMarker[], dualVoice: boolean, initialGrowth = 1.0) {
    this.snapshot = snap;
    this.syllables = syllables;
    this.dualVoice = dualVoice;
    this.growthProgress = Math.max(0, Math.min(1, initialGrowth));
    if (snap.metrics.done) {
      this.radialProfile = extractRadialProfile(snap, 72);
    }
    this.hudDirty = true;
    this.uploadTexture(snap);
    this.draw();
  }

  public setGrowthProgress(p: number) {
    this.growthProgress = Math.max(0, Math.min(1, p));
    this.drawGL(); // Locked 60 FPS GPU-only uniform update, zero HUD redraw
  }

  public getContourAtAngle(rad: number): number {
    const bins = this.radialProfile.length;
    if (!bins) return 0;
    const norm = ((rad % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const idx = Math.min(bins - 1, Math.floor((norm / (Math.PI * 2)) * bins));
    return this.radialProfile[idx];
  }

  public setLaserAngle(rad: number) {
    this.laserAngle = rad;
    this.drawGL(); // 60 FPS GPU-only uniform update, zero HUD redraw!
  }

  public setOpticalScanPoint(pt: { x: number; y: number } | null) {
    this.scanPoint = pt;
    this.hudDirty = true;
    this.drawHUD();
  }

  private uploadTexture(snap: CrystalGridSnapshot) {
    const gl = this.gl;
    if (!gl || !this.tex) return;
    const N = snap.gridSize;
    if (this.gridSize !== N || !this.texData) {
      this.gridSize = N;
      this.texData = new Uint8Array(N * N * 4);
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }
    const buf = this.texData;
    const { mask, heightfield, origin, birth } = snap;
    const len = N * N;
    for (let i = 0; i < len; i++) {
      const p = i * 4;
      buf[p] = mask[i] ? 255 : 0;
      buf[p + 1] = Math.min(255, Math.round(heightfield[i] * 110));
      buf[p + 2] = origin[i] === 2 ? 255 : 0;
      buf[p + 3] = mask[i] ? Math.max(1, birth ? birth[i] : 255) : 0;
    }
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, N, N, gl.RGBA, gl.UNSIGNED_BYTE, buf);
  }

  public resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.glCanvas.getBoundingClientRect();
    const w = Math.max(300, Math.floor(rect.width * dpr));
    const h = Math.max(300, Math.floor(rect.height * dpr));
    if (this.glCanvas.width !== w || this.glCanvas.height !== h) {
      this.glCanvas.width = w;
      this.glCanvas.height = h;
      this.hudCanvas.width = w;
      this.hudCanvas.height = h;
      this.hudDirty = true;
    }
    this.gl?.viewport(0, 0, w, h);
    this.draw();
  }

  private drawGL() {
    const gl = this.gl;
    if (!gl || !this.program || !this.vao || !this.tex) return;
    gl.useProgram(this.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.uniform1i(gl.getUniformLocation(this.program, 'uGridTex'), 0);
    gl.uniform1f(gl.getUniformLocation(this.program, 'uGridSize'), this.gridSize || 224);
    gl.uniform2f(gl.getUniformLocation(this.program, 'uRes'), this.glCanvas.width, this.glCanvas.height);
    gl.uniform1f(gl.getUniformLocation(this.program, 'uLaserAngle'), this.laserAngle);
    gl.uniform1f(gl.getUniformLocation(this.program, 'uDualVoice'), this.dualVoice ? 1.0 : 0.0);
    gl.uniform1f(gl.getUniformLocation(this.program, 'uGrowthProgress'), this.growthProgress);
    gl.uniform1f(gl.getUniformLocation(this.program, 'uTime'), performance.now() * 0.001);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private drawHUD() {
    const ctx = this.hudCtx;
    if (!ctx || !this.hudDirty) return;
    this.hudDirty = false;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = this.hudCanvas.width / dpr;
    const H = this.hudCanvas.height / dpr;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const cx = W * 0.5;
    const cy = H * 0.5;
    const maxR = Math.min(W, H) * 0.43;

    // Polar Energy Oscilloscope ring when simulation is done
    if (this.snapshot?.metrics.done) {
      const bins = this.radialProfile.length;
      ctx.strokeStyle = 'rgba(124, 232, 255, 0.28)';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      for (let i = 0; i <= bins; i++) {
        const idx = i % bins;
        const ang = (idx / bins) * Math.PI * 2 - Math.PI / 2;
        const rEnv = maxR * (0.94 + this.radialProfile[idx] * 0.12);
        const x = cx + Math.cos(ang) * rEnv;
        const y = cy + Math.sin(ang) * rEnv;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // Syllable rings anchored to actual crystal radius ratio
    const crystalR = Math.max(maxR * 0.28, (this.snapshot?.metrics.radiusRatio ?? 0.5) * maxR);
    ctx.font = '11px "IBM Plex Mono", monospace';
    for (let i = 0; i < this.syllables.length; i++) {
      const syl = this.syllables[i];
      const r = Math.max(12, syl.progress * crystalR);
      const isB = syl.voice === 'B';
      ctx.strokeStyle = isB ? 'rgba(245, 185, 113, 0.24)' : 'rgba(124, 232, 255, 0.18)';
      ctx.setLineDash([3, 5]);
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      const tickAng = -0.58 + i * 0.22;
      const x0 = cx + Math.cos(tickAng) * r;
      const y0 = cy + Math.sin(tickAng) * r;
      const x1 = cx + Math.cos(tickAng) * (maxR * 1.04);
      const y1 = cy + Math.sin(tickAng) * (maxR * 1.04);
      ctx.strokeStyle = isB ? 'rgba(245, 185, 113, 0.45)' : 'rgba(124, 232, 255, 0.35)';
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      ctx.fillStyle = isB ? '#f5b971' : '#9beeff';
      const labelX = Math.min(W - 88, x1 + 5);
      ctx.fillText(syl.label, labelX, y1 + 3);
    }

    if (this.scanPoint) {
      const span = Math.min(W, H) * 0.94;
      const sx = cx + (this.scanPoint.x - 0.5) * span;
      const sy = cy + (this.scanPoint.y - 0.5) * span;
      ctx.strokeStyle = 'rgba(245, 185, 113, 0.95)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(sx, sy, 9, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#f5b971';
      ctx.beginPath();
      ctx.arc(sx, sy, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  public draw() {
    this.drawGL();
    this.drawHUD();
  }
}
