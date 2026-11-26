import assert from 'node:assert/strict';
import test from 'node:test';
import { createSolid, loadKernel, splitSolid } from '../src/mesh/kernel.ts';
import { createDetail, createPreview } from '../src/mesh/preview.ts';
import { LARGE_STL_BYTES, MAX_INPUT_TRIANGLES, MAX_STL_BYTES, readBinaryStl, writeBinaryStl } from '../src/mesh/stl.ts';
import { makeFixture } from './fixture.mjs';
import { inspectStl } from './stl-evidence.mjs';

import { splitLocal } from '../src/mesh/localCut.ts';
import { meshHealth, repairMesh } from '../src/mesh/repair.ts';
import { rotationMatrix, transformPoint } from '../src/mesh/transform.ts';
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

test('binary STL hard limits allow 3M triangles and reject larger tables before decoding', () => {
  assert.equal(MAX_INPUT_TRIANGLES, 3_000_000);
  assert.equal(MAX_STL_BYTES, 150_000_084);
  assert.equal(LARGE_STL_BYTES, 100_000_000);
  const oversized = new ArrayBuffer(MAX_STL_BYTES + 50);
  new DataView(oversized).setUint32(80, MAX_INPUT_TRIANGLES + 1, true);
  assert.throws(() => readBinaryStl(oversized, 1), /3,000,000 triangles/);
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
    halves = splitLocal(kernel, source, plane);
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

test('repair removes collapsed and duplicate faces, caps small holes, and flags large holes', () => {
  const mesh = parse(makeFixture({ size: 1, omitLast: true }));
  const indices = new Uint32Array(mesh.indices.length + 6);
  const [a, b, c] = mesh.indices;
  indices.set(mesh.indices);
  indices.set([a, a, c, b, c, a], mesh.indices.length);
  const damaged = { ...mesh, indices, degenerate: true, zeroArea: 1 };
  const { mesh: repaired, report } = repairMesh(kernel, damaged);
  assert.deepEqual(report, { removedZeroArea: 1, removedDuplicates: 1, filledHoles: 1 });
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
  let history = commitScene(initialHistory, { parts: [first], selection: ['a'] });
  history = commitScene(history, { parts: [{ ...first, rotation: [0, 0, 90] }], selection: ['a'] });
  assert.equal(history.past.length, 2);
  assert.throws(() => commitScene(history, { parts: [first, second], selection: [] }), /memory budget/);
  history = commitScene(history, { parts: [second], selection: ['b'] });
  assert.equal(history.past.length, 0);
  assert.equal(history.evicted, true);
});
