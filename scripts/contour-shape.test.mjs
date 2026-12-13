import assert from 'node:assert/strict';
import test from 'node:test';
import { placeConnector, placeSurfaceConnector } from '../src/mesh/connectors.ts';
import { splitClosedSurface } from '../src/mesh/planeSurfaceCut.ts';
import { defaultConnector } from '../src/mesh/connectorSettings.ts';
import { cutFace, sourceFaceIds } from '../src/mesh/cutFaces.ts';
import { findNearbySection, suggestCutRegion, trackedSections } from '../src/mesh/cutGuide.ts';
import { ContourAttachmentError } from '../src/mesh/contourSelection.ts';
import { CONTOUR_MASK_SIZE, contourMask, cutOutline, seamLoops } from '../src/mesh/cutOutline.ts';
import { CutPrecisionError, precisionCutOutlines, precisionCutPlanes, prepareCutStl, verifyCutStl } from '../src/mesh/cutPrecision.ts';
import { createSolid, loadKernel, splitSolid } from '../src/mesh/kernel.ts';
import { splitLocal } from '../src/mesh/localCut.ts';
import { splitOpenSurface } from '../src/mesh/openCut.ts';
import { meshHealth } from '../src/mesh/repair.ts';
import { splitShape } from '../src/mesh/shapeCut.ts';
import { removeShapePoint, setShapeAnchor, shapeProblem } from '../src/mesh/shapeDraft.ts';
import { readBinaryStl, weldStlOutput, writeBinaryStl } from '../src/mesh/stl.ts';
import { planeFrame } from '../src/mesh/plane.ts';
import { makeFixture, makeOpenProngsFixture, makeProngsFixture, makeReturningBranchesFixture, makeWaistFixture } from './fixture.mjs';
import { inspectStl } from './stl-evidence.mjs';

const kernel = await loadKernel();
const plane = { axis: 'Z', offset: 6 };
const parse = (bytes, units = 1) => readBinaryStl(bytes instanceof ArrayBuffer ? bytes : Uint8Array.from(bytes).buffer, units);
const sourceOf = (body) => ({ body, bounds: body.boundingBox(), volume: body.volume() });
function encoded(body) {
  const mesh = body.getMesh();
  return writeBinaryStl({ positions: mesh.vertProperties, indices: mesh.triVerts }, mesh.numProp);
}
function checkRoundTrip(bodies) {
  for (const body of bodies) createSolid(kernel, parse(encoded(body))).body.delete();
}

test('a picked prong stays selected as the plane moves and margin reaches the other prong', () => {
  const mesh = parse(makeProngsFixture());
  const source = createSolid(kernel, mesh, true);
  const region = suggestCutRegion(mesh, plane, [[4, 1, 6]], 'auto', 'pick');
  try {
    for (const offset of [6, 9]) {
      const draft = { ...plane, offset, region };
      const { matches } = trackedSections(mesh, draft);
      const originals = sourceFaceIds(source);
      const { halves, detached } = splitLocal(kernel, source, draft, originals, matches);
      try {
        assert.equal(detached, 'positive');
        assert.deepEqual(halves[0].boundingBox().min, [2, 1, offset]);
        assert.deepEqual(halves[0].boundingBox().max, [6, 7, 14]);
        assert.equal(halves[1].boundingBox().max[2], 14);
        const loops = seamLoops(cutFace(halves[0], draft, originals).seam, draft);
        assert.equal(loops.length, 1);
        const tight = cutOutline(kernel, draft, loops, 0.2);
        const loose = cutOutline(kernel, draft, loops, 20);
        assert.deepEqual(tight.seam, loose.seam);
        assert.ok(Math.max(...loose.edge.filter((_, i) => i % 3 === 0)) > 14);
        assert.ok(tight.fill.indices.length);
        checkRoundTrip(halves);
      } finally { halves.forEach((part) => part.delete()); }
    }
    const lost = { ...plane, region, offset: 14.03 };
    assert.throws(() => trackedSections(mesh, lost), /picked seam ends here/);
    assert.ok(findNearbySection(mesh, lost).offset < 14);
    assert.throws(() => suggestCutRegion(mesh, { ...plane, region, offset: 9 }, [[4, 1, 9]], 'auto', 'add'), /already picked/);
  } finally { source.body.delete(); }
});

test('a bridge stays attached until its second cut seam is explicitly picked', () => {
  const mesh = parse(makeProngsFixture(false, true));
  const source = createSolid(kernel, mesh, true);
  const region = suggestCutRegion(mesh, plane, [[4, 1, 6]], 'auto', 'pick');
  const draft = { ...plane, region };
  const originals = sourceFaceIds(source);
  try {
    const preview = (draft) => splitLocal(kernel, source, draft, originals, trackedSections(mesh, draft).matches);
    let suggestion;
    assert.throws(() => preview(draft), (error) => {
      assert.ok(error instanceof ContourAttachmentError);
      assert.equal(error.suggestions.length, 1);
      suggestion = error.suggestions[0];
      assert.equal(seamLoops(suggestion.seam, plane).length, 1);
      assert.ok(suggestion.snap.anchor[0] > 13);
      return true;
    });
    // One missing triangle on the base is outside the two selected seams.
    const open = { ...mesh, indices: mesh.indices.slice(3) };
    assert.throws(() => splitOpenSurface(kernel, open, draft), ContourAttachmentError);
    const approved = { ...draft, region: { ...region, snap: { ...region.snap, additional: [suggestion.snap] } } };
    const { halves, detached } = preview(approved);
    try {
      assert.equal(detached, 'positive');
      assert.equal(seamLoops(cutFace(halves[0], plane, originals).seam, plane).length, 2);
      assert.deepEqual(halves[0].boundingBox().max, [18, 7, 15]);
      checkRoundTrip(halves);
    } finally { halves.forEach((part) => part.delete()); }
    const openCut = splitOpenSurface(kernel, open, approved);
    assert.equal(openCut.detached, 'positive');
    assert.deepEqual(openCut.halves.map((half) => meshHealth(half).health), [
      { zeroArea: 0, boundary: 0, nonManifold: 0 },
      { zeroArea: 0, boundary: 3, nonManifold: 0 },
    ]);
  } finally { source.body.delete(); }
});

test('Contour and Local split at only the middle seam when both pieces return across the plane', () => {
  const mesh = parse(makeReturningBranchesFixture());
  const source = createSolid(kernel, mesh, true);
  const originals = sourceFaceIds(source);
  try {
    for (const mode of [undefined, 'pick']) {
      const draft = { ...plane, region: suggestCutRegion(mesh, plane, [[12, 0, 6]], 'auto', mode) };
      const matches = mode && trackedSections(mesh, draft).matches;
      const { halves, detached } = splitLocal(kernel, source, draft, originals, matches);
      try {
        assert.equal(detached, 'negative');
        assert.deepEqual(halves[0].boundingBox(), { min: [10, 0, 0], max: [24, 6, 16] });
        assert.deepEqual(halves[1].boundingBox(), { min: [0, 0, 0], max: [14, 6, 13] });
        assert.deepEqual(halves.map((half) => half.volume()), [732, 564]);
        for (const half of halves) {
          const face = cutFace(half, plane, originals);
          assert.deepEqual(face.footprint, [10, 0, 14, 6]);
          assert.equal(seamLoops(face.seam, plane).length, 1);
        }
        checkRoundTrip(halves);
      } finally { halves.forEach((half) => half.delete()); }
      const open = { ...mesh, indices: mesh.indices.slice(3) };
      const surface = splitOpenSurface(kernel, open, draft);
      assert.equal(surface.detached, 'negative');
      assert.equal(seamLoops(surface.seam, draft).length, 1);
      assert.deepEqual(surface.halves.map((half) => meshHealth(half).health.boundary), [0, 3]);
    }
  } finally { source.body.delete(); }
});

test('a waist seam leaves both hanging arms attached to the torso below the plane', () => {
  const waist = { ...plane, offset: 8 };
  const mesh = parse(makeWaistFixture());
  const source = createSolid(kernel, mesh, true);
  const originals = sourceFaceIds(source);
  try {
    for (const mode of [undefined, 'pick']) {
      const draft = { ...waist, region: suggestCutRegion(mesh, waist, [[0, -3, 8]], 'auto', mode) };
      const { halves, detached } = splitLocal(kernel, source, draft, originals, mode && trackedSections(mesh, draft).matches);
      try {
        assert.equal(detached, 'negative');
        assert.deepEqual(halves[0].boundingBox(), { min: [-14, -3, 3], max: [14, 3, 18] });
        assert.deepEqual(halves[1].boundingBox(), { min: [-5, -3, 0], max: [5, 3, 8] });
        assert.deepEqual(halves.map((half) => half.volume()), [1560, 480]);
        for (const half of halves) assert.deepEqual(cutFace(half, waist, originals).footprint, [-5, -3, 5, 3]);
        checkRoundTrip(halves);
      } finally { halves.forEach((half) => half.delete()); }
    }
  } finally { source.body.delete(); }
});

test('all closed cutters recover rounded collinear facets at the requested position', () => {
  const mesh = parse(makeProngsFixture());
  const source = createSolid(kernel, mesh, true);
  const precise = { ...plane, rotation: [-5.602363, -2.339818, 147.8361], offset: 4.415415292232625 };
  const { n } = planeFrame(precise);
  const z = (precise.offset - 4 * n[0] - n[1]) / n[2];
  const originals = sourceFaceIds(source);
  const draft = { ...precise, region: suggestCutRegion(mesh, precise, [[4, 1, z]], 'auto', 'pick') };
  const local = { ...draft, region: { ...draft.region, snap: undefined } };
  const outline = { plane: precise, points: [[-15, -15], [15, -15], [15, 15], [-15, 15]], near: 0, far: 100, closed: true };
  function contour(draft) {
    return splitLocal(kernel, source, draft, originals, trackedSections(mesh, draft).matches).halves;
  }
  function check(halves, mode) {
    try {
      const repaired = halves.map((half) => {
        const output = half.getMesh();
        const indexed = { positions: output.vertProperties, indices: output.triVerts };
        const rounded = weldStlOutput(indexed, output.numProp);
        assert.deepEqual(rounded.mesh, parse(encoded(half)));
        if (rounded.mesh.degenerate) assert.throws(() => verifyCutStl(kernel, indexed, output.numProp), CutPrecisionError);
        const safe = prepareCutStl(kernel, indexed, output.numProp);
        const exported = parse(writeBinaryStl(safe.mesh, safe.stride));
        assert.deepEqual(meshHealth(exported).health, { zeroArea: 0, boundary: 0, nonManifold: 0 });
        assert.deepEqual(exported.bounds, rounded.mesh.bounds);
        const accepted = createSolid(kernel, exported);
        try { assert.ok(Math.abs(accepted.volume - half.volume()) < 1e-5, mode + ' preserves the exported volume'); }
        finally { accepted.body.delete(); }
        return rounded.mesh.degenerate;
      });
      assert.ok(repaired.includes(true), mode + ' exercises the collinear-facet repair');
      if (mode === 'Local' || mode === 'Contour') {
        assert.ok(halves[0].boundingBox().max[0] < 10, mode + ' detaches the picked prong only');
        assert.equal(halves[1].boundingBox().max[2], 14, mode + ' retains the other prong at its original height');
      }
    } finally { halves.forEach((half) => half.delete()); }
  }
  try {
    check(splitSolid(source, precise), 'Global');
    check(splitLocal(kernel, source, local, originals).halves, 'Local');
    check(contour(draft), 'Contour');
    check(splitShape(kernel, source, outline), 'Surface outline');
    const [above, below] = precisionCutPlanes(draft, 20);
    const failed = contour(above), passed = contour(below);
    try {
      const prepare = (half) => {
        const output = half.getMesh();
        return prepareCutStl(kernel, { positions: output.vertProperties, indices: output.triVerts }, output.numProp);
      };
      assert.throws(() => failed.map(prepare), CutPrecisionError, 'four-use welded edges must not be accepted as repaired');
      passed.forEach(prepare);
    } finally { [...failed, ...passed].forEach((half) => half.delete()); }
    assert.equal(below.region, draft.region);
    for (const candidate of precisionCutOutlines(outline, 20)) {
      assert.equal(candidate.points, outline.points);
      assert.equal(candidate.plane, outline.plane);
      assert.ok(Math.abs(candidate.near - outline.near) <= 0.005);
      assert.ok(Math.abs((candidate.far - candidate.near) - 100) < 1e-10);
    }
  } finally { source.body.delete(); }
});

test('translated dense cuts reopen with matching bounds after rounded facet and vertex collisions', () => {
  const mesh = parse(makeFixture({ divisions: 32, curved: true, power: 3, stretch: [1.4, 1, 0.6] }));
  const input = createSolid(kernel, mesh);
  const rotated = input.body.rotate([11, -3, 22]);
  const posed = rotated.translate([90, -75, 220]);
  input.body.delete();
  rotated.delete();
  const draft = { ...plane, rotation: [-5.602363, -2.339818, 147.8361], offset: 201.07282360058073 };
  const { n: normal } = planeFrame(draft);
  try {
    const halves = splitSolid(sourceOf(posed), draft);
    try {
      let encodingCollision = false;
      let combinedVolume = 0;
      for (const half of halves) {
        const output = half.getMesh();
        const indexed = { positions: output.vertProperties, indices: output.triVerts };
        const rounded = weldStlOutput(indexed, output.numProp);
        encodingCollision ||= rounded.mesh.degenerate && rounded.mergedVertices > 0;
        const accepted = prepareCutStl(kernel, indexed, output.numProp);
        const file = Buffer.from(writeBinaryStl(accepted.mesh, accepted.stride));
        const facets = inspectStl(file, { normal, offset: draft.offset });
        assert.equal(facets.degenerateFacets, 0);
        assert.ok(facets.capFacets > 0);
        assert.deepEqual(accepted.bounds, { min: facets.min, max: facets.max });
        assert.ok(Math.abs(accepted.volume - facets.volume) < 1e-7);
        assert.deepEqual(meshHealth(parse(file)).health, { zeroArea: 0, boundary: 0, nonManifold: 0 });
        combinedVolume += facets.volume;
      }
      assert.ok(encodingCollision);
      assert.ok(Math.abs(combinedVolume - posed.volume()) < 0.01);
    } finally { halves.forEach((half) => half.delete()); }
  } finally { posed.delete(); }
});

test('picking the inner rim of a hollow part selects one material seam and preserves its bore', () => {
  const outer = kernel.Manifold.cube([20, 20, 16], true);
  const bore = kernel.Manifold.cylinder(24, 4, 4, 32, true);
  const body = outer.subtract(bore);
  const source = sourceOf(body);
  const mesh = parse(encoded(body));
  const section = { ...plane, offset: 2 };
  const draft = { ...section, region: suggestCutRegion(mesh, section, [[4, 0, 2]], 'auto', 'pick') };
  const { sections, matches } = trackedSections(mesh, draft);
  assert.equal(sections.length, 1);
  assert.equal(sections[0].length, 2);
  const { pixels, bounds } = contourMask(sections.flat());
  const size = CONTOUR_MASK_SIZE;
  const sample = (x, y) => pixels[Math.floor((y - bounds[1]) * size / (bounds[3] - bounds[1])) * size +
    Math.floor((x - bounds[0]) * size / (bounds[2] - bounds[0]))];
  assert.equal(sample(0, 0), 0);
  assert.equal(sample(8, 0), 255);
  const originals = sourceFaceIds(source);
  const { halves } = splitLocal(kernel, source, draft, originals, matches);
  try {
    assert.equal(seamLoops(cutFace(halves[0], draft, originals).seam, draft).length, 2);
    assert.ok(halves[0].volume() < 20 * 20 * 6);
    checkRoundTrip(halves);
  } finally { [...halves, body, bore, outer].forEach((part) => part.delete()); }
});

test('a tapered section changes shape and size as the cut moves along its axis', () => {
  const body = kernel.Manifold.cylinder(16, 2, 7, 24);
  const mesh = parse(encoded(body));
  try {
    const region = suggestCutRegion(mesh, plane, [[2 + 5 * 6 / 16, 0, 6]], 'auto', 'pick');
    const first = trackedSections(mesh, { ...plane, region }).sections[0][0];
    const next = trackedSections(mesh, { ...plane, region, offset: 12 }).sections[0][0];
    const width = (loop) => Math.max(...loop.map(([x]) => x)) - Math.min(...loop.map(([x]) => x));
    assert.ok(first.length > 24 && next.length > 24);
    assert.ok(width(next) - width(first) > 3);
  } finally { body.delete(); }
});

test('a tracked intact seam leaves the other open prong available for repair', () => {
  const mesh = parse(makeOpenProngsFixture());
  const draft = { ...plane, region: suggestCutRegion(mesh, plane, [[4, 1, 6]], 'auto', 'pick') };
  const { halves, detached } = splitOpenSurface(kernel, mesh, draft);
  assert.equal(detached, 'positive');
  assert.deepEqual(meshHealth(halves[0]).health, { zeroArea: 0, boundary: 0, nonManifold: 0 });
  assert.deepEqual(meshHealth(halves[1]).health, { zeroArea: 0, boundary: 4, nonManifold: 0 });
});

test('auto finds a connector beside a hole while manual gives actionable size and position errors', () => {
  const box = kernel.Manifold.cube([20, 20, 16], true);
  const hole = kernel.Manifold.cylinder(24, 4, 4, 32, true);
  const body = box.subtract(hole);
  const source = sourceOf(body), draft = { ...plane, offset: 0 };
  const halves = splitSolid(source, draft);
  try {
    const face = cutFace(halves[0], draft, sourceFaceIds(source));
    const settings = { ...defaultConnector, nozzle: '0.4' };
    assert.throws(() => placeConnector(kernel, halves, draft, face, settings), /more room on the cut face/);
    assert.throws(() => placeConnector(kernel, halves, draft, face, { ...settings, diameter: 1.1 }), /at least 1.2 mm/);
    const { pair, fit } = placeConnector(kernel, halves, draft, face, { ...settings, placement: 'auto' });
    try {
      assert.ok(Math.hypot(fit.settings.u, fit.settings.v) > 4);
      assert.ok(fit.faceLimit >= fit.settings.diameter);
      checkRoundTrip(pair);
    } finally { pair.forEach((part) => part.delete()); }
  } finally { [...halves, body, hole, box].forEach((part) => part.delete()); }
});

test('joint edits preserve the exterior of both preview pieces on tilted and left-handed planes', () => {
  const mesh = parse(makeFixture({ divisions: 10, center: [6, 2, 3] }));
  const source = createSolid(kernel, mesh);
  try {
    for (const axis of ['Y', 'Z']) {
      const cut = splitClosedSurface(kernel, mesh, source, { axis, offset: 2.41, rotation: [8, 12, 4] }, true);
      for (const shape of ['round', 'tapered', 'square']) {
        const settings = { ...defaultConnector, shape, pegSide: axis === 'Y' ? 'negative' : 'positive' };
        const joined = placeSurfaceConnector(kernel, cut, settings);
        for (const [i, part] of joined.halves.entries()) {
          const original = cut.halves[i].mesh;
          const bytes = writeBinaryStl(part.mesh, part.stride);
          const boundary = 84 + 50 * (original.indices.length / 3 - cut.capTriangles);
          assert.deepEqual(bytes.slice(84, boundary), writeBinaryStl(original).slice(84, boundary));
          assert.equal(inspectStl(Buffer.from(bytes)).degenerateFacets, 0);
          assert.equal(part.volume > cut.halves[i].volume, i === (axis === 'Y' ? 1 : 0));
        }
      }
      assert.throws(() => placeSurfaceConnector(kernel, cut, { ...defaultConnector, u: 90 }), /more room/);
    }
  } finally { source.body.delete(); }
});

test('Auto keeps peg width on shallow cuts and looks past a thin center for full insertion depth', () => {
  const draft = { ...plane, offset: 0 };
  const settings = { ...defaultConnector, nozzle: '0.4' };
  for (const pocket of [true, false]) {
    const block = kernel.Manifold.cube([36, 36, pocket ? 12 : 6], true);
    const tool = kernel.Manifold.cube([1, 1, 6], true);
    const recess = tool.translate([0, 0, -5.9]);
    const body = block.subtract(recess);
    const source = sourceOf(body);
    const halves = splitSolid(source, draft);
    try {
      const face = cutFace(halves[0], draft, sourceFaceIds(source));
      assert.throws(() => placeConnector(kernel, halves, draft, face, settings), /thin wall/);
      const { pair, fit } = placeConnector(kernel, halves, draft, face, { ...settings, placement: 'auto' });
      try {
        assert.equal(fit.settings.diameter, settings.diameter);
        if (pocket) {
          assert.equal(fit.settings.depth, settings.depth);
          assert.ok(Math.hypot(fit.settings.u, fit.settings.v) > 2.5);
        } else assert.ok(fit.settings.depth < settings.depth);
        checkRoundTrip(pair);
      } finally { pair.forEach((part) => part.delete()); }
    } finally { [...halves, body, recess, tool, block].forEach((part) => part.delete()); }
  }
});

test('bounded shape keeps geometry at the same U/V behind the cut and rejects crossed, empty, or reversed cutters', () => {
  const source = createSolid(kernel, parse(makeProngsFixture(), 2), true);
  const shape = { plane: { ...plane, offset: 0 },
    points: [[2, 0], [14, 0], [14, 16], [8, 16], [8, 18], [2, 18]], near: 12, far: 30, closed: true };
  try {
    const [piece, remainder] = splitShape(kernel, source, shape);
    try {
      assert.deepEqual(piece.boundingBox().min, [4, 2, 12]);
      assert.deepEqual(piece.boundingBox().max, [12, 14, 28]);
      assert.ok(Math.abs(piece.volume() - 192 * 8) < 1e-6);
      assert.ok(Math.abs(piece.volume() + remainder.volume() - source.volume) < 1e-6);
      assert.deepEqual(remainder.boundingBox(), source.bounds);
      checkRoundTrip([piece, remainder]);
    } finally { piece.delete(); remainder.delete(); }
    assert.throws(() => splitShape(kernel, source, { ...shape, near: 31 }), /far depth beyond/);
    assert.throws(() => splitShape(kernel, source, { ...shape, near: 40, far: 42 }), /leave material/);
    assert.throws(() => splitShape(kernel, source, { ...shape, points: [[0, 0], [5, 5], [0, 5], [5, 0]] }), /cross itself/);
  } finally { source.body.delete(); }
});

test('surface points retain different world depths and update one fixed projected outline', () => {
  const start = { plane: { ...plane, offset: 10, rotation: [0, 90, 0] }, points: [], near: -0.25, far: 1,
    fitDepth: true, closed: false };
  const anchors = [[10, 1, 2], [9, 5, 2], [13, 3, 7]];
  const shape = { ...anchors.reduce((draft, anchor) => setShapeAnchor(draft, anchor), start), closed: true };
  assert.deepEqual(shape.anchors, anchors);
  assert.deepEqual(shape.points.map(([u, v]) => [Math.round(u), Math.round(v)]), [[-2, 1], [-2, 5], [-7, 3]]);
  assert.ok(shape.near < -1 && shape.far > 3);
  assert.equal(shapeProblem(shape), undefined);
  const moved = setShapeAnchor({ ...shape, fitDepth: false }, [20, 3, 10], 2);
  assert.deepEqual(moved.anchors[2], [20, 3, 10]);
  assert.equal(moved.far, shape.far);
  assert.equal(removeShapePoint(moved).anchors.length, 2);
  assert.match(shapeProblem({ ...shape, anchors: [[0, 0, 0], ...anchors.slice(1)] }), /selected model/);
});
