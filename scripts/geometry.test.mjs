import assert from 'node:assert/strict';
import test from 'node:test';
import { createSolid, loadKernel, splitSolid } from '../src/mesh/kernel.ts';
import { createDetail, createPreview } from '../src/mesh/preview.ts';
import { readBinaryStl, writeBinaryStl } from '../src/mesh/stl.ts';
import { makeFixture, makeOpenProngsFixture, makeProngsFixture, makeStitchFixture } from './fixture.mjs';
import { cutFace, sourceFaceIds } from '../src/mesh/cutFaces.ts';
import { inspectStl } from './stl-evidence.mjs';

import { planeFrame, planeCenter, placePlane, projectedRange, transformCap } from '../src/mesh/plane.ts';
import { splitOpenSurface, splitOpenWithPrecisionRetry } from '../src/mesh/openCut.ts';
import { suggestCutRegion, suggestGlobalCut, trackedSections } from '../src/mesh/cutGuide.ts';
import { createSectionIndex } from '../src/mesh/sectionIndex.ts';
import { measureOverhangs } from '../src/mesh/overhang.ts';
import { platePose } from '../src/mesh/placement.ts';
import { placementPlanes, supportPoint } from '../src/mesh/placementPlanes.ts';
import { splitLocal } from '../src/mesh/localCut.ts';
import { meshHealth, repairMesh } from '../src/mesh/repair.ts';
import { rotationMatrix, transformPoint, transformPositions } from '../src/mesh/transform.ts';
import { commitScene, emptyScene, initialHistory, restoreScene } from '../src/ui/scene.ts';

const kernel = await loadKernel();

/** Isolate a Node Buffer's byte range before handing it to the browser-style parser. */
function parse(bytes, scale = 1) {
  return readBinaryStl(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), scale);
}

/** Verify a full-resolution kernel half as independent binary STL bytes. */
function verifyHalf(half, plane) {
  const mesh = half.getMesh();
  const bytes = writeBinaryStl({ positions: mesh.vertProperties, indices: mesh.triVerts }, mesh.numProp);
  const result = inspectStl(Buffer.from(bytes), plane);
  assert.ok(result.capFacets > 0);
  assert.equal(result.degenerateFacets, 0);
  return result;
}

test('binary STL welding, unit conversion, and independent closed-cap round trip', () => {
  for (const units of [1, 25.4]) {
    const parsed = parse(makeFixture({ units }), units);
    assert.equal(parsed.indices.length / 3, 12);
    assert.equal(parsed.positions.length / 3, 8);
    assert.deepEqual(parsed.bounds, { min: [-20, -20, -20], max: [20, 20, 20] });
    const input = createSolid(kernel, parsed);
    const halves = splitSolid(input, { axis: 'X', offset: 5 });
    try {
      const [positive, negative] = halves.map((half) => verifyHalf(half, { axis: 0, offset: 5 }));
      assert.deepEqual(positive.min, [5, -20, -20]);
      assert.deepEqual(positive.max, [20, 20, 20]);
      assert.deepEqual(negative.min, [-20, -20, -20]);
      assert.deepEqual(negative.max, [5, 20, 20]);
      assert.ok(Math.abs(positive.volume - 24_000) < 1e-6);
      assert.ok(Math.abs(negative.volume - 40_000) < 1e-6);
    } finally {
      halves.forEach((half) => half.delete());
      input.body.delete();
    }
  }
});

test('plane through existing vertices yields two exportable, closed halves', () => {
  const parsed = parse(makeFixture({ divisions: 12, curved: true }));
  const input = createSolid(kernel, parsed);
  const halves = splitSolid(input, { axis: 'Z', offset: 0 });
  try {
    const pieces = halves.map((half) => verifyHalf(half, { axis: 2, offset: 0 }));
    assert.ok(pieces.every((piece) => piece.volume > 0));
    assert.ok(Math.abs(pieces[0].volume + pieces[1].volume - input.volume) < input.volume * 1e-4);
  } finally {
    halves.forEach((half) => half.delete());
    input.body.delete();
  }
});

test('rejects incomplete records, non-finite coordinates, and invalid conversion', () => {
  const original = makeFixture();
  assert.throws(() => parse(original.subarray(0, -1)), /complete triangle table/);
  assert.throws(() => parse(original, 0), /positive unit conversion/);
  original.writeFloatLE(Infinity, 96);
  assert.throws(() => parse(original), /non-finite/);
});

test('open, inward, and collapsed meshes can be decoded but are rejected for cutting', () => {
  assert.throws(() => createSolid(kernel, parse(makeFixture({ omitLast: true }))), /closed/);
  assert.throws(() => createSolid(kernel, parse(makeFixture({ reverse: true }))), /positive volume/);
  const collapsed = makeFixture();
  collapsed.copy(collapsed, 108, 96, 108);
  assert.throws(() => createSolid(kernel, parse(collapsed)), /Zero-area/);
});

test('a tangent or out-of-range plane leaves the source available for a later valid cut', () => {
  const input = createSolid(kernel, parse(makeFixture()));
  try {
    assert.throws(() => splitSolid(input, { axis: 'Z', offset: 20 }), /inside the model/);
    assert.throws(() => splitSolid(input, { axis: 'Z', offset: NaN }), /inside the model/);
    assert.equal(input.body.volume(), 64_000);
    const halves = splitSolid(input, { axis: 'Z', offset: 0 });
    halves.forEach((half) => half.delete());
  } finally {
    input.body.delete();
  }
});

test('dense preview is bounded and leaves the full mesh intact', async () => {
  const mesh = parse(makeFixture({ divisions: 50, curved: true }));
  const originalCount = mesh.indices.length;
  const preview = await createPreview(mesh);
  assert.equal(preview.mode, 'surface');
  assert.ok(preview.indices.length > 0 && preview.indices.length <= 24_000 * 3);
  assert.equal(mesh.indices.length, originalCount);
  assert.notEqual(preview.indices.buffer, mesh.indices.buffer);
});

test('detail retains full indices and the displayed world rotation matches the kernel export', () => {
  const mesh = parse(makeFixture({ divisions: 4, curved: true }));
  const detail = createDetail(mesh);
  assert.strictEqual(detail.indices, mesh.indices);
  assert.strictEqual(detail.positions, mesh.positions);
  assert.equal(detail.normals.length, mesh.positions.length);
  const solid = createSolid(kernel, mesh);
  const rotation = [23, 45, 61];
  const matrix = rotationMatrix(mesh.bounds, rotation);
  const rotated = solid.body.transform(matrix);
  try {
    const output = rotated.getMesh();
    const sourcePoint = Array.from(mesh.positions.slice(0, 3));
    const transformed = transformPoint(matrix, sourcePoint);
    const matches = Array.from({ length: output.numVert }, (_, i) => i * output.numProp).some((index) =>
      transformed.every((value, axis) => Math.abs(value - output.vertProperties[index + axis]) < 0.001));
    assert.ok(matches);
    assert.ok(Math.abs(rotated.volume() - solid.volume) < 1e-5);
  } finally {
    rotated.delete();
    solid.body.delete();
  }
});

test('local split detaches one prong and keeps the neighboring prong attached', () => {
  const base = kernel.Manifold.cube([20, 8, 4]);
  const raw = kernel.Manifold.cube([4, 6, 12]);
  const left = raw.translate([2, 1, 2]);
  const right = raw.translate([14, 1, 2]);
  const body = kernel.Manifold.union([base, left, right]);
  const source = { body, bounds: body.boundingBox(), volume: body.volume() };
  let halves;
  try {
    const plane = { axis: 'Z', offset: 6, region: { u: 4, v: 4, width: 6, height: 8, side: 'positive' } };
    halves = splitLocal(kernel, source, plane).halves;
    const [detached, retained] = halves.map((half) => verifyHalf(half, { axis: 2, offset: 6 }));
    assert.deepEqual(detached.min, [2, 1, 6]);
    assert.deepEqual(detached.max, [6, 7, 14]);
    assert.equal(detached.volume, 192);
    assert.equal(retained.max[2], 14);
    assert.ok(Math.abs(detached.volume + retained.volume - source.volume) < 1e-6);
    assert.throws(() => splitLocal(kernel, source, { ...plane, region: { ...plane.region, width: 2 } }), /part of a cut seam/);
    assert.throws(() => splitLocal(kernel, source, { ...plane, region: { ...plane.region, u: 40 } }), /no complete cut seam/);
  } finally {
    halves?.forEach((half) => half.delete());
    [body, base, raw, left, right].forEach((part) => part.delete());
  }
});

test('automatic Local detaches a whole prong while grazing its neighbor and ignores a coplanar shell face', () => {
  const prongs = createSolid(kernel, parse(makeProngsFixture()));
  const raw = kernel.Manifold.cube([3, 3, 2]);
  const shell = raw.translate([7, 2, 6]);
  const body = prongs.body.add(shell);
  const source = { body, bounds: body.boundingBox(), volume: body.volume() };
  const plane = { axis: 'Z', offset: 6, region: { u: 8.5, v: 4, width: 15, height: 8, side: 'auto' } };
  try {
    const cut = splitLocal(kernel, source, plane);
    try {
      assert.equal(cut.detached, 'positive');
      assert.equal(cut.partial, true);
      const [edge, rest] = cut.halves.map((half) => verifyHalf(half, { axis: 2, offset: 6 }));
      assert.deepEqual(edge.max, [6, 7, 14]);
      assert.ok(Math.abs(edge.volume - 192) < 1e-7);
      assert.equal(rest.max[2], 14);
      assert.ok(Math.abs(edge.volume + rest.volume - source.volume) < 1e-7);
      const cap = cutFace(cut.halves[0], plane, sourceFaceIds(source));
      assert.deepEqual(cap.footprint, [2, 1, 6, 7]);
      assert.ok(cap.seam.length >= 24);
    } finally {
      cut.halves.forEach((half) => half.delete());
    }
  } finally {
    [body, shell, raw, prongs.body].forEach((solid) => solid.delete());
  }
});

test('automatic Local keeps the cavity in the smaller piece from either plane direction', () => {
  const box = kernel.Manifold.cube([20, 20, 20], true);
  const raw = kernel.Manifold.cube([3, 3, 3], true);
  const voidBody = raw.translate([0, 0, 4]);
  const body = box.subtract(voidBody);
  const source = { body, bounds: body.boundingBox(), volume: body.volume() };
  const plane = { axis: 'Z', offset: 0, region: { u: 0, v: 0, width: 21, height: 21, side: 'auto' } };
  try {
    for (const flip of [false, true]) {
      const { halves, detached } = splitLocal(kernel, source, flip ? { ...plane, rotation: [0, 180, 0] } : plane);
      try {
        assert.equal(detached, flip ? 'negative' : 'positive');
        const [tip, base] = (flip ? [...halves].reverse() : halves).map((half) => verifyHalf(half, { axis: 2, offset: 0 }));
        assert.ok(Math.abs(tip.volume - 3973) < 1e-7);
        assert.ok(Math.abs(base.volume - 4000) < 1e-7);
      } finally {
        halves.forEach((half) => half.delete());
      }
    }
  } finally {
    [body, voidBody, raw, box].forEach((part) => part.delete());
  }
});

test('a Global plane between disconnected solids has no generated seam or connector seat', () => {
  const raw = kernel.Manifold.cube([4, 4, 4], true);
  const top = raw.translate([0, 0, 2]), bottom = raw.translate([0, 0, -3]);
  const body = top.add(bottom);
  const source = { body, bounds: body.boundingBox(), volume: body.volume() };
  const plane = { axis: 'Z', offset: 0 };
  try {
    const halves = splitSolid(source, plane);
    try {
      for (const half of halves) {
        assert.equal(cutFace(half, plane, sourceFaceIds(source)), null);
        assert.ok(Math.abs(half.volume() - 64) < 1e-7);
      }
    } finally {
      halves.forEach((half) => half.delete());
    }
  } finally {
    [body, top, bottom, raw].forEach((part) => part.delete());
  }
});

test('repair removes collapsed and duplicate faces, caps small holes, and flags large holes', () => {
  const mesh = parse(makeFixture({ size: 1, omitLast: true }));
  const indices = new Uint32Array(mesh.indices.length + 6);
  const [a, b, c] = mesh.indices;
  indices.set(mesh.indices);
  indices.set([a, a, c, b, c, a], mesh.indices.length);
  const damaged = { ...mesh, indices, degenerate: true, zeroArea: 1 };
  const { mesh: repaired, report } = repairMesh(kernel, damaged);
  assert.deepEqual(report, { removedZeroArea: 1, removedDuplicates: 1, filledHoles: 1, stitchedSeams: 0, flippedFaces: 0 });
  assert.deepEqual(meshHealth(repaired).health, { zeroArea: 0, boundary: 0, nonManifold: 0 });
  const body = createSolid(kernel, repaired);
  assert.equal(body.volume, 1);
  body.body.delete();

  const large = parse(makeFixture({ omitLast: true }));
  const incomplete = repairMesh(kernel, large);
  assert.equal(incomplete.report.filledHoles, 0);
  assert.equal(meshHealth(incomplete.mesh).health.boundary, 3);
  assert.throws(() => createSolid(kernel, incomplete.mesh), /closed/);
});

test('repair fills a narrow three-edge opening longer than the general hole limit', () => {
  const open = parse(makeFixture({ size: 6, omitLast: true }));
  for (let i = 0; i < open.positions.length; i += 3) open.positions[i] *= 0.05;
  const source = parse(Buffer.from(writeBinaryStl(open)));
  assert.equal(meshHealth(source).health.boundary, 3);
  const { mesh, report } = repairMesh(kernel, source);
  assert.equal(report.filledHoles, 1);
  assert.equal(report.stitchedSeams, 0);
  assert.deepEqual(mesh.positions, source.positions);
  const inspected = inspectStl(Buffer.from(writeBinaryStl(mesh)));
  assert.ok(Math.abs(inspected.volume - 10.8) < 1e-5);
});

test('scene history keeps 15 actions, supports redo, and clears redo on a new edit', () => {
  const first = { ...emptyScene, selection: ['first'] };
  let history = commitScene(initialHistory, first);
  for (let i = 0; i < 17; i++) history = commitScene(history, { ...emptyScene, selection: [String(i)] });
  assert.equal(history.past.length, 15);
  assert.equal(history.evicted, true);
  history = restoreScene(history, 'undo');
  assert.deepEqual(history.present.selection, ['15']);
  history = restoreScene(history, 'redo');
  assert.deepEqual(history.present.selection, ['16']);
  history = commitScene(restoreScene(history, 'undo'), first);
  assert.equal(history.future.length, 0);
});

test('scene and history byte budgets count each shared geometry asset once', () => {
  function part(id, mebibytes) {
    const mesh = { positions: new Float32Array(), indices: new Uint32Array() };
    const inspection = { preview: mesh, detail: { ...mesh, normals: new Float32Array() } };
    const asset = { inspection, source: { file: { size: mebibytes * 1024 ** 2 } } };
    return { id, asset, rotation: [0, 0, 0] };
  }
  const first = part('a', 400);
  const second = part('b', 400);
  const third = part('c', 400);
  let history = commitScene(initialHistory, { parts: [first], selection: ['a'] });
  history = commitScene(history, { parts: [{ ...first, rotation: [0, 0, 90] }], selection: ['a'] });
  assert.equal(history.past.length, 2);
  assert.throws(() => commitScene(history, { parts: [first, second], selection: [] }), /memory budget/);
  history = commitScene(history, { parts: [second], selection: ['b'] });
  assert.equal(history.past.length, 3);
  assert.equal(restoreScene(history, 'undo').present.parts[0].asset, first.asset);
  history = commitScene(history, { parts: [third], selection: ['c'] });
  assert.equal(history.past.length, 1);
  assert.equal(restoreScene(history, 'undo').present.parts[0].asset, second.asset);
  assert.equal(history.evicted, true);
});

test('a tilted cutter pivots around its handle, then splits a translated cube on that exact plane', () => {
  const solid = createSolid(kernel, parse(makeFixture()));
  const moved = solid.body.transform(rotationMatrix(solid.bounds, [0, 0, 0], [35, -12, 3]));
  const bounds = moved.boundingBox();
  const anchor = [37, -14, 4];
  const plane = placePlane({ axis: 'Z', offset: 0 }, anchor, [30, 0, 20]);
  const normal = [0, -0.5, Math.sqrt(3) / 2]; // XYZ order: spinning about Z first leaves +Z intact.
  assert.ok(planeCenter(plane, bounds).every((v, i) => Math.abs(v - anchor[i]) < 1e-9));
  assert.ok(planeFrame(plane).n.every((v, i) => Math.abs(v - normal[i]) < 1e-9));
  const [low, high] = projectedRange(bounds, normal);
  assert.ok(plane.offset > low && plane.offset < high);
  const halves = splitSolid({ body: moved, bounds, volume: solid.volume }, plane);
  try {
    const measured = halves.map((body) => verifyHalf(body, { normal, offset: plane.offset }));
    assert.ok(measured[0].minDistance > -1e-5 && measured[1].maxDistance < 1e-5);
    assert.ok(Math.abs(measured[0].volume + measured[1].volume - solid.volume) < 0.02);
    const region = { u: 0, v: 0, width: 100, height: 100, side: 'negative' };
    const local = placePlane({ axis: 'Y', offset: 0, region }, [35, -12, 14], [-15, 22, 7]);
    const target = halves[0];
    const { halves: recut } = splitLocal(kernel, { body: target, bounds: target.boundingBox(), volume: target.volume() }, local);
    try {
      const outputs = recut.map((body) => verifyHalf(body, { normal: planeFrame(local).n, offset: local.offset }));
      assert.ok(outputs[0].minDistance > -1e-5 && outputs[1].maxDistance < 1e-5);
      assert.ok(Math.abs(outputs[0].volume + outputs[1].volume - target.volume()) < 0.02);
    } finally { recut.forEach((body) => body.delete()); }
  } finally {
    halves.forEach((body) => body.delete());
    moved.delete();
    solid.body.delete();
  }
});

test('render normals preserve sharp cube edges, tilted caps, and the original STL triangle coordinates', () => {
  const mesh = parse(makeFixture());
  const sourceBytes = Buffer.from(writeBinaryStl(mesh));
  const detail = createDetail(mesh);
  assert.equal(detail.indices.length, mesh.indices.length);
  assert.equal(detail.positions.length / 3, 24);
  const sparse = new Float32Array(mesh.positions.length + 120);
  sparse.set(mesh.positions);
  assert.equal(createDetail({ positions: sparse, indices: mesh.indices }).positions.length / 3, 64);
  for (let i = 0; i < mesh.indices.length; i++) {
    const vertex = detail.indices[i];
    assert.deepEqual(detail.positions.slice(vertex * 3, vertex * 3 + 3),
      mesh.positions.slice(mesh.indices[i] * 3, mesh.indices[i] * 3 + 3));
    assert.equal(detail.normals.slice(vertex * 3, vertex * 3 + 3).filter((v) => v !== 0).length, 1);
  }
  assert.deepEqual(Buffer.from(writeBinaryStl(mesh)), sourceBytes);
  const solid = createSolid(kernel, mesh);
  const plane = { axis: 'Z', offset: 3, rotation: [23, 18, -5] };
  const { n } = planeFrame(plane);
  const halves = splitSolid(solid, plane);
  try {
    for (const [side, body] of halves.entries()) {
      const mesh = body.getMesh();
      const drawn = createDetail({ positions: mesh.vertProperties, indices: mesh.triVerts }, mesh.numProp, [{ normal: n, offset: plane.offset }]);
      assert.equal(drawn.indices.length / 3, body.numTri());
      let caps = 0;
      for (let i = 0; i < drawn.indices.length; i += 3) {
        const corners = Array.from(drawn.indices.slice(i, i + 3));
        const project = (values, id) => n.reduce((sum, v, j) => sum + v * values[id * 3 + j], 0);
        if (!corners.every((id) => Math.abs(project(drawn.positions, id) - plane.offset) < 1e-5)) continue;
        caps++;
        for (const id of corners) assert.ok(project(drawn.normals, id) * (side === 0 ? -1 : 1) > 0.99999);
      }
      assert.ok(caps > 0);
    }
  } finally { halves.forEach((body) => body.delete()); solid.body.delete(); }
});

test('a rotated local rectangle detaches only the targeted prong in translated world coordinates', () => {
  const base = kernel.Manifold.cube([20, 8, 4]), prong = kernel.Manifold.cube([4, 6, 12]);
  const left = prong.translate([2, 1, 2]), right = prong.translate([14, 1, 2]);
  const body = kernel.Manifold.union([base, left, right]);
  const rotation = [18, -32, 47];
  const matrix = rotationMatrix(body.boundingBox(), rotation, [16, -3, 9]);
  const moved = body.transform(matrix);
  const plane = placePlane({ axis: 'Z', offset: 6, region: { u: 4, v: 4, width: 6, height: 8, side: 'positive' } },
    transformPoint(matrix, [4, 4, 6]), rotation);
  try {
    const source = { body: moved, bounds: moved.boundingBox(), volume: moved.volume() };
    const halves = splitLocal(kernel, source, plane).halves;
    try {
      const pieces = halves.map((half) => verifyHalf(half, { normal: planeFrame(plane).n, offset: plane.offset }));
      assert.ok(Math.abs(pieces[0].volume - 192) < 1e-3);
      assert.ok(Math.abs(pieces[0].volume + pieces[1].volume - source.volume) < 1e-3);
    } finally { halves.forEach((half) => half.delete()); }
    assert.throws(() => splitLocal(kernel, source, { ...plane, region: { ...plane.region, width: 2 } }), /part of a cut seam/);
  } finally { [moved, body, right, left, prong, base].forEach((part) => part.delete()); }
});

test('a grazing cap stays flat after another pose and cut while neighboring curved normals remain independent', () => {
  const sphere = kernel.Manifold.sphere(20, 24);
  const source = { body: sphere, bounds: sphere.boundingBox(), volume: sphere.volume() };
  const first = splitSolid(source, { axis: 'Z', offset: 19.7 });
  const matrix = rotationMatrix(first[1].boundingBox(), [17, 32, 5], [5, 2, -1]);
  const posed = first[1].transform(matrix);
  const oldCap = transformCap({ normal: [0, 0, 1], offset: 19.7 }, matrix);
  const second = splitSolid({ body: posed, bounds: posed.boundingBox(), volume: posed.volume() }, { axis: 'X', offset: 0 });
  try {
    const mesh = second[0].getMesh(), used = new Set();
    const caps = [oldCap, { normal: [1, 0, 0], offset: 0 }];
    const detail = createDetail({ positions: mesh.vertProperties, indices: mesh.triVerts }, mesh.numProp, caps, used);
    assert.equal(used.size, 2);
    for (const [capIndex, cap] of caps.entries()) {
      let facets = 0;
      for (let i = 0; i < detail.indices.length; i += 3) {
        const corners = Array.from(detail.indices.subarray(i, i + 3));
        const project = (a, id) => cap.normal.reduce((sum, value, j) => sum + value * a[3 * id + j], 0);
        if (!corners.every((id) => Math.abs(project(detail.positions, id) - cap.offset) < 1e-5)) continue;
        facets++;
        for (const id of corners) assert.ok(project(detail.normals, id) * (capIndex === 0 ? 1 : -1) > 0.999999);
      }
      assert.ok(facets > 0);
    }
  } finally { [...second, posed, ...first, sphere].forEach((body) => body.delete()); }
});

test('repair stitches a collinear three-edge seam and produces two closed cuts', () => {
  const source = parse(makeStitchFixture());
  assert.deepEqual(meshHealth(source).health, { zeroArea: 1, boundary: 3, nonManifold: 0 });
  const { mesh, report } = repairMesh(kernel, source);
  assert.deepEqual(report, { removedZeroArea: 1, removedDuplicates: 0, filledHoles: 0, stitchedSeams: 1, flippedFaces: 0 });
  assert.deepEqual(mesh.positions, source.positions);
  const repaired = Buffer.from(writeBinaryStl(mesh));
  const measured = inspectStl(repaired, { topology: true });
  assert.ok(Math.abs(measured.volume - 64_000) < 1e-8);
  assert.equal(measured.degenerateFacets, 0);
  const input = createSolid(kernel, parse(repaired));
  const halves = splitSolid(input, { axis: 'X', offset: 5 });
  try {
    const total = halves.map((half) => verifyHalf(half, { axis: 0, offset: 5 }).volume).reduce((a, b) => a + b);
    assert.ok(Math.abs(total - measured.volume) < 1e-8);
  } finally {
    halves.forEach((half) => half.delete());
    input.body.delete();
  }
});

test('face placement keeps exact contact near a 90-degree pitch and rejects a recessed anchor', () => {
  const mesh = parse(makeFixture());
  const pose = { id: 'cube', translation: [2, 3, 4], rotation: [0, 0.001, 0.01] };
  const anchor = { id: 'cube', normal: [1, 0, 0], point: [20, 4, 3] };
  const placed = platePose(mesh, pose, anchor);
  const translation = [pose.translation[0], pose.translation[1], pose.translation[2] - placed.minZ];
  const matrix = rotationMatrix(mesh.bounds, placed.pose.rotation, translation);
  for (const point of [[20, -20, -20], [20, 20, -20], [20, 20, 20]]) {
    assert.ok(Math.abs(transformPoint(matrix, point)[2]) < 1e-8);
  }
  assert.throws(() => platePose(mesh, pose, { ...anchor, point: [19, 4, 3] }), /below the plate/);
});

test('placement groups a flat side and uses envelope planes for a faceted curved surface', () => {
  const cube = parse(makeFixture({ divisions: 20 }));
  const planes = placementPlanes(cube, cube.bounds);
  assert.equal(planes.length, 6);
  const side = planes.find(({ normal }) => normal[1] < -0.99);
  assert.ok(side.flat);
  assert.equal(side.vertices.length, 4);
  assert.ok(side.vertices.every((point) => Math.abs(point[1] + 20) < 1e-7));
  assert.ok(Math.min(...side.vertices.map((point) => point[0])) < -20);

  const sculpt = parse(makeFixture({ divisions: 50, curved: true, size: 44 }));
  const snapshot = sculpt.positions.slice();
  const envelope = placementPlanes(sculpt, sculpt.bounds);
  const plane = envelope.find(({ flat, normal }) => !flat && normal[0] > 0.25 && normal[2] > 0.25);
  assert.ok(plane);
  const pose = { id: 'sculpt', rotation: [31, -18, 10], translation: [20, 30, 5] };
  const contact = supportPoint(sculpt.positions, plane.normal);
  const placed = platePose(sculpt, pose, { id: pose.id, normal: plane.normal, point: contact });
  const matrix = rotationMatrix(sculpt.bounds, placed.pose.rotation, [20, 30, 5 - placed.minZ]);
  assert.ok(Math.abs(transformPoint(matrix, contact)[2]) < 1e-8);
  assert.deepEqual(sculpt.positions, snapshot);
});

test('local repair corrects inconsistent winding on a closed shell', () => {
  const mesh = parse(makeFixture());
  [mesh.indices[0], mesh.indices[1]] = [mesh.indices[1], mesh.indices[0]];
  assert.equal(meshHealth(mesh).health.nonManifold, 3);
  const result = repairMesh(kernel, mesh);
  assert.equal(result.report.flippedFaces, 1);
  assert.equal(meshHealth(result.mesh).health.nonManifold, 0);
  createSolid(kernel, result.mesh).body.delete();
});

test('sealing a larger opening restores the missing surface without replacing the surrounding facets', () => {
  const open = parse(makeFixture({ omitLast: true }));
  assert.equal(repairMesh(kernel, open).report.filledHoles, 0);
  const { mesh, report } = repairMesh(kernel, open, true);
  assert.equal(report.filledHoles, 1);
  assert.deepEqual(mesh.positions, open.positions);
  const originalFaces = new Set();
  for (let i = 0; i < open.indices.length; i += 3) {
    const triangle = [...open.indices.subarray(i, i + 3)];
    const first = triangle.indexOf(Math.min(...triangle));
    originalFaces.add([triangle[first], triangle[(first + 1) % 3], triangle[(first + 2) % 3]].join(','));
  }
  for (let i = 0; i < open.indices.length; i += 3) {
    assert.ok(originalFaces.delete([...mesh.indices.subarray(i, i + 3)].join(',')));
  }
  assert.equal(originalFaces.size, 0);
  const solid = createSolid(kernel, parse(Buffer.from(writeBinaryStl(mesh))));
  assert.equal(solid.volume, 64_000);
  const halves = splitSolid(solid, { axis: 'Z', offset: 0 });
  try {
    halves.forEach((half) => verifyHalf(half, { axis: 2, offset: 0 }));
  } finally {
    halves.forEach((half) => half.delete());
    solid.body.delete();
  }
});

test('global surface cut caps a complete seam while retaining an opening away from the plane', () => {
  const open = parse(makeFixture({ omitLast: true }));
  const { halves } = splitOpenSurface(kernel, open, { axis: 'Z', offset: 1.25 });
  const [positive, negative] = halves.map((mesh) => Buffer.from(writeBinaryStl(mesh)));
  const plane = { axis: 2, offset: 1.25 };
  const pos = inspectStl(positive, { ...plane, topology: false });
  const neg = inspectStl(negative, plane);
  assert.ok(pos.capFacets > 0 && neg.capFacets === pos.capFacets);
  assert.equal(pos.degenerateFacets + neg.degenerateFacets, 0);
  assert.equal(pos.minDistance, 0);
  assert.equal(neg.maxDistance, 0);
  assert.equal(meshHealth(parse(positive)).health.boundary, 3);
  assert.equal(meshHealth(parse(positive)).health.nonManifold, 0);
  assert.throws(() => splitOpenSurface(kernel, open, { axis: 'X', offset: 2 }), /seam/);
  assert.throws(() => splitOpenSurface(kernel, open, { axis: 'Z', offset: 20 }), /face.*plane|plane.*face/);
});

test('local surface cut detaches an intact prong and preserves four open edges across the excluded seam', () => {
  const source = parse(makeOpenProngsFixture());
  assert.deepEqual(meshHealth(source).health, { zeroArea: 0, boundary: 4, nonManifold: 0 });
  assert.equal(repairMesh(kernel, source, true).report.filledHoles, 0);
  const plane = { axis: 'Z', offset: 6, region: { u: 4, v: 4, width: 6, height: 8, side: 'positive' } };
  assert.throws(() => splitOpenSurface(kernel, source, { ...plane, region: undefined }), /seam is open/);
  const { halves: [detached, retained] } = splitOpenSurface(kernel, source, plane);
  const detachedBytes = Buffer.from(writeBinaryStl(detached));
  const included = inspectStl(detachedBytes, { axis: 2, offset: 6 });
  assert.deepEqual(included.min, [2, 1, 6]);
  assert.deepEqual(included.max, [6, 7, 14]);
  assert.equal(included.volume, 192);
  const rest = parse(Buffer.from(writeBinaryStl(retained)));
  assert.deepEqual(meshHealth(rest).health, { zeroArea: 0, boundary: 4, nonManifold: 0 });
  function neighboringFacets(mesh) {
    const faces = [];
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const vertices = Array.from(mesh.indices.subarray(i, i + 3), (id) => mesh.positions.subarray(id * 3, id * 3 + 3));
      if (vertices.every(([x, , z]) => x >= 14 && z >= 4)) faces.push(vertices.flatMap((p) => [...p]).join(','));
    }
    return faces.sort();
  }
  assert.deepEqual(neighboringFacets(rest), neighboringFacets(source));
  const wider = splitOpenSurface(kernel, source, { ...plane, region: { ...plane.region, u: 8.5, width: 15, side: 'auto' } });
  assert.equal(wider.detached, 'positive');
  assert.equal(wider.partial, true);
  assert.deepEqual(neighboringFacets(parse(Buffer.from(writeBinaryStl(wider.halves[1])))), neighboringFacets(source));
  assert.throws(() => splitOpenSurface(kernel, source, { ...plane, region: { ...plane.region, width: 2 } }), /part of a cut seam/);
  assert.throws(() => splitOpenSurface(kernel, source, { ...plane, region: { ...plane.region, u: 16 } }), /seam is open/);
  const negativeSide = splitOpenSurface(kernel, source, { ...plane, region: { ...plane.region, side: 'negative' } });
  assert.equal(negativeSide.detached, 'negative');
  assert.deepEqual(neighboringFacets(negativeSide.halves[1]), neighboringFacets(source));
  assert.equal(meshHealth(negativeSide.halves[0]).health.boundary, 0);
});

test('seal patches a small folded four-edge opening without moving the original vertices', () => {
  const open = parse(makeOpenProngsFixture(), 0.16);
  assert.equal(meshHealth(open).health.boundary, 4);
  const { mesh, report } = repairMesh(kernel, open, true);
  assert.equal(report.filledHoles, 1);
  assert.deepEqual(mesh.positions, open.positions);
  assert.deepEqual(meshHealth(mesh).health, { zeroArea: 0, boundary: 0, nonManifold: 0 });
  createSolid(kernel, mesh).body.delete();
  const tiny = repairMesh(kernel, parse(makeOpenProngsFixture(), 0.1));
  assert.equal(tiny.report.filledHoles, 1);
  createSolid(kernel, tiny.mesh).body.delete();
});

test('repair stitches an in-order four-edge T-junction without filling a collapsed polygon', () => {
  const cube = parse(makeFixture());
  const [a, b, c] = cube.indices;
  const positions = [...cube.positions];
  const midpoint = positions.length / 3;
  for (const fraction of [1 / 3, 2 / 3]) {
    for (let axis = 0; axis < 3; axis++) {
      const from = positions[a * 3 + axis], to = positions[b * 3 + axis];
      positions.push(from + fraction * (to - from));
    }
  }
  const open = { ...cube, positions: new Float32Array(positions),
    indices: new Uint32Array([...cube.indices.subarray(3), a, midpoint, c, midpoint, midpoint + 1, c, midpoint + 1, b, c]) };
  assert.equal(meshHealth(open).health.boundary, 4);
  const { mesh, report } = repairMesh(kernel, open);
  assert.equal(report.stitchedSeams, 1);
  assert.equal(meshHealth(mesh).health.boundary, 0);
  createSolid(kernel, mesh).body.delete();
});

test('surface cut can retry an STL-precision collision and reports the tiny actual offset', () => {
  const source = parse(makeFixture({ omitLast: true }));
  const plane = { axis: 'Z', offset: -20 + 2e-7 };
  const local = { ...plane, region: { u: 0, v: 0, width: 41, height: 41, side: 'negative' } };
  for (const draft of [plane, local]) {
    assert.throws(() => splitOpenSurface(kernel, source, draft), /precision/);
    const { plane: actual, halves: [positive, negative] } = splitOpenWithPrecisionRetry(kernel, source, draft);
    assert.ok(actual.offset > draft.offset && actual.offset - draft.offset <= 0.005);
    assert.deepEqual(actual.region, draft.region);
    assert.equal(meshHealth(parse(Buffer.from(writeBinaryStl(negative)))).health.boundary, 0);
    assert.equal(meshHealth(parse(Buffer.from(writeBinaryStl(positive)))).health.boundary, 3);
  }
  assert.throws(() => splitOpenWithPrecisionRetry(kernel, source, { axis: 'X', offset: 2 }), /seam is open/);
});

test('drawn cut guide fits the closest intact contour and declines a nearer broken one', () => {
  const mesh = parse(makeOpenProngsFixture());
  const plane = { axis: 'Z', offset: 6 };
  const region = suggestCutRegion(mesh, plane, [[3, 1, 6], [5, 1, 6]]);
  assert.equal(region.u, 4);
  assert.equal(region.v, 4);
  assert.ok(region.width > 4 && region.width < 5 && region.height > 6 && region.height < 7);
  assert.equal(suggestCutRegion(mesh, plane, [[3, 1, 6], [5, 1, 6]], 'negative').side, 'negative');
  assert.throws(() => suggestCutRegion(mesh, plane, [[14, 3, 6], [14, 5, 6]]), /open seam/);
  assert.throws(() => suggestCutRegion(mesh, plane, [[40, 40, 6], [42, 40, 6]]), /near the stroke/);
});

test('indexed Contour previews match full scans after posing an inch-scaled mesh', () => {
  const mesh = parse(makeFixture({ divisions: 20, curved: true, units: 25.4 }), 25.4);
  const center = [14, -7, 11];
  const rotation = [17, 28, 9];
  transformPositions(mesh.positions, rotationMatrix(mesh.bounds, rotation, center));
  const plane = placePlane({ axis: 'Z', offset: 0 }, center, rotation);
  const region = suggestCutRegion(mesh, plane, [center], 'auto', 'pick');
  const findTriangles = createSectionIndex(mesh);
  for (const shift of [0, 1.125, -3.75]) {
    const draft = { ...plane, region, offset: plane.offset + shift };
    const triangles = findTriangles(draft);
    assert.ok(triangles.length > 0 && triangles.length < mesh.indices.length / 3);
    assert.deepEqual(trackedSections(mesh, draft, triangles), trackedSections(mesh, draft));
  }
  const miss = { ...plane, region, offset: plane.offset + 100 };
  assert.throws(() => trackedSections(mesh, miss, findTriangles(miss)), /picked seam ends here/);
});

test('Global draw keeps a full plane and checks the entire cross-section for open meshes', () => {
  const plane = { axis: 'Z', offset: 6 };
  const closed = parse(makeFixture());
  assert.deepEqual(suggestGlobalCut(closed, plane, false), { ...plane, region: undefined });
  assert.throws(() => suggestGlobalCut(closed, { ...plane, offset: 20 }, false), /draw across its interior/i);
  assert.throws(() => suggestGlobalCut(parse(makeOpenProngsFixture()), plane, true), /Global plane meets an open seam/);
  assert.deepEqual(suggestGlobalCut(parse(makeFixture({ omitLast: true })), { axis: 'Z', offset: 0 }, true),
    { axis: 'Z', offset: 0, region: undefined });
});

test('overhang measurement excludes the plate and uses inclination from horizontal', () => {
  const cube = parse(makeFixture({ center: [0, 0, 20] }));
  assert.deepEqual(measureOverhangs(cube, 45), { faces: 0, area: 0, surfaceArea: 9600 });
  const floating = parse(makeFixture({ center: [0, 0, 21] }));
  assert.deepEqual(measureOverhangs(floating, 45), { faces: 2, area: 1600, surfaceArea: 9600 });
  const sloped = { positions: new Float32Array([0, 0, 4, 0, 1, 4, 1, 0, 5]), indices: new Uint32Array([0, 1, 2]) };
  assert.equal(measureOverhangs(sloped, 44).faces, 0);
  assert.equal(measureOverhangs(sloped, 46).faces, 1);
  for (let i = 2; i < sloped.positions.length; i += 3) sloped.positions[i] -= 4.5;
  const partial = measureOverhangs(sloped, 46);
  assert.ok(Math.abs(partial.area / partial.surfaceArea - 0.499 ** 2) < 1e-10);
});

test('local surface cut preserves detach side after a world pose and rejects enclosed shell ambiguity', () => {
  const source = parse(makeOpenProngsFixture());
  const matrix = rotationMatrix(source.bounds, [180, 0, 0], [11, 16, 7]);
  for (let i = 0; i < source.positions.length; i += 3) {
    source.positions.set(transformPoint(matrix, [...source.positions.subarray(i, i + 3)]), i);
  }
  const plane = { axis: 'Z', offset: 15, region: { u: 15, v: 20, width: 6, height: 8, side: 'negative' } };
  const { halves: [remaining, detached] } = splitOpenSurface(kernel, source, plane);
  assert.equal(meshHealth(parse(Buffer.from(writeBinaryStl(remaining)))).health.boundary, 4);
  const piece = inspectStl(Buffer.from(writeBinaryStl(detached)), { axis: 2, offset: 15 });
  assert.deepEqual(piece.min, [13, 17, 7]);
  assert.deepEqual(piece.max, [17, 23, 15]);
  assert.ok(Math.abs(piece.volume - 192) < 1e-8);

  const prongs = makeOpenProngsFixture();
  const cavity = makeFixture({ size: 1, center: [4, 4, 10], reverse: true });
  const combined = Buffer.concat([prongs, cavity.subarray(84)]);
  combined.writeUInt32LE(prongs.readUInt32LE(80) + cavity.readUInt32LE(80), 80);
  assert.throws(() => splitOpenSurface(kernel, parse(combined), {
    axis: 'Z', offset: 6, region: { u: 4, v: 4, width: 6, height: 8, side: 'positive' },
  }), /shell may be enclosed/);
});

test('an angled surface cut preserves the inner hole of a hollow cap', () => {
  const outer = makeFixture({ omitLast: true });
  const inner = makeFixture({ size: 10, reverse: true });
  const hollow = Buffer.concat([outer, inner.subarray(84)]);
  hollow.writeUInt32LE(23, 80);
  const open = parse(hollow);
  // Roll the Y preset toward Z so the plane misses the missing top triangle.
  const plane = { axis: 'Y', offset: 1, rotation: [75, 0, 0] };
  const { n } = planeFrame(plane);
  const { halves: [positive, negative] } = splitOpenSurface(kernel, open, plane);
  const pos = inspectStl(Buffer.from(writeBinaryStl(positive)), { normal: n, offset: 1, topology: false });
  const neg = inspectStl(Buffer.from(writeBinaryStl(negative)), { normal: n, offset: 1 });
  assert.ok(neg.capFacets > 0 && neg.capFacets === pos.capFacets);
  assert.ok(Math.abs(neg.maxDistance) < 1e-5);
  let capArea = 0;
  for (let i = 0; i < negative.indices.length; i += 3) {
    const [a, b, c] = [...negative.indices.subarray(i, i + 3)].map((index) =>
      [...negative.positions.subarray(index * 3, index * 3 + 3)]);
    if ([a, b, c].some((p) => Math.abs(p.reduce((sum, value, j) => sum + value * n[j], -1)) >= 1e-5)) continue;
    // The signed Z component of the oriented area is the area projected onto XY.
    capArea += ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
  }
  assert.ok(Math.abs(capArea - (40 ** 2 - 10 ** 2)) < 1e-5);
});

test('seam repair uses an interior split when its usual diagonal is already occupied', () => {
  const source = parse(makeStitchFixture());
  const { edges } = meshHealth(source, true);
  const length = ([a, b]) => Math.hypot(...[0, 1, 2].map((i) => source.positions[a * 3 + i] - source.positions[b * 3 + i]));
  const [a, b] = [...edges].sort((x, y) => length(y) - length(x))[0];
  const middle = [...new Set(edges.flat())].find((vertex) => vertex !== a && vertex !== b);
  const other = Array.from({ length: source.indices.length / 3 }, (_, i) => [...source.indices.slice(i * 3, i * 3 + 3)])
    .find((face) => face.includes(a) && face.includes(b) && !face.includes(middle)).find((vertex) => vertex !== a && vertex !== b);
  const c = source.positions.length / 3, d = c + 1;
  const mesh = {
    ...source,
    positions: new Float32Array([...source.positions, 27, 28, 33, 31, 17, 28]),
    indices: new Uint32Array([...source.indices, middle, other, c, middle, d, other, other, d, c, c, d, middle]),
  };
  assert.equal(meshHealth(mesh).health.nonManifold, 0);
  const repaired = repairMesh(kernel, mesh);
  assert.equal(repaired.report.stitchedSeams, 1);
  assert.deepEqual(repaired.mesh.positions.subarray(0, mesh.positions.length), mesh.positions);
  assert.equal(meshHealth(repaired.mesh).health.boundary, 0);
  assert.equal(meshHealth(repaired.mesh).health.nonManifold, 0);
});
