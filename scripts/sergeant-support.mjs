import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { prepareCutStl } from '../src/mesh/cutPrecision.ts';
import { createSolid, loadKernel } from '../src/mesh/kernel.ts';
import { planOrganicSupports } from '../src/mesh/organicSupports.ts';
import { readBinaryStl, writeBinaryStl } from '../src/mesh/stl.ts';
import { organicProfileSettings, supportProfileSettings } from '../src/mesh/supportSettings.ts';
import { buildSupportSolid, planSupports, verifySupportGrounding } from '../src/mesh/supports.ts';
import { rotationMatrix, transformPositions } from '../src/mesh/transform.ts';

// Private fixture. Test the actual planned forest without dropping any trees or filling hollow stems.
assert.ok(process.env.PIECEOUT_SERGEANT_STL, 'Set PIECEOUT_SERGEANT_STL to the private sample path');
const kernel = await loadKernel();
const source = readBinaryStl(Uint8Array.from(await readFile(process.env.PIECEOUT_SERGEANT_STL)).buffer, 1);
assert.equal(source.indices.length / 3, 307750);
const poses = [
  { rotation: [65, 0, 0], preset: 'balanced' },
  { rotation: [40, 20, 0], preset: 'strong' },
  { rotation: [90, 0, 0], preset: 'light' },
];
for (const { rotation, preset } of poses) {
  const mesh = { positions: source.positions.slice(), indices: source.indices };
  transformPositions(mesh.positions, rotationMatrix(source.bounds, rotation));
  let bottom = Infinity;
  for (let i = 2; i < mesh.positions.length; i += 3) bottom = Math.min(bottom, mesh.positions[i]);
  for (let i = 2; i < mesh.positions.length; i += 3) mesh.positions[i] -= bottom;
  for (const nozzle of ['0.2', '0.4']) for (const style of ['Tree', 'Hybrid']) {
    const start = performance.now();
    const plan = style === 'Tree'
      ? planOrganicSupports(mesh, [], organicProfileSettings(nozzle, preset, 'manual'))
      : planSupports(mesh, [], supportProfileSettings(nozzle, preset, 'manual'));
    const ms = Math.round(performance.now() - start);
    const { supported, candidates, roots } = plan.stats;
    assert.ok(supported > 0 && roots > 0);
    assert.equal(supported + plan.missed.length, candidates);
    assert.equal(plan.trees.flatMap((tree) => tree.contacts).length, supported);
    const body = buildSupportSolid(kernel, plan.spans);
    try {
      const { vertProperties, triVerts, numProp } = body.getMesh();
      const encoded = prepareCutStl(kernel, { positions: vertProperties, indices: triVerts }, numProp);
      const saved = createSolid(kernel, readBinaryStl(writeBinaryStl(encoded.mesh, encoded.stride), 1)).body;
      try { verifySupportGrounding(saved); } finally { saved.delete(); }
    } finally { body.delete(); }
    console.log('PASS', rotation.join(','), nozzle, style, preset, supported + '/' + candidates, roots, 'roots', ms, 'ms planning');
  }
}
