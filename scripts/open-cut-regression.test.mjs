import assert from 'node:assert/strict';
import test from 'node:test';
import { CutPrecisionError } from '../src/mesh/cutPrecision.ts';
import { suggestCutRegion } from '../src/mesh/cutGuide.ts';
import { loadKernel } from '../src/mesh/kernel.ts';
import { splitOpenSurface, splitOpenWithPrecisionRetry } from '../src/mesh/openCut.ts';
import { planeFrame } from '../src/mesh/plane.ts';
import { meshHealth } from '../src/mesh/repair.ts';
import { readBinaryStl, weldStlOutput, writeBinaryStl } from '../src/mesh/stl.ts';
import { makeFixture, makeOpposingTipsFixture, makeOpenProngsFixture } from './fixture.mjs';

const kernel = await loadKernel();
const parse = (bytes) => readBinaryStl(Uint8Array.from(bytes).buffer, 1);
const openProngs = parse(makeOpenProngsFixture());
const roundTrip = (surface) => readBinaryStl(writeBinaryStl(surface), 1);

// These tilted cuts pass indexed seam checks before STL rounding. The first
// welds to an original vertex and the second collapses a facet without a weld.
const collisionCases = [
  ['seam weld', [6.414319925010204, 10.483080849982798, 25.033488161861897], 2.5472324159319455],
  ['collapsed facet', [11.151505375280976, 10.094692806713283, -25.27429237961769], 0.9305775195275329],
];
for (const [name, rotation, offset] of collisionCases) {
  test(`open cut retries an STL ${name} before returning both capped pieces`, () => {
    const plane = { axis: 'Z', rotation, offset };
    const { n } = planeFrame(plane);
    const hit = [4, 1, (offset - 4 * n[0] - n[1]) / n[2]];
    for (const region of [undefined, suggestCutRegion(openProngs, plane, [hit]),
      suggestCutRegion(openProngs, plane, [hit], 'auto', 'pick')]) {
      const draft = { ...plane, region };
      assert.throws(() => splitOpenSurface(kernel, openProngs, draft), CutPrecisionError);
      const cut = splitOpenWithPrecisionRetry(kernel, openProngs, draft);
      assert.ok(cut.seam.length > 0);
      assert.equal(cut.plane.region, region);
      assert.ok(Math.abs(cut.plane.offset - offset) > 0 && Math.abs(cut.plane.offset - offset) < 0.005);
      assert.deepEqual(cut.halves.map((half) => meshHealth(roundTrip(half)).health), [
        { zeroArea: 0, boundary: 4, nonManifold: 0 }, { zeroArea: 0, boundary: 0, nonManifold: 0 },
      ]);
    }
  });
}

test('open Local caps both enclosed tips and keeps the base defect on the remainder', () => {
  const mesh = parse(makeOpposingTipsFixture(true));
  const plane = { axis: 'Z', offset: 6, region: { u: 7, v: 3, width: 15, height: 8, side: 'auto' } };
  const cut = splitOpenWithPrecisionRetry(kernel, mesh, plane);
  assert.equal(cut.plane.offset, plane.offset);
  const detached = cut.detached === 'positive' ? 0 : 1;
  assert.equal(weldStlOutput(cut.halves[detached], 3).volume, 240);
  assert.deepEqual(meshHealth(roundTrip(cut.halves[detached])).health, { zeroArea: 0, boundary: 0, nonManifold: 0 });
  assert.deepEqual(meshHealth(roundTrip(cut.halves[1 - detached])).health, { zeroArea: 0, boundary: 3, nonManifold: 0 });
});

test('open Global can separate existing shells in a gap without adding caps or defects', () => {
  const lower = makeFixture({ size: 12, center: [0, 0, -12], omitLast: true });
  const upper = makeFixture({ size: 12, center: [0, 0, 12] });
  const mesh = Buffer.concat([lower, upper.subarray(84)]);
  mesh.writeUInt32LE(lower.readUInt32LE(80) + upper.readUInt32LE(80), 80);
  const cut = splitOpenWithPrecisionRetry(kernel, parse(mesh), { axis: 'Z', offset: 0 });
  assert.equal(cut.seam.length, 0);
  assert.deepEqual(cut.halves.map((half) => roundTrip(half)), [parse(upper), parse(lower)]);
});
