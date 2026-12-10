import assert from 'node:assert/strict';
import test from 'node:test';
import { cutFace, sourceFaceIds } from '../src/mesh/cutFaces.ts';
import { seamLoops } from '../src/mesh/cutOutline.ts';
import { suggestCutRegion, trackedSections } from '../src/mesh/cutGuide.ts';
import { createSolid, loadKernel } from '../src/mesh/kernel.ts';
import { splitLocal } from '../src/mesh/localCut.ts';
import { splitClosedSurface } from '../src/mesh/planeSurfaceCut.ts';
import { readBinaryStl, writeBinaryStl } from '../src/mesh/stl.ts';
import { makeOpposingTipsFixture, makeProngsFixture } from './fixture.mjs';

const kernel = await loadKernel();
const plane = { axis: 'Z', offset: 6 };

test('Local releases both enclosed tips even when they extend in opposite directions', () => {
  const mesh = readBinaryStl(Uint8Array.from(makeOpposingTipsFixture()).buffer, 1);
  const source = createSolid(kernel, mesh, true);
  const originals = sourceFaceIds(source);
  try {
    const planeAndRegion = { ...plane, region: { u: 7, v: 3, width: 15, height: 8, side: 'auto' } };
    const cut = splitLocal(kernel, source, planeAndRegion, originals);
    try {
      const tipIndex = Number(cut.detached === 'negative');
      assert.equal(cut.partial, false);
      assert.equal(cut.halves[tipIndex].volume(), 240);
      assert.deepEqual(cut.halves[tipIndex].boundingBox(), { min: [0, 0, 3], max: [14, 6, 13] });
      assert.equal(cut.halves[1 - tipIndex].volume(), source.volume - 240);
      for (const half of cut.halves) {
        assert.equal(seamLoops(cutFace(half, plane, originals).seam, plane).length, 2);
        const { vertProperties, triVerts, numProp } = half.getMesh();
        const saved = readBinaryStl(writeBinaryStl({ positions: vertProperties, indices: triVerts }, numProp), 1);
        createSolid(kernel, saved).body.delete();
      }
    } finally { cut.halves.forEach((half) => half.delete()); }

    const grazing = { ...plane, region: { ...planeAndRegion.region, u: 5.5, width: 12 } };
    const preserved = splitLocal(kernel, source, grazing, originals);
    try {
      assert.equal(preserved.partial, true);
      assert.equal(preserved.detached, 'positive');
      assert.equal(preserved.halves[0].volume(), 168);
      assert.equal(preserved.halves[1].volume(), source.volume - 168);
    } finally { preserved.halves.forEach((half) => half.delete()); }
  } finally { source.body.delete(); }
});

test('Contour only releases opposing tips when each exact section is picked', () => {
  const mesh = readBinaryStl(Uint8Array.from(makeOpposingTipsFixture()).buffer, 1);
  const source = createSolid(kernel, mesh, true);
  const originals = sourceFaceIds(source);
  try {
    const first = suggestCutRegion(mesh, plane, [[2, 0, 6]], 'auto', 'pick');
    const both = suggestCutRegion(mesh, { ...plane, region: first }, [[12, 0, 6]], 'auto', 'add');
    for (const [region, expectedVolume, seamCount] of [[first, 168, 1], [both, 240, 2]]) {
      const draft = { ...plane, region };
      const cut = splitLocal(kernel, source, draft, originals, trackedSections(mesh, draft).matches);
      try {
        const piece = cut.halves[Number(cut.detached === 'negative')];
        assert.equal(piece.volume(), expectedVolume);
        assert.equal(seamLoops(cutFace(piece, plane, originals).seam, plane).length, seamCount);
      } finally { cut.halves.forEach((half) => half.delete()); }
    }
  } finally { source.body.delete(); }
});

test('a Local stroke selects exactly the prongs it hits, including across empty space', () => {
  const mesh = readBinaryStl(Uint8Array.from(makeProngsFixture()).buffer, 1);
  const source = createSolid(kernel, mesh);
  const first = [[3, 1, 6], [5, 1, 6]];
  const both = [...first, null, null, [15, 1, 6], [17, 1, 6]];
  try {
    for (const [hits, count] of [[first, 1], [both, 2], [both.toReversed(), 2]]) {
      const region = suggestCutRegion(mesh, plane, hits, 'auto', 'stroke');
      const draft = { ...plane, region };
      assert.equal(trackedSections(mesh, draft).matches.length, count);
      const cut = splitClosedSurface(kernel, mesh, source, draft, true);
      assert.equal(cut.detached, 'positive');
      assert.equal(cut.plane.offset, plane.offset);
      assert.equal(cut.halves[0].volume, 192 * count);
      assert.ok(Math.abs(cut.halves[1].volume - (source.volume - 192 * count)) < 1e-8);
      const saved = readBinaryStl(writeBinaryStl(cut.halves[0].mesh), 1);
      const { body } = createSolid(kernel, saved);
      const components = body.decompose();
      try {
        assert.equal(components.length, count);
        assert.equal(cut.halves[1].bounds.max[2], count === 1 ? 14 : 6);
      } finally {
        components.forEach((piece) => piece.delete());
        body.delete();
      }
    }
  } finally { source.body.delete(); }
});
