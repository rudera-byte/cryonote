import { addEyelet, dilateMask } from '../export/ornamentExport';
import type { CrystalGridSnapshot } from '../types';

const VS_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec3 aCol;
layout(location = 3) in float aBirth;

uniform mat4 uMvp;
uniform mat3 uNormMat;
uniform float uGrowthProgress;

out vec3 vNorm;
out vec3 vCol;
out vec3 vPos;
out vec3 vLocalPos;
out float vBirth;

void main() {
  vec3 pos = aPos;
  if (uGrowthProgress < 0.999) {
    float rise = smoothstep(aBirth - 0.06, aBirth + 0.04, uGrowthProgress);
    pos.z *= rise;
  }
  vNorm = normalize(uNormMat * aNorm);
  vCol = aCol;
  vPos = pos;
  vLocalPos = aPos;
  vBirth = aBirth;
  gl_Position = uMvp * vec4(pos, 1.0);
}`;

const FS_SRC = `#version 300 es
precision highp float;
in vec3 vNorm;
in vec3 vCol;
in vec3 vPos;
in vec3 vLocalPos;
in float vBirth;

uniform float uGrowthProgress;
uniform float uPlayProgress;

out vec4 outColor;

void main() {
  if (uGrowthProgress < 0.999 && vBirth > uGrowthProgress + 0.01) discard;

  vec3 N = normalize(vNorm);
  vec3 V = normalize(vec3(0.0, 0.0, 1.0));

  // 3-point studio lighting: cool ice key, warm golden rim backlight, soft sky fill
  vec3 L1 = normalize(vec3(0.55, 0.72, 0.85));
  vec3 L2 = normalize(vec3(-0.78, -0.35, 0.42));
  vec3 L3 = normalize(vec3(-0.25, 0.85, -0.45));

  float diffKey = max(dot(N, L1), 0.0);
  float diffFill = max(dot(N, L2), 0.0) * 0.34;
  float diffRim = max(dot(N, L3), 0.0) * 0.45;

  // Dual-lobe specular: crisp diamond glint + broad satin sheen
  vec3 H1 = normalize(L1 + V);
  float specSharp = pow(max(dot(N, H1), 0.0), 96.0) * 0.95;
  float specSoft = pow(max(dot(N, H1), 0.0), 18.0) * 0.30;

  vec3 H2 = normalize(L2 + V);
  float specWarm = pow(max(dot(N, H2), 0.0), 42.0) * 0.25;

  // Iridescent ice-glass Fresnel edge glow
  float ndv = max(dot(N, V), 0.0);
  float fresnel = pow(1.0 - ndv, 2.6);
  vec3 irid = mix(vec3(0.45, 0.88, 1.0), vec3(0.84, 0.76, 1.0), smoothstep(0.0, 1.0, abs(N.x) * 0.8 + 0.2));

  // Depth tinting along crystal thickness (symmetric front & back)
  float thickTint = clamp(abs(vLocalPos.z) / 0.065, 0.0, 1.0);
  vec3 bodyCol = mix(vCol * 0.68, vCol * 1.12, thickTint);

  vec3 color =
    bodyCol * (0.24 + diffKey * 0.80 + diffFill) +
    vec3(1.0, 0.86, 0.64) * (diffRim * 0.42 + specWarm) +
    vec3(0.90, 0.98, 1.0) * (specSharp + specSoft) +
    irid * fresnel * 0.48;

  // Crystallization front rim glow while blooming in 3D
  if (uGrowthProgress < 0.999) {
    float front = smoothstep(0.055, 0.0, abs(vBirth - uGrowthProgress));
    color += vec3(0.82, 0.97, 1.0) * front * 0.95;
  }

  // Audio-reactive radial scan ring when playing Voice From Ice in 3D Orbit
  if (uPlayProgress >= 0.0) {
    float r = length(vLocalPos.xy);
    float ringPos = uPlayProgress * 1.08;
    float ring = smoothstep(0.095, 0.0, abs(r - ringPos));
    float innerWash = smoothstep(ringPos + 0.02, ringPos - 0.18, r) * 0.14;
    color += vec3(0.98, 0.78, 0.46) * ring * 0.95 + vec3(0.48, 0.90, 1.0) * innerWash;
  }

  outColor = vec4(color, 1.0);
}`;

function mat4Perspective(fovRad: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1.0 / Math.tan(fovRad * 0.5);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

function mat4Multiply(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

export class Ornament3DViewer {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private vbo: WebGLBuffer | null = null;
  private vertexCount = 0;

  private yaw = 0.35;
  private pitch = 0.0;
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private autoSpin = true;
  private raf = 0;
  private active = false;
  private growthProgress = 1.0;
  private playProgress = -1.0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: true });
    if (!gl) return;
    this.gl = gl;
    this.initGL(gl);
    this.bindPointer();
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
    const vs = compile(gl.VERTEX_SHADER, VS_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, FS_SRC);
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
    this.vbo = gl.createBuffer();
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
  }

  private getEffectivePitch(): number {
    return this.autoSpin && !this.dragging
      ? Math.sin(performance.now() * 0.00055) * 0.58
      : this.pitch;
  }

  private bindPointer() {
    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      this.pitch = this.getEffectivePitch();
      this.dragging = true;
      this.autoSpin = false;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.active || !this.dragging) return;
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.yaw += dx * 0.01;
      this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch + dy * 0.01));
    });
    const endDrag = () => {
      this.dragging = false;
    };
    this.canvas.addEventListener('pointerup', endDrag);
    this.canvas.addEventListener('pointercancel', endDrag);
  }

  public isSupported(): boolean {
    return Boolean(this.gl && this.program);
  }

  public setActive(on: boolean) {
    this.active = on;
    if (on) {
      this.autoSpin = true;
      this.startLoop();
    } else if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  }

  public setGrowthProgress(p: number) {
    this.growthProgress = Math.max(0, Math.min(1, p));
    if (this.active) this.draw();
  }

  public setPlaybackState(playing: boolean, progress: number) {
    this.playProgress = playing ? Math.max(0, Math.min(1, progress)) : -1.0;
    if (this.active) this.draw();
  }

  public setSnapshot(snap: CrystalGridSnapshot, dualVoice: boolean) {
    const gl = this.gl;
    if (!gl || !this.vao || !this.vbo) return;

    const N = snap.gridSize;
    const dilated = dilateMask(snap.mask, N, 2);
    const { solid, minR, maxR, minC, maxC } = addEyelet(dilated, N);
    const step = N > 140 ? 2 : 1; // 2x stride for locked 60 FPS 3D orbiting
    const span = Math.max(1, Math.max(maxR - minR, maxC - minC));
    const scale = 1.9 / span;
    const midR = (minR + maxR) * 0.5;
    const midC = (minC + maxC) * 0.5;
    const baseZ = 0.018;
    const halfSpan = Math.max(1, span * 0.5);

    const heightAt = (r: number, c: number) => {
      const rr = Math.max(0, Math.min(N - 1, r));
      const cc = Math.max(0, Math.min(N - 1, c));
      const radNorm = Math.min(1, Math.hypot(rr - midR, cc - midC) / halfSpan);
      const taper = 1.0 - 0.62 * Math.pow(radNorm, 1.35);
      return (baseZ + Math.min(0.055, snap.heightfield[rr * N + cc] * 0.026)) * taper;
    };

    const birthAt = (idx: number) => {
      if (!snap.birth || !snap.mask[idx]) return 0.92;
      return Math.max(0.01, Math.min(1.0, snap.birth[idx] / 255));
    };

    const verts: number[] = [];
    const pushTri = (
      ax: number, ay: number, az: number,
      bx: number, by: number, bz: number,
      cx: number, cy: number, cz: number,
      nx: number, ny: number, nz: number,
      cr: number, cg: number, cb: number,
      bT: number
    ) => {
      verts.push(
        ax, ay, az, nx, ny, nz, cr, cg, cb, bT,
        bx, by, bz, nx, ny, nz, cr, cg, cb, bT,
        cx, cy, cz, nx, ny, nz, cr, cg, cb, bT
      );
    };

    for (let r = minR; r <= maxR; r += step) {
      for (let c = minC; c <= maxC; c += step) {
        const idx = r * N + c;
        if (!solid[idx]) continue;

        const x0 = (c - midC) * scale;
        const x1 = (c + step - midC) * scale;
        const y0 = (midR - r) * scale * 0.8660254;
        const y1 = (midR - (r + step)) * scale * 0.8660254;
        const zTop = heightAt(r, c);
        const bt = birthAt(idx);

        // Smooth top face normal from heightfield gradient so ridges shimmer like carved ice
        const hL = heightAt(r, c - step);
        const hR = heightAt(r, c + step);
        const hU = heightAt(r - step, c);
        const hD = heightAt(r + step, c);
        let nx = (hL - hR) * 26.0;
        let ny = (hD - hU) * 26.0;
        let nz = 1.0;
        const nLen = Math.hypot(nx, ny, nz) || 1.0;
        nx /= nLen;
        ny /= nLen;
        nz /= nLen;

        // Per-cell neighbor ambient occlusion for crisp facet contrast
        let solidN = 0;
        if (r >= step && solid[(r - step) * N + c]) solidN++;
        if (r + step < N && solid[(r + step) * N + c]) solidN++;
        if (c >= step && solid[r * N + (c - step)]) solidN++;
        if (c + step < N && solid[r * N + (c + step)]) solidN++;
        const ao = 0.78 + 0.22 * (solidN / 4);

        const isB = dualVoice && snap.origin[idx] === 2;
        const isCore = snap.mask[idx] === 1;
        const cr = (isB ? 0.98 : isCore ? 0.72 : 0.42) * ao;
        const cg = (isB ? 0.72 : isCore ? 0.93 : 0.74) * ao;
        const cb = (isB ? 0.36 : isCore ? 1.0 : 0.94) * ao;

        // Front sculpted face (+z)
        pushTri(x0, y1, zTop, x1, y1, zTop, x1, y0, zTop, nx, ny, nz, cr, cg, cb, bt);
        pushTri(x0, y1, zTop, x1, y0, zTop, x0, y0, zTop, nx, ny, nz, cr, cg, cb, bt);

        // Back sculpted face (-z, exact mirror with reversed winding & flipped Z normal)
        pushTri(x0, y1, -zTop, x1, y0, -zTop, x1, y1, -zTop, nx, ny, -nz, cr, cg, cb, bt);
        pushTri(x0, y1, -zTop, x0, y0, -zTop, x1, y0, -zTop, nx, ny, -nz, cr, cg, cb, bt);

        const wall = (nr: number, nc: number, wx0: number, wy0: number, wx1: number, wy1: number, wnx: number, wny: number) => {
          const nSolid = nr >= 0 && nr < N && nc >= 0 && nc < N && solid[nr * N + nc] === 1;
          if (!nSolid) {
            // Outer rim spans full symmetric thickness [-zTop, +zTop]
            pushTri(wx0, wy0, -zTop, wx1, wy1, -zTop, wx1, wy1, zTop, wnx, wny, 0, cr * 0.78, cg * 0.80, cb * 0.88, bt);
            pushTri(wx0, wy0, -zTop, wx1, wy1, zTop, wx0, wy0, zTop, wnx, wny, 0, cr * 0.78, cg * 0.80, cb * 0.88, bt);
          } else {
            const zLow = heightAt(nr, nc);
            if (zTop > zLow + 1e-4) {
              // Front step wall (+zLow -> +zTop)
              pushTri(wx0, wy0, zLow, wx1, wy1, zLow, wx1, wy1, zTop, wnx, wny, 0, cr * 0.78, cg * 0.80, cb * 0.88, bt);
              pushTri(wx0, wy0, zLow, wx1, wy1, zTop, wx0, wy0, zTop, wnx, wny, 0, cr * 0.78, cg * 0.80, cb * 0.88, bt);
              // Back step wall (-zTop -> -zLow)
              pushTri(wx0, wy0, -zTop, wx1, wy1, -zTop, wx1, wy1, -zLow, wnx, wny, 0, cr * 0.78, cg * 0.80, cb * 0.88, bt);
              pushTri(wx0, wy0, -zTop, wx1, wy1, -zLow, wx0, wy0, -zLow, wnx, wny, 0, cr * 0.78, cg * 0.80, cb * 0.88, bt);
            }
          }
        };
        wall(r - step, c, x1, y0, x0, y0, 0, 1);
        wall(r + step, c, x0, y1, x1, y1, 0, -1);
        wall(r, c - step, x0, y0, x0, y1, -1, 0);
        wall(r, c + step, x1, y1, x1, y0, 1, 0);
      }
    }

    const data = new Float32Array(verts);
    this.vertexCount = data.length / 10;

    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    const stride = 10 * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 3 * 4);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, stride, 6 * 4);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, stride, 9 * 4);
    gl.bindVertexArray(null);
  }

  public resize() {
    const gl = this.gl;
    if (!gl) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(300, Math.floor(rect.width * dpr));
    const h = Math.max(300, Math.floor(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    gl.viewport(0, 0, w, h);
  }

  private startLoop() {
    if (this.raf) return;
    const tick = () => {
      if (!this.active) {
        this.raf = 0;
        return;
      }
      if (this.autoSpin && !this.dragging) {
        this.yaw += 0.007;
      }
      this.draw();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  public draw() {
    const gl = this.gl;
    if (!gl || !this.program || !this.vao || !this.vertexCount) return;

    gl.clearColor(0.028, 0.043, 0.067, 0.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const aspect = this.canvas.width / Math.max(1, this.canvas.height);
    const proj = mat4Perspective(0.62, aspect, 0.1, 20.0);

    const pitch = this.getEffectivePitch();
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);

    const mv = new Float32Array([
      cy, sy * sp, -sy * cp, 0,
      0, cp, sp, 0,
      sy, -cy * sp, cy * cp, 0,
      0, 0, -3.1, 1,
    ]);
    const mvp = mat4Multiply(proj, mv);
    const normMat = new Float32Array([
      mv[0], mv[1], mv[2],
      mv[4], mv[5], mv[6],
      mv[8], mv[9], mv[10],
    ]);

    gl.useProgram(this.program);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.program, 'uMvp'), false, mvp);
    gl.uniformMatrix3fv(gl.getUniformLocation(this.program, 'uNormMat'), false, normMat);
    gl.uniform1f(gl.getUniformLocation(this.program, 'uGrowthProgress'), this.growthProgress);
    gl.uniform1f(gl.getUniformLocation(this.program, 'uPlayProgress'), this.playProgress);

    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, this.vertexCount);
    gl.bindVertexArray(null);
  }
}
