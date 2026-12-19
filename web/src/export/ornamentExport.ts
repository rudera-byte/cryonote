import type { CrystalGridSnapshot } from '../types';

/**
 * Apply 2D morphological dilation (minimum wall thickness clamp) so thin dendritic
 * necks do not snap off a 3D print bed or laser-cutter sheet.
 */
export function dilateMask(mask: Uint8Array, N: number, radius = 2): Uint8Array {
  const out = new Uint8Array(N * N);
  const r2 = radius * radius;
  for (let r = radius; r < N - radius; r++) {
    for (let c = radius; c < N - radius; c++) {
      if (!mask[r * N + c]) continue;
      for (let dr = -radius; dr <= radius; dr++) {
        for (let dc = -radius; dc <= radius; dc++) {
          if (dr * dr + dc * dc <= r2) {
            out[(r + dr) * N + (c + dc)] = 1;
          }
        }
      }
    }
  }
  return out;
}

/** Add a top hanging eyelet loop attached directly to the topmost crystal cell. */
export function addEyelet(solid: Uint8Array, N: number): { solid: Uint8Array; minR: number; maxR: number; minC: number; maxC: number } {
  const out = new Uint8Array(solid);
  let topR = N - 1;
  let topC = (N / 2) | 0;
  let minR = N, maxR = 0, minC = N, maxC = 0;

  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      if (out[r * N + c]) {
        if (r < topR) {
          topR = r;
          topC = c;
        }
        if (r < minR) minR = r;
        if (r > maxR) maxR = r;
        if (c < minC) minC = c;
        if (c > maxC) maxC = c;
      }
    }
  }

  const eyeR = Math.max(8, topR - 3);
  const outerRad = 6;
  const innerRad = 2.6;
  for (let r = Math.max(1, eyeR - outerRad); r <= Math.min(N - 2, eyeR + outerRad); r++) {
    for (let c = Math.max(1, topC - outerRad); c <= Math.min(N - 2, topC + outerRad); c++) {
      const dist = Math.hypot(r - eyeR, c - topC);
      if (dist <= outerRad && dist >= innerRad) {
        out[r * N + c] = 1;
        if (r < minR) minR = r;
        if (r > maxR) maxR = r;
        if (c < minC) minC = c;
        if (c > maxC) maxC = c;
      }
    }
  }
  return { solid: out, minR, maxR, minC, maxC };
}

/**
 * Generate a watertight 2.5D binary .STL ornament from the dilated snowflake heightfield.
 * Every frozen cell becomes a solid prism with top height h(r, c), flat z=0 base, and
 * closed perimeter side walls wherever a solid cell borders empty space.
 */
export function exportWatertightSTL(snap: CrystalGridSnapshot, wallClampRadius = 2): Uint8Array {
  const N = snap.gridSize;
  const dilated = dilateMask(snap.mask, N, wallClampRadius);
  const { solid, minR, maxR, minC, maxC } = addEyelet(dilated, N);

  const scaleXY = 70.0 / Math.max(1, Math.max(maxR - minR, maxC - minC)); // ~70mm ornament
  const midR = (minR + maxR) * 0.5;
  const midC = (minC + maxC) * 0.5;
  const baseZ = 1.8; // mm minimum base thickness

  const heightAt = (idx: number) => {
    const raw = snap.heightfield[idx];
    return baseZ + Math.min(3.2, raw * 1.4);
  };

  // Pre-collect triangles as flat number[] (9 floats per tri)
  const tris: number[] = [];
  const pushTri = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number
  ) => {
    tris.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  };

  // Merge horizontal runs on the flat z=0 bottom face to cut triangle count significantly
  for (let r = minR; r <= maxR; r++) {
    let c = minC;
    while (c <= maxC) {
      if (!solid[r * N + c]) {
        c++;
        continue;
      }
      const cStart = c;
      while (c <= maxC && solid[r * N + c]) c++;
      const cEnd = c - 1;
      const bx0 = (cStart - midC) * scaleXY;
      const bx1 = (cEnd + 1 - midC) * scaleXY;
      const by0 = (midR - r) * scaleXY * 0.8660254;
      const by1 = (midR - (r + 1)) * scaleXY * 0.8660254;
      pushTri(bx0, by1, 0, bx1, by0, 0, bx1, by1, 0);
      pushTri(bx0, by1, 0, bx0, by0, 0, bx1, by0, 0);
    }
  }

  for (let r = minR; r <= maxR; r++) {
    for (let c = minC; c <= maxC; c++) {
      const idx = r * N + c;
      if (!solid[idx]) continue;

      const x0 = (c - midC) * scaleXY;
      const x1 = (c + 1 - midC) * scaleXY;
      const y0 = (midR - r) * scaleXY * 0.8660254;
      const y1 = (midR - (r + 1)) * scaleXY * 0.8660254;
      const zTop = heightAt(idx);

      // Top face (CCW looking from +Z)
      pushTri(x0, y1, zTop, x1, y1, zTop, x1, y0, zTop);
      pushTri(x0, y1, zTop, x1, y0, zTop, x0, y0, zTop);

      // Perimeter / step walls against 4-neighbors (strict outward CCW winding)
      const checkWall = (nr: number, nc: number, wx0: number, wy0: number, wx1: number, wy1: number) => {
        const nSolid = nr >= 0 && nr < N && nc >= 0 && nc < N && solid[nr * N + nc] === 1;
        const zLow = nSolid ? heightAt(nr * N + nc) : 0;
        if (zTop > zLow + 1e-4) {
          pushTri(wx0, wy0, zLow, wx1, wy1, zLow, wx1, wy1, zTop);
          pushTri(wx0, wy0, zLow, wx1, wy1, zTop, wx0, wy0, zTop);
        }
      };

      checkWall(r - 1, c, x1, y0, x0, y0); // North (+Y)
      checkWall(r + 1, c, x0, y1, x1, y1); // South (-Y)
      checkWall(r, c - 1, x0, y0, x0, y1); // West (-X)
      checkWall(r, c + 1, x1, y1, x1, y0); // East (+X)
    }
  }

  const triCount = tris.length / 9;
  const buf = new ArrayBuffer(84 + triCount * 50);
  const view = new DataView(buf);
  const hdr = `CryoNote GG2008 Watertight Ornament (${snap.metrics.crystalHash})`;
  for (let i = 0; i < Math.min(80, hdr.length); i++) view.setUint8(i, hdr.charCodeAt(i));
  view.setUint32(80, triCount, true);

  let off = 84;
  for (let i = 0; i < tris.length; i += 9) {
    const ax = tris[i], ay = tris[i + 1], az = tris[i + 2];
    const bx = tris[i + 3], by = tris[i + 4], bz = tris[i + 5];
    const cx = tris[i + 6], cy = tris[i + 7], cz = tris[i + 8];
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;

    view.setFloat32(off, nx, true);
    view.setFloat32(off + 4, ny, true);
    view.setFloat32(off + 8, nz, true);
    view.setFloat32(off + 12, ax, true);
    view.setFloat32(off + 16, ay, true);
    view.setFloat32(off + 20, az, true);
    view.setFloat32(off + 24, bx, true);
    view.setFloat32(off + 28, by, true);
    view.setFloat32(off + 32, bz, true);
    view.setFloat32(off + 36, cx, true);
    view.setFloat32(off + 40, cy, true);
    view.setFloat32(off + 44, cz, true);
    view.setUint16(off + 48, 0, true);
    off += 50;
  }

  return new Uint8Array(buf);
}

/**
 * Generate a laser-cut vector .SVG via Marching Squares boundary segments on the dilated crystal mask.
 */
export function exportLaserSVG(snap: CrystalGridSnapshot, wallClampRadius = 2): string {
  const N = snap.gridSize;
  const dilated = dilateMask(snap.mask, N, wallClampRadius);
  const { solid, minR, maxR, minC, maxC } = addEyelet(dilated, N);

  const pad = 4;
  const w = maxC - minC + pad * 2;
  const h = (maxR - minR + pad * 2) * 0.8660254;
  const segments: string[] = [];

  for (let r = Math.max(0, minR - 1); r <= Math.min(N - 2, maxR); r++) {
    for (let c = Math.max(0, minC - 1); c <= Math.min(N - 2, maxC); c++) {
      const tl = solid[r * N + c];
      const tr = solid[r * N + c + 1];
      const br = solid[(r + 1) * N + c + 1];
      const bl = solid[(r + 1) * N + c];
      const code = (tl << 3) | (tr << 2) | (br << 1) | bl;
      if (code === 0 || code === 15) continue;

      const x = c - minC + pad + ((r & 1) ? 0.5 : 0);
      const y = (r - minR + pad) * 0.8660254;
      const dy = 0.8660254;
      const top = `${(x + 0.5).toFixed(2)},${y.toFixed(2)}`;
      const right = `${(x + 1).toFixed(2)},${(y + 0.5 * dy).toFixed(2)}`;
      const bot = `${(x + 0.5).toFixed(2)},${(y + dy).toFixed(2)}`;
      const left = `${x.toFixed(2)},${(y + 0.5 * dy).toFixed(2)}`;

      const addSeg = (p1: string, p2: string) => segments.push(`M${p1}L${p2}`);
      switch (code) {
        case 1: case 14: addSeg(left, bot); break;
        case 2: case 13: addSeg(bot, right); break;
        case 3: case 12: addSeg(left, right); break;
        case 4: case 11: addSeg(top, right); break;
        case 5: addSeg(left, top); addSeg(bot, right); break;
        case 6: case 9: addSeg(top, bot); break;
        case 7: case 8: addSeg(left, top); break;
        case 10: addSeg(top, right); addSeg(left, bot); break;
      }
    }
  }

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w.toFixed(2)} ${h.toFixed(2)}" width="80mm" height="${((80 * h) / w).toFixed(2)}mm">`,
    `  <!-- CryoNote Laser-Cut Ornament | Hash: ${snap.metrics.crystalHash} | Class: ${snap.metrics.morphologyClass} -->`,
    `  <path d="${segments.join('')}" fill="none" stroke="#7ce8ff" stroke-width="0.35" stroke-linecap="round"/>`,
    `</svg>`,
  ].join('\n');
}
