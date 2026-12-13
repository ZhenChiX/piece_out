import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Vector3 } from 'three';
import { prepareCutStl } from '../src/mesh/cutPrecision.ts';
import { loadKernel, createSolid } from '../src/mesh/kernel.ts';
import { readBinaryStl, writeBinaryStl } from '../src/mesh/stl.ts';
import { sampleStl } from '../src/mesh/sample.ts';
import { DEFAULT_SUPPORT_SETTINGS, SUPPORT_NOZZLES, SUPPORT_PRESETS, SUPPORT_PROFILES, organicProfileSettings, supportProfileSettings, validateOrganicSettings, validateSupportSettings } from '../src/mesh/supportSettings.ts';
import { indexSupportSurface, supportCollision, surfacesTooClose } from '../src/mesh/supportCollision.ts';
import { PROFILE_SIDES, sectionAtZ, stemProfile } from '../src/mesh/supportGeometry.ts';
import { supportPoseCandidates } from '../src/mesh/supportPlacement.ts';
import { MAX_SUPPORT_CONTACTS, supportContacts } from '../src/mesh/supportContacts.ts';
import { planOrganicSupports } from '../src/mesh/organicSupports.ts';
import { planSupports, buildSupportSolid, compareSupportPlans, verifySupportGrounding } from '../src/mesh/supports.ts';
import { rotationMatrix, transformPoint, transformPositions } from '../src/mesh/transform.ts';

const kernel = await loadKernel();

// A sparse mesh with a large flat underside exercises contact spacing independently of tessellation.
function box(size, origin) {
  const cube = kernel.Manifold.cube(size);
  const shifted = cube.translate(origin);
  try {
    const mesh = shifted.getMesh();
    return readBinaryStl(writeBinaryStl({ positions: mesh.vertProperties, indices: mesh.triVerts }, mesh.numProp), 1);
  } finally {
    shifted.delete();
    cube.delete();
  }
}

test('hybrid support shares roots, uses the requested gap, and exports a closed separate mesh', () => {
  const mesh = box([12, 12, 4], [-6, -6, 14]);
  const plan = planSupports(mesh, [], DEFAULT_SUPPORT_SETTINGS);
  assert.ok(plan.stats.supported >= 9);
  assert.ok(plan.stats.roots > 0 && plan.stats.roots < plan.stats.supported);
  assert.equal(plan.stats.blocked, 0);
  const profiles = plan.spans.filter((span) => 'rings' in span);
  const stems = profiles.filter(({ rings }) => rings[0].center.z === 0);
  assert.equal(stems.length, plan.stats.roots);
  assert.ok(stems.some(({ rings }) => rings[0].radius > 1.55 * DEFAULT_SUPPORT_SETTINGS.trunkDiameter / 2),
    'A stem thickens beyond its original flare as more contacts join it');
  for (const { rings } of stems) {
    assert.ok(rings.length >= 5, 'A plate root blends through intermediate sections');
    assert.ok(rings[0].radius > DEFAULT_SUPPORT_SETTINGS.trunkDiameter / 2, 'The footprint flares beyond the stem');
    assert.ok(rings.at(-1).radius < rings[0].radius);
  }
  const limbs = profiles.filter(({ rings }) => rings[0].center.z > 0);
  let curved = false;
  const leanLimit = Math.tan(DEFAULT_SUPPORT_SETTINGS.branchAngle * Math.PI / 180);
  for (const { rings } of limbs) {
    let length = 0;
    const slopes = rings.slice(1).map(({ center }, index) => {
      const delta = center.clone().sub(rings[index].center);
      assert.ok(delta.z > 0);
      length += delta.length();
      return Math.hypot(delta.x, delta.y) / delta.z;
    });
    assert.ok(length <= DEFAULT_SUPPORT_SETTINGS.branchLength + 1e-6);
    assert.ok(Math.max(...slopes) <= leanLimit + 1e-6);
    if (Math.max(...slopes) - Math.min(...slopes) > 0.02) curved = true;
  }
  assert.ok(curved, 'A route with room for curvature rounds its transition from the stem');
  const body = buildSupportSolid(kernel, plan.spans);
  const target = createSolid(kernel, mesh).body;
  const overlap = kernel.Manifold.intersection([body, target]);
  try {
    assert.equal(body.status(), 'NoError');
    assert.ok(body.volume() > 0);
    assert.equal(body.boundingBox().min[2], 0);
    assert.ok(Math.abs(body.boundingBox().max[2] - (14 - DEFAULT_SUPPORT_SETTINGS.zGap)) < 0.0001);
    assert.ok(overlap.isEmpty());
    const geometry = body.getMesh();
    const stl = writeBinaryStl({ positions: geometry.vertProperties, indices: geometry.triVerts }, geometry.numProp);
    createSolid(kernel, readBinaryStl(stl, 1)).body.delete();
  } finally {
    overlap.delete();
    target.delete();
    body.delete();
  }
});

test('a wide overhang coarsens the requested grid and still samples both sides', () => {
  const wide = box([100, 40, 3], [-50, -20, 17]);
  const { contacts, spacing } = supportContacts(wide, 45, 1, 0.2);
  assert.ok(spacing > 1);
  assert.ok(contacts.length <= MAX_SUPPORT_CONTACTS);
  assert.ok(contacts.some(([x]) => x < -45) && contacts.some(([x]) => x > 45));
  assert.ok(contacts.every(([, , z]) => z === 17));
});

test('parallel tall routes consolidate below their needle tips when the shared foot clears the scene', () => {
  const left = box([2, 2, 3], [-7.5, -1, 42]);
  const right = box([2, 2, 3], [5.5, -1, 42]);
  const mesh = {
    positions: Float32Array.from([...left.positions, ...right.positions]),
    indices: Uint32Array.from([...left.indices, ...right.indices.map((index) => index + left.positions.length / 3)]),
  };
  const separate = [left, right].map((target) => planSupports(target, [], DEFAULT_SUPPORT_SETTINGS));
  const merged = planSupports(mesh, [], DEFAULT_SUPPORT_SETTINGS);
  assert.equal(separate.reduce((count, plan) => count + plan.stats.roots, 0), 2);
  assert.equal(merged.stats.roots, 1);
  assert.equal(merged.stats.supported, 4);
  assert.deepEqual(merged.spans.filter((span) => 'end' in span).map(({ end }) => end.toArray()).sort(),
    separate.flatMap(({ spans }) => spans.filter((span) => 'end' in span).map(({ end }) => end.toArray())).sort());
  const trunk = merged.spans.find((span) => 'rings' in span && span.rings[0].center.z === 0);
  assert.ok(trunk.rings[0].radius > separate[0].spans[0].rings[0].radius);

  const checked = merged.originalTrees;
  assert.equal(checked?.length, 2, 'Retain the two checked routes for replay');
  assert.deepEqual(new Set(checked.flatMap(({ contacts }) => contacts)), new Set(merged.trees[0].contacts));
  assert.deepEqual(new Set(checked.flatMap(({ spans }) => spans.filter((span) => 'end' in span))),
    new Set(merged.spans.filter((span) => 'end' in span)));

  const support = buildSupportSolid(kernel, merged.spans);
  const unmerged = buildSupportSolid(kernel, checked.flatMap(({ spans }) => spans));
  const target = createSolid(kernel, readBinaryStl(writeBinaryStl(mesh, 3), 1)).body;
  const overlap = kernel.Manifold.intersection([target, support]);
  try {
    assert.ok(overlap.isEmpty());
    assert.ok(support.volume() < unmerged.volume() * 0.9);
    assert.equal(support.boundingBox().min[2], 0);
    for (const body of [support, unmerged]) {
      const { vertProperties, triVerts, numProp } = body.getMesh();
      const restored = readBinaryStl(writeBinaryStl({ positions: vertProperties, indices: triVerts }, numProp), 1);
      createSolid(kernel, restored).body.delete();
    }
  } finally {
    overlap.delete();
    target.delete();
    support.delete();
    unmerged.delete();
  }

  const barrier = box([6, 6, 25], [-3, -3, 0]);
  const blockedMerge = planSupports(mesh, [barrier], DEFAULT_SUPPORT_SETTINGS);
  assert.equal(blockedMerge.stats.supported, 4);
  assert.equal(blockedMerge.stats.roots, 2, 'Keep both valid roots when the shared foot is blocked');
  assert.equal(blockedMerge.originalTrees, undefined);
});

test('a routed stem bends outside an intervening shelf and clears it at export precision', () => {
  const mesh = box([5, 5, 2], [-2.5, -2.5, 36]);
  const shelf = box([26, 24, 4], [-13, -12, 9]);
  const settings = { ...DEFAULT_SUPPORT_SETTINGS, branchLength: 8 };
  const plan = planSupports(mesh, [shelf], settings);
  assert.ok(plan.stats.supported > 0);
  const bent = plan.spans.find((span) => 'rings' in span && span.rings[0].center.z === 0 &&
    span.rings[0].center.distanceTo(span.rings.at(-1).center.clone().setZ(0)) > 8);
  assert.ok(bent, 'The stem reaches around the shelf');
  const maxLean = Math.tan(settings.branchAngle * Math.PI / 180);
  for (let i = 1; i < bent.rings.length; i++) {
    const delta = bent.rings[i].center.clone().sub(bent.rings[i - 1].center);
    assert.ok(delta.z > 0 && Math.hypot(delta.x, delta.y) <= maxLean * delta.z + 1e-6);
  }
  const tree = buildSupportSolid(kernel, plan.spans);
  const obstacle = createSolid(kernel, shelf).body;
  const intersection = kernel.Manifold.intersection([tree, obstacle]);
  try {
    assert.equal(tree.boundingBox().min[2], 0);
    assert.ok(intersection.isEmpty());
    const stl = tree.getMesh();
    createSolid(kernel, readBinaryStl(writeBinaryStl({ positions: stl.vertProperties, indices: stl.triVerts }, stl.numProp), 1)).body.delete();
  } finally {
    intersection.delete();
    obstacle.delete();
    tree.delete();
  }
});

test('a shallow overhang receives a flat-bottomed toe and keeps its vertical gap', () => {
  const mesh = box([4, 4, 2], [-2, -2, 0.9]);
  const plan = planSupports(mesh, [], DEFAULT_SUPPORT_SETTINGS);
  assert.ok(plan.stats.supported > 0);
  const body = buildSupportSolid(kernel, plan.spans);
  try {
    const { min, max } = body.boundingBox();
    assert.equal(min[2], 0);
    assert.ok(Math.abs(max[2] - (0.9 - DEFAULT_SUPPORT_SETTINGS.zGap)) < 1e-5);
    assert.ok(body.volume() > 0);
  } finally {
    body.delete();
  }
});

test('all nozzle and placement presets use valid geometry and their intended reference gap', () => {
  const mesh = box([8, 8, 3], [-4, -4, 12]);
  for (const nozzle of SUPPORT_NOZZLES) for (const placement of ['automatic', 'manual']) {
    const { layerHeight, lineWidth } = SUPPORT_PRESETS[nozzle];
    for (const { id } of SUPPORT_PROFILES) {
      const layers = id === 'light' || (id === 'balanced' && placement === 'manual') ? 2 : 1;
      const hybrid = supportProfileSettings(nozzle, id, placement);
      const tree = organicProfileSettings(nozzle, id, placement);
      validateSupportSettings(hybrid);
      validateOrganicSettings(tree);
      assert.equal(hybrid.zGap, layerHeight * layers);
      assert.equal(tree.zGap, hybrid.zGap);
      assert.equal(tree.wallLines, id === 'strong' ? 3 : 2);
      if (id === 'balanced') assert.equal(hybrid.needleTip, lineWidth * 2);
      const route = planSupports(mesh, [], hybrid);
      assert.ok(route.stats.supported > 0);
      const body = buildSupportSolid(kernel, route.spans);
      try {
        assert.ok(Math.abs(body.boundingBox().max[2] - (12 - hybrid.zGap)) < 1e-5);
      } finally {
        body.delete();
      }
    }
  }
});

test('clearance checks include the extra width of a flared foot', () => {
  const collision = supportCollision([box([0.25, 5, 1], [2.28, -2.5, 0])]);
  const plateau = stemProfile(0, 0, 8, 1.6, 1.18, 0);
  const flared = stemProfile(0, 0, 8, 1.6, 1.18, 1);
  assert.equal(collision.hitsProfile(plateau, 0.1), false);
  assert.equal(collision.hitsProfile(flared, 0.1), true);
});

test('repeated tilted Tree and Hybrid sweeps reject empty corners but keep thin grazing obstacles', () => {
  const collision = supportCollision([box([0.1, 0.1, 0.1], [100, -40, 10])]);
  for (const direction of [1, -1, 1]) {
    for (const [offset, hit] of [[0, true], [4, false], [0.65, true], [1, false]]) {
      const start = new Vector3(100 - 5 * direction, -40 - offset, 0);
      const end = new Vector3(100 + 5 * direction, -40 - offset, 20);
      const rings = [start, end].map((center) => ({ center, radius: 0.5 }));
      assert.equal(collision.hitsProfile({ rings }, 0.2), hit);
      assert.equal(collision.hits({ start, end, low: 0.5, high: 0.5 }, 0.2), hit);
    }
  }
});

test('batch spacing uses real surfaces, including crossing and containment', () => {
  const surface = (size, origin) => indexSupportSurface(box(size, origin), true);
  const base = surface([10, 10, 10], [0, 0, 0]);
  assert.equal(surfacesTooClose(base, surface([2, 2, 2], [2, 2, 2]), 0.35), true);
  assert.equal(surfacesTooClose(base, surface([2, 2, 2], [9, 9, 9]), 0), true);
  assert.equal(surfacesTooClose(base, surface([2, 2, 2], [10.2, 0, 0]), 0.35), true);
  assert.equal(surfacesTooClose(base, surface([2, 2, 2], [10.4, 0, 0]), 0.35), false);
  assert.equal(surfacesTooClose(base, surface([2, 2, 2], [10.3, 10.3, 0]), 0.35), false);
});

test('the round sample remains manifold at STL precision after merging curved limbs', async () => {
  const pawn = readBinaryStl(await sampleStl().arrayBuffer(), 1);
  const plan = planSupports(pawn, [], DEFAULT_SUPPORT_SETTINGS);
  assert.equal(plan.stats.supported, 12);
  assert.ok(plan.spans.some((span) => {
    if (!('rings' in span)) return false;
    const foot = span.rings[0].center;
    const upper = span.rings.at(-1).center;
    return foot.z === 0 && Math.hypot(upper.x - foot.x, upper.y - foot.y) > 0.3;
  }), 'A sloped limb continues directly from a flared stem');
  const solid = buildSupportSolid(kernel, plan.spans);
  try {
    const { vertProperties, triVerts, numProp } = solid.getMesh();
    const stl = writeBinaryStl({ positions: vertProperties, indices: triVerts }, numProp);
    createSolid(kernel, readBinaryStl(stl, 1)).body.delete();
  } finally {
    solid.delete();
  }
});

test('the overhang threshold, swept collision checks, and setting validation govern routing', () => {
  const mesh = box([8, 8, 3], [-4, -4, 12]);
  assert.equal(planSupports(mesh, [], { ...DEFAULT_SUPPORT_SETTINGS, overhangAngle: 0 }).stats.candidates, 0);
  const obstacle = box([30, 30, 11.999], [-15, -15, -0.1]);
  const { stats: blocked, missed } = planSupports(mesh, [obstacle], DEFAULT_SUPPORT_SETTINGS);
  assert.ok(blocked.candidates > 0);
  assert.equal(blocked.supported, 0);
  assert.equal(blocked.blocked, blocked.candidates);
  assert.equal(missed.length, blocked.candidates);
  assert.ok(missed.every(([, , z]) => z === 12));
  const barrier = box([30, 30, 0.5], [-15, -15, 5.5]);
  assert.equal(planSupports(mesh, [barrier], DEFAULT_SUPPORT_SETTINGS).stats.supported, 0);
  assert.throws(() => planSupports(mesh, [], { ...DEFAULT_SUPPORT_SETTINGS, needleAngle: NaN }), /needle angle/);
});

test('automatic placement chooses a broad outside face and drops it without moving the XY offset', () => {
  const boxMesh = box([19, 10, 6], [-9.5, -5, -3]);
  const original = { id: 'sample', rotation: [37, 28, 11], translation: [15, -8, 22] };
  const poses = supportPoseCandidates(boxMesh, original, DEFAULT_SUPPORT_SETTINGS);
  const pose = poses[0];
  const matrix = rotationMatrix(boxMesh.bounds, pose.rotation, pose.translation);
  const zs = [];
  const positions = boxMesh.positions.slice();
  for (let i = 0; i < boxMesh.positions.length; i += 3) {
    const point = transformPoint(matrix, Array.from(boxMesh.positions.subarray(i, i + 3)));
    positions.set(point, i);
    zs.push(point[2]);
  }
  assert.equal(pose.id, original.id);
  assert.deepEqual(pose.translation.slice(0, 2), original.translation.slice(0, 2));
  assert.ok(Math.abs(Math.min(...zs)) < 0.0001);
  assert.ok(Math.abs(Math.max(...zs) - 6) < 0.0001);
  assert.ok(poses.some(({ rotation }) => rotation === original.rotation));
  assert.equal(planSupports({ ...boxMesh, positions }, [], DEFAULT_SUPPORT_SETTINGS).stats.candidates, 0);
});

test('orientation scoring prefers zero supports and then the lighter tree at equal coverage', () => {
  const plan = (z, obstacles = []) => planSupports(box([5, 5, 3], [-2.5, -2.5, z]), obstacles, DEFAULT_SUPPORT_SETTINGS);
  const bare = plan(0);
  const short = plan(10);
  const tall = plan(24);
  const missed = plan(10, [box([90, 90, 5], [-45, -45, -1])]);
  assert.equal(bare.stats.candidates, 0);
  assert.equal(short.stats.blocked, 0);
  assert.equal(tall.stats.blocked, 0);
  assert.ok(missed.stats.blocked > 0);
  assert.deepEqual([tall, missed, short, bare].sort(compareSupportPlans), [bare, short, tall, missed]);
});


test('organic branches join plate roots and end at the requested gap on both nozzle presets', () => {
  const mesh = box([12, 12, 3], [-6, -6, 18]);
  for (const nozzle of SUPPORT_NOZZLES) {
    const settings = organicProfileSettings(nozzle, 'balanced');
    const plan = planOrganicSupports(mesh, [], settings);
    const separate = planOrganicSupports(mesh, [], { ...settings, mergeDistance: 0 });
    assert.equal(plan.stats.blocked, 0);
    assert.equal(plan.stats.supported, separate.stats.supported);
    assert.equal(separate.stats.roots, separate.stats.supported);
    assert.ok(plan.stats.roots < separate.stats.roots);
    assert.ok(plan.spans.every((span) => 'rings' in span));
    const maxLean = Math.tan(settings.branchAngle * Math.PI / 180);
    for (const { rings } of plan.spans) {
      for (let i = 1; i < rings.length; i++) {
        const delta = rings[i].center.clone().sub(rings[i - 1].center);
        assert.ok(delta.z > 0 && Math.hypot(delta.x, delta.y) <= maxLean * delta.z + 1e-6);
      }
    }
    const body = buildSupportSolid(kernel, plan.spans);
    try {
      assert.equal(body.boundingBox().min[2], 0);
      assert.ok(Math.abs(body.boundingBox().max[2] - (18 - settings.zGap)) < 1e-5);
      const geometry = body.getMesh();
      const stl = writeBinaryStl({ positions: geometry.vertProperties, indices: geometry.triVerts }, geometry.numProp);
      createSolid(kernel, readBinaryStl(stl, 1)).body.delete();
      verifySupportGrounding(body);
    } finally {
      body.delete();
    }
  }
});

test('organic trees route around a shelf and report blocked contacts when lean is zero', () => {
  const mesh = box([5, 5, 2], [-2.5, -2.5, 36]);
  const shelf = box([26, 24, 4], [-13, -12, 9]);
  const settings = organicProfileSettings('0.4', 'balanced');
  const plan = planOrganicSupports(mesh, [shelf], settings);
  assert.ok(plan.stats.supported > 0);
  const blocked = planOrganicSupports(mesh, [shelf], { ...settings, branchAngle: 0 });
  assert.equal(blocked.stats.supported, 0);
  assert.equal(blocked.missed.length, blocked.stats.candidates);
  const body = buildSupportSolid(kernel, plan.spans);
  const obstacle = createSolid(kernel, shelf).body;
  const intersection = kernel.Manifold.intersection([body, obstacle]);
  try {
    assert.ok(intersection.isEmpty());
  } finally {
    intersection.delete();
    obstacle.delete();
    body.delete();
  }
  assert.throws(() => planOrganicSupports(mesh, [], { ...settings, contactDiameter: 5 }), /fit within/);
});

test('organic caps preserve the gap across sloped contacts', () => {
  const mesh = box([12, 12, 3], [-6, -6, 18]);
  for (let i = 0; i < mesh.positions.length; i += 3) mesh.positions[i + 2] += 0.5 * mesh.positions[i];
  const settings = { ...organicProfileSettings('0.4', 'balanced'), mergeDistance: 0 };
  const plan = planOrganicSupports(mesh, [], settings);
  assert.ok(plan.stats.supported >= 4);
  const interior = plan.trees.filter(({ contacts: [[x, y]] }) => Math.abs(x) < 4 && Math.abs(y) < 4);
  assert.ok(interior.length > 0);
  for (const { spans, contacts: [[, , z]] } of interior) {
    const cap = spans[0].rings.at(-1);
    assert.ok(cap.center.z <= z - settings.zGap - cap.radius * 0.5);
  }
  const body = buildSupportSolid(kernel, plan.spans);
  const model = createSolid(kernel, mesh).body;
  const intersection = kernel.Manifold.intersection([body, model]);
  try {
    assert.ok(intersection.isEmpty());
  } finally {
    intersection.delete();
    model.delete();
    body.delete();
  }
});

test('Organic merges fork groups at lower print layers and keeps each route grounded', () => {
  const shelf = box([18, 18, 2], [-9, -9, 38]);
  const settings = organicProfileSettings('0.4', 'balanced');
  const plan = planOrganicSupports(shelf, [], settings);
  assert.equal(plan.stats.blocked, 0);
  assert.ok(plan.stats.roots < plan.stats.candidates / 3);
  const shared = plan.trees.find(({ contacts }) => contacts.length >= 5);
  assert.ok(shared);
  const [trunk, ...limbs] = shared.spans;
  const forkZ = trunk.rings.at(-1).center.z;
  assert.ok(Math.abs(forkZ / settings.layerHeight - Math.round(forkZ / settings.layerHeight)) < 1e-7);
  assert.ok(limbs.some(({ rings }) => rings[0].center.z > forkZ + 0.1), 'the shared trunk carries forks above its first junction');
  assert.ok(trunk.rings[0].radius > settings.trunkDiameter / 2);
});

test('reparenting a tilted miniature tree keeps its existing limb junctions in the exported STL', async () => {
  const file = await readFile(new URL('../docs/samples/rook-orc.stl', import.meta.url));
  const mesh = readBinaryStl(Uint8Array.from(file).buffer, 1);
  transformPositions(mesh.positions, rotationMatrix(mesh.bounds, [30, 0, 0]));
  let low = Infinity;
  for (let i = 2; i < mesh.positions.length; i += 3) low = Math.min(low, mesh.positions[i]);
  for (let i = 2; i < mesh.positions.length; i += 3) mesh.positions[i] -= low;
  const settings = { ...organicProfileSettings('0.2', 'balanced'), spacing: 2.6, branchAngle: 35, contactDiameter: 0.85 };
  const plan = planOrganicSupports(mesh, [], settings);
  // The original 124 contacts plus two blocked tips rescued by the final graft pass.
  assert.equal(plan.stats.supported, 126);
  assert.equal(plan.missed.length + plan.stats.supported, plan.stats.candidates);
  assert.ok(plan.stats.roots < plan.stats.supported / 2);
  const body = buildSupportSolid(kernel, plan.spans);
  try {
    const { vertProperties, triVerts, numProp } = body.getMesh();
    const encoded = prepareCutStl(kernel, { positions: vertProperties, indices: triVerts }, numProp);
    const saved = createSolid(kernel, readBinaryStl(writeBinaryStl(encoded.mesh, encoded.stride), 1)).body;
    try { verifySupportGrounding(saved); } finally { saved.delete(); }
  } finally {
    body.delete();
  }
});

test('a closed support mesh with material suspended above the plate is rejected', () => {
  const elevated = stemProfile(6, 0, 5, 1, 0.75, 0);
  for (const { center } of elevated.rings) center.z += 1;
  const body = buildSupportSolid(kernel, [stemProfile(0, 0, 10, 1, 0.75, 0), elevated]);
  try {
    assert.equal(body.boundingBox().min[2], 0);
    assert.throws(() => verifySupportGrounding(body), /float above the build plate/);
  } finally {
    body.delete();
  }
});

test('Organic hollow walls use nozzle line widths, preserve solid feet and caps, and survive STL reimport', () => {
  const shelf = box([2, 2, 2], [1, 1, 28]);
  for (const nozzle of SUPPORT_NOZZLES) {
    const settings = { ...organicProfileSettings(nozzle, 'balanced'), spacing: 20, mergeDistance: 0 };
    const plan = planOrganicSupports(shelf, [], settings);
    assert.equal(plan.stats.supported, 1);
    const stem = plan.spans[0];
    assert.ok(stem.bore.length > 2);
    assert.ok(stem.bore[0].center.z >= Math.max(0.4, 3 * settings.layerHeight));
    assert.ok(stem.bore.at(-1).center.z < 28 - settings.zGap);
    for (const { center, radius } of stem.bore) {
      const wall = (sectionAtZ(stem, center.z).radius - radius) * Math.cos(Math.PI / PROFILE_SIDES);
      assert.ok(wall >= settings.lineWidth * settings.wallLines - 1e-7);
    }
    const filled = planOrganicSupports(shelf, [], { ...settings, wallLines: 0 });
    const body = buildSupportSolid(kernel, plan.spans);
    const solid = buildSupportSolid(kernel, filled.spans);
    const foot = body.slice(0.2), filledFoot = solid.slice(0.2);
    const middle = body.slice(5), filledMiddle = solid.slice(5);
    try {
      assert.deepEqual(body.boundingBox(), solid.boundingBox());
      assert.ok(body.volume() < solid.volume());
      assert.ok(Math.abs(foot.area() - filledFoot.area()) < 1e-6);
      assert.equal(middle.toPolygons().length, 2);
      assert.ok(middle.area() < filledMiddle.area());
      const { vertProperties, triVerts, numProp } = body.getMesh();
      const stl = writeBinaryStl({ positions: vertProperties, indices: triVerts }, numProp);
      const saved = createSolid(kernel, readBinaryStl(stl, 1)).body;
      const section = saved.slice(5);
      try {
        verifySupportGrounding(saved);
        assert.equal(section.toPolygons().length, 2);
      } finally { section.delete(); saved.delete(); }
    } finally {
      [foot, filledFoot, middle, filledMiddle, body, solid].forEach((part) => part.delete());
    }
    assert.throws(() => planOrganicSupports(shelf, [], { ...settings, wallLines: 4 }), /one to three/);
  }
});
