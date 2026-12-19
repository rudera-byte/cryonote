import { addEyelet, dilateMask } from '../export/ornamentExport';
import type { CrystalGridSnapshot } from '../types';

const VS_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec3 aCol;

uniform mat4 uMvp;
uniform mat3 uNormMat;

out vec3 vNorm;
out vec3 vCol;
out vec3 vPos;

void main() {
  vNorm = normalize(uNormMat * aNorm);
  vCol = aCol;
  vPos = aPos;
  gl_Position = uMvp * vec4(aPos, 1.0);
}`;

const FS_SRC = `#version 300 es
precision highp float;
in vec3 vNorm;
in vec3 vCol;
in vec3 vPos;

out vec4 outColor;

void main() {
  vec3 N = normalize(vNorm);
  vec3 L1 = normalize(vec3(0.55, 0.72, 0.85));
  vec3 L2 = normalize(vec3(-0.7, -0.4, 0.5));
  vec3 V = normalize(vec3(0.0, 0.0, 1.0));

  float diff1 = max(dot(N, L1), 0.0);
  float diff2 = max(dot(N, L2), 0.0) * 0.35;
  vec3 H = normalize(L1 + V);
  float spec = pow(max(dot(N, H), 0.0), 36.0) * 0.55;
  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.5) * 0.28;

  vec3 color = vCol * (0.28 + diff1 * 0.82 + diff2) + vec3(0.82, 0.96, 1.0) * (spec + fresnel);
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
  private pitch = -0.58;
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private autoSpin = true;
  private raf = 0;
  private active = false;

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

  private bindPointer() {
    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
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
    const baseZ = 0.07;

    const heightAt = (idx: number) => baseZ + Math.min(0.14, snap.heightfield[idx] * 0.06);

    const verts: number[] = [];
    const pushTri = (
      ax: number, ay: number, az: number,
      bx: number, by: number, bz: number,
      cx: number, cy: number, cz: number,
      nx: number, ny: number, nz: number,
      cr: number, cg: number, cb: number
    ) => {
      verts.push(
        ax, ay, az, nx, ny, nz, cr, cg, cb,
        bx, by, bz, nx, ny, nz, cr, cg, cb,
        cx, cy, cz, nx, ny, nz, cr, cg, cb
      );
    };

    // Bottom face (run-merged)
    for (let r = minR; r <= maxR; r += step) {
      let c = minC;
      while (c <= maxC) {
        if (!solid[r * N + c]) { c += step; continue; }
        const c0 = c;
        while (c <= maxC && solid[r * N + c]) c += step;
        const c1 = c - step;
        const x0 = (c0 - midC) * scale;
        const x1 = (c1 + step - midC) * scale;
        const y0 = (midR - r) * scale * 0.8660254;
        const y1 = (midR - (r + step)) * scale * 0.8660254;
        pushTri(x0, y1, 0, x1, y0, 0, x1, y1, 0, 0, 0, -1, 0.35, 0.65, 0.82);
        pushTri(x0, y1, 0, x0, y0, 0, x1, y0, 0, 0, 0, -1, 0.35, 0.65, 0.82);
      }
    }

    for (let r = minR; r <= maxR; r += step) {
      for (let c = minC; c <= maxC; c += step) {
        const idx = r * N + c;
        if (!solid[idx]) continue;

        const x0 = (c - midC) * scale;
        const x1 = (c + step - midC) * scale;
        const y0 = (midR - r) * scale * 0.8660254;
        const y1 = (midR - (r + step)) * scale * 0.8660254;
        const zTop = heightAt(idx);
        const isB = dualVoice && snap.origin[idx] === 2;
        const isCore = snap.mask[idx] === 1;
        const cr = isB ? 0.96 : isCore ? 0.78 : 0.48;
        const cg = isB ? 0.76 : isCore ? 0.94 : 0.76;
        const cb = isB ? 0.48 : isCore ? 1.0 : 0.92;

        pushTri(x0, y1, zTop, x1, y1, zTop, x1, y0, zTop, 0, 0, 1, cr, cg, cb);
        pushTri(x0, y1, zTop, x1, y0, zTop, x0, y0, zTop, 0, 0, 1, cr, cg, cb);

        const wall = (nr: number, nc: number, wx0: number, wy0: number, wx1: number, wy1: number, nx: number, ny: number) => {
          const nSolid = nr >= 0 && nr < N && nc >= 0 && nc < N && solid[nr * N + nc] === 1;
          const zLow = nSolid ? heightAt(nr * N + nc) : 0;
          if (zTop > zLow + 1e-4) {
            pushTri(wx0, wy0, zLow, wx1, wy1, zLow, wx1, wy1, zTop, nx, ny, 0, cr * 0.8, cg * 0.8, cb * 0.85);
            pushTri(wx0, wy0, zLow, wx1, wy1, zTop, wx0, wy0, zTop, nx, ny, 0, cr * 0.8, cg * 0.8, cb * 0.85);
          }
        };
        wall(r - step, c, x1, y0, x0, y0, 0, 1);
        wall(r + step, c, x0, y1, x1, y1, 0, -1);
        wall(r, c - step, x0, y0, x0, y1, -1, 0);
        wall(r, c + step, x1, y1, x1, y0, 1, 0);
      }
    }

    const data = new Float32Array(verts);
    this.vertexCount = data.length / 9;

    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    const stride = 9 * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 3 * 4);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, stride, 6 * 4);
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
        this.yaw += 0.008;
      }
      this.draw();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  public draw() {
    const gl = this.gl;
    if (!gl || !this.program || !this.vao || !this.vertexCount) return;

    gl.clearColor(0.031, 0.043, 0.059, 0.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const aspect = this.canvas.width / Math.max(1, this.canvas.height);
    const proj = mat4Perspective(0.65, aspect, 0.1, 20.0);

    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);

    // Model = Rx(pitch) * Ry(yaw), translated by (0, 0, -3.1)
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

    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, this.vertexCount);
    gl.bindVertexArray(null);
  }
}
