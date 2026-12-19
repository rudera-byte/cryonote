import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { exportWatertightSTL, exportLaserSVG } from '../web/src/export/ornamentExport.ts';

/**
 * Build a synthetic 64x64 CrystalGridSnapshot with a cross/hexagonal crystal
 * mask, non-uniform heightfield, and populated metrics.
 */
function createSyntheticSnapshot(N = 64) {
  const mask = new Uint8Array(N * N);
  const heightfield = new Float32Array(N * N);
  const origin = new Uint8Array(N * N);

  const mid = N / 2;
  let frozenCount = 0;

  for (let r = 4; r < N - 4; r++) {
    for (let c = 4; c < N - 4; c++) {
      const dr = r - mid;
      const dc = c - mid;
      // Approximate hexagonal / 6-arm star + cross geometry
      const dist = Math.hypot(dr, dc);
      const onHorizontal = Math.abs(dr) <= 1 && Math.abs(dc) <= 22;
      const onVertical = Math.abs(dc) <= 1 && Math.abs(dr) <= 22;
      const onHexDiag1 = Math.abs(dr * 0.8660254 - dc * 0.5) <= 1.2 && dist <= 22;
      const onHexDiag2 = Math.abs(dr * 0.8660254 + dc * 0.5) <= 1.2 && dist <= 22;
      const inHexCore = dist <= 8;

      if (inHexCore || onHorizontal || onVertical || onHexDiag1 || onHexDiag2) {
        const idx = r * N + c;
        mask[idx] = 1;
        // Graded heightfield so both perimeter and step walls are exercised
        heightfield[idx] = Math.max(0.2, 1.8 - dist * 0.06);
        origin[idx] = dist <= 10 ? 1 : 2;
        frozenCount++;
      }
    }
  }

  return {
    gridSize: N,
    mask,
    heightfield,
    origin,
    metrics: {
      frozenCount,
      radiusRatio: 22 / (N / 2),
      branchingIndex: 0.48,
      symmetryScore: 0.96,
      morphologyClass: 'Stellar Dendrite',
      step: 100,
      totalSteps: 100,
      done: true,
      crystalHash: 'test64hex',
    },
  };
}

/**
 * Build a synthetic 224x224 6-fold stellar dendrite CrystalGridSnapshot with
 * primary arms, secondary side-branches, and ~4,500 frozen cells.
 */
function createDendriteSnapshot224() {
  const N = 224;
  const mask = new Uint8Array(N * N);
  const heightfield = new Float32Array(N * N);
  const origin = new Uint8Array(N * N);
  const mid = N / 2;

  const markDisk = (cr, cc, radius, origVal, hVal) => {
    const rMin = Math.max(4, Math.floor(cr - radius));
    const rMax = Math.min(N - 5, Math.ceil(cr + radius));
    const cMin = Math.max(4, Math.floor(cc - radius));
    const cMax = Math.min(N - 5, Math.ceil(cc + radius));
    const r2 = radius * radius;
    for (let r = rMin; r <= rMax; r++) {
      for (let c = cMin; c <= cMax; c++) {
        if ((r - cr) * (r - cr) + (c - cc) * (c - cc) <= r2) {
          const idx = r * N + c;
          mask[idx] = 1;
          heightfield[idx] = Math.max(heightfield[idx], hVal);
          if (origin[idx] === 0) origin[idx] = origVal;
        }
      }
    }
  };

  // Hexagonal core
  markDisk(mid, mid, 12, 1, 2.0);

  const armLen = 96;
  const branchOffsets = [26, 44, 62, 78];
  for (let k = 0; k < 6; k++) {
    const theta = (k * Math.PI) / 3;
    const dr = Math.sin(theta);
    const dc = Math.cos(theta);

    // Primary arm
    for (let s = 8; s <= armLen; s += 1) {
      const taper = 2.4 - 0.9 * (s / armLen);
      const h = Math.max(0.3, 1.9 - s * 0.015);
      markDisk(mid + dr * s, mid + dc * s, taper, s < armLen * 0.5 ? 1 : 2, h);
    }

    // Secondary dendritic branches at +-60 deg
    for (const s0 of branchOffsets) {
      const br = mid + dr * s0;
      const bc = mid + dc * s0;
      const bLen = Math.max(10, (armLen - s0) * 0.48);
      for (const sign of [-1, 1]) {
        const bTheta = theta + (sign * Math.PI) / 3;
        const bdr = Math.sin(bTheta);
        const bdc = Math.cos(bTheta);
        for (let t = 1; t <= bLen; t += 1) {
          const h = Math.max(0.25, 1.4 - (s0 + t) * 0.01);
          markDisk(br + bdr * t, bc + bdc * t, 1.35, 2, h);
        }
      }
    }
  }

  let frozenCount = 0;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) frozenCount++;
  }

  return {
    gridSize: N,
    mask,
    heightfield,
    origin,
    metrics: {
      frozenCount,
      radiusRatio: armLen / (N / 2),
      branchingIndex: 2.85,
      symmetryScore: 0.98,
      morphologyClass: 'Fernlike Stellar Dendrite',
      step: 1600,
      totalSteps: 1600,
      done: true,
      crystalHash: 'test224dendrite',
    },
  };
}

function assertValidWatertightSTL(stl, label) {
  assert.ok(stl instanceof Uint8Array, `${label}: STL output must be a Uint8Array`);
  assert.ok(stl.byteLength >= 84, `${label}: STL byteLength (${stl.byteLength}) must be >= 84`);

  const view = new DataView(stl.buffer, stl.byteOffset, stl.byteLength);
  const triCount = view.getUint32(80, true);

  assert.equal(
    stl.byteLength,
    84 + 50 * triCount,
    `${label}: Expected exact STL byte length ${84 + 50 * triCount}, got ${stl.byteLength}`,
  );
  assert.ok(triCount > 100, `${label}: Expected triCount > 100, got ${triCount}`);

  let signedVol6 = 0;
  for (let i = 0; i < triCount; i++) {
    const off = 84 + i * 50;
    const nx = view.getFloat32(off, true);
    const ny = view.getFloat32(off + 4, true);
    const nz = view.getFloat32(off + 8, true);

    assert.ok(
      Number.isFinite(nx) && Number.isFinite(ny) && Number.isFinite(nz),
      `${label}: Triangle ${i} has non-finite normal (${nx}, ${ny}, ${nz})`,
    );

    const nLen = Math.hypot(nx, ny, nz);
    assert.ok(
      Math.abs(nLen - 1.0) < 1e-5,
      `${label}: Triangle ${i} normal length is ${nLen}, expected ~1.0`,
    );

    const ax = view.getFloat32(off + 12, true);
    const ay = view.getFloat32(off + 16, true);
    const az = view.getFloat32(off + 20, true);
    const bx = view.getFloat32(off + 24, true);
    const by = view.getFloat32(off + 28, true);
    const bz = view.getFloat32(off + 32, true);
    const cx = view.getFloat32(off + 36, true);
    const cy = view.getFloat32(off + 40, true);
    const cz = view.getFloat32(off + 44, true);
    signedVol6 +=
      ax * (by * cz - bz * cy) +
      ay * (bz * cx - bx * cz) +
      az * (bx * cy - by * cx);

    for (let v = 0; v < 9; v++) {
      const coord = view.getFloat32(off + 12 + v * 4, true);
      assert.ok(
        Number.isFinite(coord),
        `${label}: Triangle ${i} vertex coordinate #${v} is non-finite: ${coord}`,
      );
    }
  }
  assert.ok(signedVol6 > 0, `${label}: Expected positive outward signed volume, got ${signedVol6}`);

  return triCount;
}

function testExportWatertightSTL(snapshot) {
  const stl = exportWatertightSTL(snapshot, 2);
  const triCount = assertValidWatertightSTL(stl, '64x64');
  console.log(`PASS exportWatertightSTL (64x64): triCount=${triCount}, byteLength=${stl.byteLength}`);
}

function testExportWatertightSTL224() {
  const snap = createDendriteSnapshot224();
  assert.ok(
    snap.metrics.frozenCount >= 3500 && snap.metrics.frozenCount <= 6000,
    `Expected ~4,500 frozen cells in 224x224 dendrite mask, got ${snap.metrics.frozenCount}`,
  );

  const t0 = performance.now();
  const stl = exportWatertightSTL(snap, 2);
  const elapsedMs = performance.now() - t0;

  assert.ok(
    elapsedMs < 500,
    `Expected 224x224 exportWatertightSTL to finish in < 500ms, took ${elapsedMs.toFixed(2)}ms`,
  );

  const triCount = assertValidWatertightSTL(stl, '224x224');
  console.log(
    `PASS exportWatertightSTL (224x224): frozen=${snap.metrics.frozenCount}, triCount=${triCount}, byteLength=${stl.byteLength}, elapsedMs=${elapsedMs.toFixed(2)}`,
  );
}

function testExportLaserSVG(snapshot) {
  const svg = exportLaserSVG(snapshot, 2);
  assert.equal(typeof svg, 'string', 'SVG output must be a string');
  assert.ok(svg.includes('<svg'), 'SVG must contain <svg');
  assert.ok(/<path\s+[^>]*d="M[^"]+"/.test(svg), 'SVG must contain <path d="M...');
  assert.ok(svg.trimEnd().endsWith('</svg>'), 'SVG must end with closing </svg>');

  // Parse with Python's standard library XML parser to guarantee valid XML.
  execFileSync(
    'python3',
    ['-c', 'import sys, xml.etree.ElementTree as ET; root = ET.fromstring(sys.stdin.read()); assert root.tag.endswith("svg")'],
    { input: svg, encoding: 'utf8' },
  );

  console.log(`PASS exportLaserSVG: svgLength=${svg.length}`);
}

const snapshot = createSyntheticSnapshot(64);
testExportWatertightSTL(snapshot);
testExportWatertightSTL224();
testExportLaserSVG(snapshot);
console.log('ALL EXPORT TESTS PASSED');
