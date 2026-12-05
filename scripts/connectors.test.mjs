import assert from 'node:assert/strict';
import test from 'node:test';
import { cutFace, sourceFaceIds } from '../src/mesh/cutFaces.ts';
import { connectCutPair } from '../src/mesh/connectors.ts';
import { defaultConnector } from '../src/mesh/connectorSettings.ts';
import { createSolid, loadKernel, splitSolid } from '../src/mesh/kernel.ts';
import { splitLocal } from '../src/mesh/localCut.ts';
import { dot, planeFrame } from '../src/mesh/plane.ts';
import { readBinaryStl, writeBinaryStl } from '../src/mesh/stl.ts';
import { rotationMatrix } from '../src/mesh/transform.ts';

const kernel = await loadKernel();
function stlMesh(body) {
  const { numProp, vertProperties, triVerts } = body.getMesh();
  return readBinaryStl(writeBinaryStl({ positions: vertProperties, indices: triVerts }, numProp), 1);
}

function connectedPair(body, plane, settings) {
  const source = { body, bounds: body.boundingBox(), volume: body.volume() };
  const originals = sourceFaceIds(source);
  const local = plane.region && splitLocal(kernel, source, plane, originals);
  const halves = local?.halves ?? splitSolid(source, plane);
  try {
    const face = cutFace(halves[local?.detached === 'negative' ? 1 : 0], plane, originals);
    assert.ok(face, 'The kernel generated a mating face');
    return connectCutPair(kernel, halves, plane, face.footprint, settings);
  } finally {
    halves.forEach((half) => half.delete());
  }
}

test('round connector exports closed meshes sharing the original mating coordinates', () => {
  const box = kernel.Manifold.cube([20, 20, 20], true);
  const plane = { axis: 'Z', offset: 0 };
  let outputs;
  try {
    outputs = connectedPair(box, plane, { ...defaultConnector, pegSide: 'negative' });
    const [socket, peg] = outputs;
    assert.equal(peg.boundingBox().max[2], defaultConnector.depth);
    assert.equal(socket.boundingBox().min[2], 0);
    assert.ok(peg.volume() > 4000 && socket.volume() < 4000);
    const assembled = kernel.Manifold.intersection([socket, peg]);
    try { assert.ok(assembled.isEmpty()); } finally { assembled.delete(); }
    for (const body of outputs) createSolid(kernel, stlMesh(body)).body.delete();
    const [low, high] = peg.boundingBox().min;
    assert.equal(low, -10);
    assert.equal(high, -10);
  } finally {
    outputs?.forEach((body) => body.delete());
    box.delete();
  }
});

test('rotated cut and positive-side peg keep the expected insertion depth', () => {
  const box = kernel.Manifold.cube([24, 24, 20], true);
  const rotation = [18, -16, 27], translation = [12, -17, 11];
  const posed = box.transform(rotationMatrix(box.boundingBox(), rotation, translation));
  const plane = { axis: 'Z', rotation, offset: 0 };
  const { n } = planeFrame(plane);
  plane.offset = dot(n, translation);
  let outputs;
  try {
    outputs = connectedPair(posed, plane, { ...defaultConnector, pegSide: 'positive', u: 2, v: -3 });
    const [peg, socket] = outputs;
    assert.ok(peg.volume() > posed.volume() / 2 && socket.volume() < posed.volume() / 2);
    const mesh = stlMesh(peg);
    let minimum = Infinity;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      minimum = Math.min(minimum, dot(Array.from(mesh.positions.slice(i, i + 3)), n) - plane.offset);
    }
    assert.ok(Math.abs(minimum + defaultConnector.depth) < 1e-5);
    for (const body of outputs) createSolid(kernel, stlMesh(body)).body.delete();
  } finally {
    outputs?.forEach((body) => body.delete());
    posed.delete();
    box.delete();
  }
});

test('rejects a cut-edge placement, insufficient depth, and invalid clearance', () => {
  const box = kernel.Manifold.cube([20, 20, 4], true);
  const plane = { axis: 'Z', offset: 0 };
  try {
    assert.throws(() => connectedPair(box, plane, { ...defaultConnector, u: 8 }), /more room on the cut face/);
    assert.throws(() => connectedPair(box, plane, defaultConnector), /break through/);
    assert.throws(() => connectedPair(box, plane, { ...defaultConnector, clearance: NaN }), /Clearance per side/);
  } finally {
    box.delete();
  }
});

test('uses the actual seam material and accepts offsets away from a central hole', () => {
  const box = kernel.Manifold.cube([20, 20, 16], true);
  const hole = kernel.Manifold.cylinder(24, 4, 4, 32, true);
  const shell = box.subtract(hole);
  const plane = { axis: 'Z', offset: 0 };
  try {
    const settings = { ...defaultConnector, diameter: 2 };
    assert.throws(() => connectedPair(shell, plane, settings), /break through/);
    const outputs = connectedPair(shell, plane, { ...settings, u: 7 });
    try {
      for (const body of outputs) createSolid(kernel, stlMesh(body)).body.delete();
    } finally { outputs.forEach((body) => body.delete()); }
  } finally {
    shell.delete();
    hole.delete();
    box.delete();
  }
});

test('a Local connector stays on the detached Y seam when the other component crosses the plane', () => {
  const box = kernel.Manifold.cube([16, 16, 16], true);
  const left = box.translate([-18, 0, 0]);
  const right = box.translate([18, 0, 0]);
  const source = left.add(right);
  const plane = { axis: 'Y', offset: 0, region: { u: -18, v: 0, width: 20, height: 20, side: 'positive' } };
  let outputs;
  try {
    outputs = connectedPair(source, plane, { ...defaultConnector, pegSide: 'positive' });
    assert.equal(outputs[0].boundingBox().min[1], -defaultConnector.depth);
    assert.equal(outputs[0].boundingBox().max[0], -10);
    assert.equal(outputs[1].boundingBox().max[0], 26);
    for (const body of outputs) createSolid(kernel, stlMesh(body)).body.delete();
  } finally {
    outputs?.forEach((body) => body.delete());
    [source, left, right, box].forEach((body) => body.delete());
  }
});

for (const shape of ['square', 'tapered']) {
  test(shape + ' connector gives both sides closed and clearance-matched geometry', () => {
    const box = kernel.Manifold.cube([20, 20, 20], true);
    const plane = { axis: 'Z', offset: 0 };
    let outputs;
    try {
      outputs = connectedPair(box, plane, { ...defaultConnector, shape });
      const [peg, socket] = outputs;
      assert.equal(peg.boundingBox().min[2], -3);
      assert.ok(peg.volume() > 4000 && socket.volume() < 4000);
      const intersection = peg.intersect(socket);
      try { assert.equal(intersection.volume(), 0); } finally { intersection.delete(); }
      for (const body of outputs) createSolid(kernel, stlMesh(body)).body.delete();
    } finally {
      outputs?.forEach((body) => body.delete());
      box.delete();
    }
  });
}
