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

function testExportWatertightSTL(snapshot) {
  const stl = exportWatertightSTL(snapshot, 2);
  assert.ok(stl instanceof Uint8Array, 'STL output must be a Uint8Array');
  assert.ok(stl.byteLength >= 84, `STL byteLength (${stl.byteLength}) must be >= 84`);

  const view = new DataView(stl.buffer, stl.byteOffset, stl.byteLength);
  const triCount = view.getUint32(80, true);

  assert.equal(
    stl.byteLength,
    84 + 50 * triCount,
    `Expected exact STL byte length ${84 + 50 * triCount}, got ${stl.byteLength}`,
  );
  assert.ok(triCount > 100, `Expected triCount > 100, got ${triCount}`);

  for (let i = 0; i < triCount; i++) {
    const off = 84 + i * 50;
    const nx = view.getFloat32(off, true);
    const ny = view.getFloat32(off + 4, true);
    const nz = view.getFloat32(off + 8, true);

    assert.ok(
      Number.isFinite(nx) && Number.isFinite(ny) && Number.isFinite(nz),
      `Triangle ${i} has non-finite normal (${nx}, ${ny}, ${nz})`,
    );

    const nLen = Math.hypot(nx, ny, nz);
    assert.ok(
      Math.abs(nLen - 1.0) < 1e-5,
      `Triangle ${i} normal length is ${nLen}, expected ~1.0`,
    );

    for (let v = 0; v < 9; v++) {
      const coord = view.getFloat32(off + 12 + v * 4, true);
      assert.ok(
        Number.isFinite(coord),
        `Triangle ${i} vertex coordinate #${v} is non-finite: ${coord}`,
      );
    }
  }

  console.log(`PASS exportWatertightSTL: triCount=${triCount}, byteLength=${stl.byteLength}`);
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
testExportLaserSVG(snapshot);
console.log('ALL EXPORT TESTS PASSED');
