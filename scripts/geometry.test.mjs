import assert from 'node:assert/strict';
import test from 'node:test';
import { createSolid, loadKernel, splitSolid } from '../src/mesh/kernel.ts';
import { createPreview } from '../src/mesh/preview.ts';
import { readBinaryStl, writeBinaryStl } from '../src/mesh/stl.ts';
import { makeFixture } from './fixture.mjs';
import { inspectStl } from './stl-evidence.mjs';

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
