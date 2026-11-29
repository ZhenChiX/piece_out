import type { ManifoldToplevel } from 'manifold-3d';
import { dot } from './plane.ts';
import { facetNormal } from './stl.ts';
import type { ParsedStl } from './stl.ts';
import type { MeshHealth, RepairReport, Vec3 } from './types.ts';

const EDGE_VERTEX_BASE = 2 ** 26; // Two vertex IDs and a winding bit fit exactly in a Float64 key.
const MAX_HOLE_EDGES = 32;
const MAX_SEAL_EDGES = 128;
const MAX_HOLE_DIAMETER = 2;
const MAX_SLIVER_DIAMETER = 10;
const MAX_SLIVER_AREA = 1;
const PLANAR_TOLERANCE = 0.01;

type BoundaryEdge = [number, number];

/** Compute exact zero-area status from the stored coordinate precision. */
function zeroArea(positions: Float32Array, a: number, b: number, c: number): boolean {
  return facetNormal(positions, a * 3, b * 3, c * 3).every((component) => component === 0);
}

/**
 * Count edges by sorted vertex pair and winding. Numeric keys stay exact in double
 * precision and avoid allocating one JS object per edge in a dense input.
 */
export function meshHealth(mesh: ParsedStl, collectBoundary = false): { health: MeshHealth; edges: BoundaryEdge[] } {
  const keys = new Float64Array(mesh.indices.length);
  let size = 0;
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const a = mesh.indices[i], b = mesh.indices[i + 1], c = mesh.indices[i + 2];
    if (mesh.degenerate && zeroArea(mesh.positions, a, b, c)) continue;
    keys[size++] = edgeKey(a, b);
    keys[size++] = edgeKey(b, c);
    keys[size++] = edgeKey(c, a);
  }
  const used = keys.subarray(0, size);
  used.sort();
  const health = { zeroArea: mesh.zeroArea ?? 0, boundary: 0, nonManifold: 0 };
  const edges: BoundaryEdge[] = [];
  for (let i = 0; i < used.length;) {
    const key = Math.floor(used[i] / 2);
    let end = i + 1;
    while (end < used.length && Math.floor(used[end] / 2) === key) end++;
    if (end === i + 1) {
      health.boundary++;
      if (collectBoundary && edges.length <= 10_000) {
        const low = Math.floor(key / EDGE_VERTEX_BASE), high = key % EDGE_VERTEX_BASE;
        // Reverse the remaining face edge so a cap winds against it.
        edges.push(used[i] % 2 ? [low, high] : [high, low]);
      }
    } else if (end !== i + 2 || used[i] === used[i + 1]) {
      health.nonManifold++;
    }
    i = end;
  }
  return { health, edges };
}

/** Pack an ordered vertex pair and its direction into an exact integer. */
function edgeKey(from: number, to: number): number {
  return 2 * (Math.min(from, to) * EDGE_VERTEX_BASE + Math.max(from, to)) + Number(from > to);
}

/** Return a cyclically normalized, winding-preserving triangle key. */
function rotateToSmallest(a: number, b: number, c: number): Vec3 {
  if (b < a && b < c) return [b, c, a];
  if (c < a && c < b) return [c, a, b];
  return [a, b, c];
}

/** Remove exactly collapsed and same-winding duplicate triangles, preserving vertex positions. */
function cleanFaces(mesh: ParsedStl, report: RepairReport): Uint32Array {
  const output = new Uint32Array(mesh.indices.length);
  const capacity = 2 ** Math.ceil(Math.log2(Math.max(2, mesh.indices.length / 2)));
  const table = new Uint32Array(capacity);
  let length = 0;
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const a = mesh.indices[i], b = mesh.indices[i + 1], c = mesh.indices[i + 2];
    if (zeroArea(mesh.positions, a, b, c)) {
      report.removedZeroArea++;
      continue;
    }
    const [x, y, z] = rotateToSmallest(a, b, c);
    let slot = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & (capacity - 1);
    while (table[slot]) {
      const previous = table[slot] - 1;
      if (output[previous] === x && output[previous + 1] === y && output[previous + 2] === z) break;
      slot = (slot + 1) & (capacity - 1);
    }
    if (table[slot]) {
      report.removedDuplicates++;
      continue;
    }
    table[slot] = length + 1;
    output[length++] = x;
    output[length++] = y;
    output[length++] = z;
  }
  return output.subarray(0, length);
}

/** Follow independent, unbranched loops. A defective junction only blocks its own boundary. */
function boundaryLoops(edges: BoundaryEdge[], limit: number): number[][] {
  const next = new Map<number, number>();
  const incoming = new Set<number>();
  const branched = new Set<number>();
  for (const [from, to] of edges) {
    if (next.has(from)) branched.add(from);
    if (incoming.has(to)) branched.add(to);
    next.set(from, to);
    incoming.add(to);
  }
  for (const vertex of branched) next.delete(vertex);
  const loops: number[][] = [];
  while (next.size) {
    const first = next.keys().next().value!;
    const loop = [first];
    let vertex = first;
    while (next.has(vertex)) {
      const following = next.get(vertex)!;
      next.delete(vertex);
      vertex = following;
      if (vertex === first) {
        if (loop.length >= 3 && loop.length <= limit) loops.push(loop);
        break;
      }
      loop.push(vertex);
    }
  }
  return loops;
}

type Point2 = [number, number];

/** Reject projected loops whose non-neighboring edges cross or touch. */
function isSimpleLoop(points: Point2[]): boolean {
  const orientation = (a: Point2, b: Point2, c: Point2) =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    for (let j = i + 2; j < points.length; j++) {
      if (i === 0 && j === points.length - 1) continue;
      const c = points[j], d = points[(j + 1) % points.length];
      const boundsOverlap = [0, 1].every((axis) =>
        Math.max(Math.min(a[axis], b[axis]), Math.min(c[axis], d[axis])) <=
        Math.min(Math.max(a[axis], b[axis]), Math.max(c[axis], d[axis])));
      if (boundsOverlap && orientation(a, b, c) * orientation(a, b, d) <= 0 &&
          orientation(c, d, a) * orientation(c, d, b) <= 0) return false;
    }
  }
  return true;
}

/** Patch a simple, nearly planar opening using its existing boundary vertices in mm. */
function capLoop(kernel: ManifoldToplevel, positions: Float32Array, loop: number[], seal: boolean): number[] {
  const points = loop.map((index): Vec3 => [
    positions[index * 3], positions[index * 3 + 1], positions[index * 3 + 2],
  ]);
  const [first] = points;
  const normal: Vec3 = [0, 0, 0];
  for (let i = 1; i + 1 < points.length; i++) {
    const a = points[i].map((value, j) => value - first[j]);
    const b = points[i + 1].map((value, j) => value - first[j]);
    normal[0] += a[1] * b[2] - a[2] * b[1];
    normal[1] += a[2] * b[0] - a[0] * b[2];
    normal[2] += a[0] * b[1] - a[1] * b[0];
  }
  const length = Math.hypot(...normal);
  if (length === 0) return [];
  // Small three-edge slivers may be long and narrow. Bound both the span and the added area.
  const limit = points.length === 3 && length / 2 <= MAX_SLIVER_AREA ? MAX_SLIVER_DIAMETER : MAX_HOLE_DIAMETER;
  let diameter = 0;
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      diameter = Math.max(diameter, Math.hypot(...points[i].map((value, axis) => value - points[j][axis])));
    }
    if (!seal && diameter > limit) return [];
  }
  const tolerance = seal ? Math.max(PLANAR_TOLERANCE, Math.min(0.1, diameter * 0.02)) : PLANAR_TOLERANCE;
  const planar = points.every((point) =>
    Math.abs(point.reduce((sum, value, axis) => sum + (value - first[axis]) * normal[axis], 0)) <= tolerance * length);
  const main = normal.reduce((axis, value, i) => Math.abs(value) > Math.abs(normal[axis]) ? i : axis, 0);
  const u = (main + 1) % 3, v = (main + 2) % 3;
  const reversed = normal[main] < 0;
  const ordered = reversed ? [...points].reverse() : points;
  const projected = ordered.map((point): Point2 => [point[u] - first[u], point[v] - first[v]]);
  if (!planar) {
    // Two missing facets at a crease can leave a twisted quadrilateral. Keep a tight
    // size and area bound and try both diagonals with the original directed boundary.
    if (loop.length !== 4 || diameter > (seal ? 3 : MAX_HOLE_DIAMETER)) return [];
    // Use the average plane here. A coordinate projection can collapse one flank of a crease.
    const up: Vec3 = [normal[0] / length, normal[1] / length, normal[2] / length];
    const across: Vec3 = up[0] * up[0] + up[1] * up[1] > 0.01 ? [-up[1], up[0], 0] : [0, -up[2], up[1]];
    const along: Vec3 = [up[1] * across[2] - up[2] * across[1], up[2] * across[0] - up[0] * across[2], up[0] * across[1] - up[1] * across[0]];
    if (!isSimpleLoop(points.map((point): Point2 => [dot(point, across), dot(point, along)]))) return [];
    const [a, b, c, d] = loop;
    let best: number[] = [], bestArea = seal ? 4 : 1;
    for (const patch of [[a, b, c, a, c, d], [a, b, d, b, c, d]]) {
      const n1 = facetNormal(positions, patch[0] * 3, patch[1] * 3, patch[2] * 3);
      const n2 = facetNormal(positions, patch[3] * 3, patch[4] * 3, patch[5] * 3);
      const l1 = Math.hypot(...n1), l2 = Math.hypot(...n2);
      const area = (l1 + l2) / 2;
      if (dot(normal, n1) > 0 && dot(normal, n2) > 0 && dot(n1, n2) >= -0.15 * l1 * l2 && area < bestArea) {
        best = patch;
        bestArea = area;
      }
    }
    return best;
  }
  if (!isSimpleLoop(projected)) return [];
  const triangles = kernel.triangulate([projected]);
  if (triangles.length !== loop.length - 2) return [];
  const vertexId = (index: number) => loop[reversed ? loop.length - 1 - index : index];
  return triangles.flatMap(([a, b, c]) => [vertexId(a), vertexId(reversed ? c : b), vertexId(reversed ? b : c)]);
}

/** Find a long T-junction edge and its ordered chain of intermediate vertices.
 * The tolerance accounts for float32 positions and limits any change to five microns. */
function stitchEdge(positions: Float32Array, loop: number[]): { key: number; middle: number[] } | null {
  if (loop.length > 8) return null;
  for (let i = 0; i < loop.length; i++) {
    const from = loop[(i + 1) % loop.length], to = loop[i];
    const a = from * 3, b = to * 3;
    const direction = [0, 1, 2].map((axis) => positions[b + axis] - positions[a + axis]);
    const lengthSquared = direction.reduce((sum, value) => sum + value * value, 0);
    const middle: number[] = [];
    let previous = 0;
    for (let k = 2; k < loop.length; k++) {
      const vertex = loop[(i + k) % loop.length], c = vertex * 3;
      const relative = direction.map((_, axis) => positions[c + axis] - positions[a + axis]);
      const projection = relative.reduce((sum, value, axis) => sum + value * direction[axis], 0) / lengthSquared;
      if (!(projection > previous && projection < 1)) break;
      const tolerance = Math.min(0.005, Math.max(0.000001, ...direction.map((_, axis) =>
        Math.max(Math.abs(positions[a + axis]), Math.abs(positions[b + axis]), Math.abs(positions[c + axis])) * 2e-7)));
      if (Math.hypot(...relative.map((value, axis) => value - projection * direction[axis])) > tolerance) break;
      middle.push(vertex);
      previous = projection;
    }
    if (middle.length === loop.length - 2) return { key: edgeKey(from, to), middle };
  }
  return null;
}

/** Propagate winding through edges shared by exactly two triangles. Each connected
 * patch keeps the orientation that requires fewer flips. Contradictory patches stay intact. */
function orientFaces(mesh: ParsedStl, report: RepairReport): Uint32Array {
  const { indices } = mesh;
  const count = indices.length / 3;
  const keys = new Float64Array(indices.length);
  const order = new Uint32Array(indices.length);
  for (let i = 0; i < indices.length; i++) {
    keys[i] = edgeKey(indices[i], indices[i % 3 === 2 ? i - 2 : i + 1]);
    order[i] = i;
  }
  order.sort((a, b) => keys[a] - keys[b]);
  const parents = new Int32Array(count).fill(-1);
  const parity = new Uint8Array(count);
  const conflict = new Uint8Array(count);
  function root(face: number): number {
    const parent = parents[face];
    if (parent < 0) return face;
    const result = root(parent);
    parity[face] ^= parity[parent];
    parents[face] = result;
    return result;
  }
  for (let i = 0; i < order.length;) {
    const key = Math.floor(keys[order[i]] / 2);
    let end = i + 1;
    while (end < order.length && Math.floor(keys[order[end]] / 2) === key) end++;
    if (end === i + 2) {
      const a = Math.floor(order[i] / 3), b = Math.floor(order[i + 1] / 3);
      let first = root(a), second = root(b);
      const flip = parity[a] ^ parity[b] ^ Number(keys[order[i]] === keys[order[i + 1]]);
      if (first === second) conflict[first] |= flip;
      else {
        if (parents[first] > parents[second]) [first, second] = [second, first];
        parents[first] += parents[second];
        parents[second] = first;
        parity[second] = flip;
        conflict[first] |= conflict[second];
      }
    }
    i = end;
  }
  const reversed = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    const owner = root(i);
    reversed[owner] += parity[i];
  }
  let result = indices;
  for (let i = 0; i < count; i++) {
    const owner = root(i);
    const flip = parity[i] ^ Number(reversed[owner] * 2 > -parents[owner]);
    if (!flip || conflict[owner]) continue;
    if (result === indices) result = indices.slice();
    const b = i * 3 + 1;
    [result[b], result[b + 1]] = [result[b + 1], result[b]];
    report.flippedFaces++;
  }
  return result;
}

/** Split the existing face that owns each long edge. The new triangles retain its winding.
 * Process all planned stitches in one pass through the full mesh. */
function stitchFaces(mesh: ParsedStl, stitches: Map<number, number[]>, report: RepairReport): ParsedStl {
  if (!stitches.size) return mesh;
  const chains = [...stitches.values()];
  const output = new Uint32Array(mesh.indices.length + 3 * chains.reduce((sum, chain) => sum + chain.length + 2, 0));
  let positions = mesh.positions;
  let usedPositions = positions.length;
  const middles = new Set(chains.flat());
  const diagonals = new Set<number>();
  // New seam diagonals must have no original incident faces and belong to only one stitch.
  for (let i = 0; i < mesh.indices.length; i++) {
    const a = mesh.indices[i], b = mesh.indices[i % 3 === 2 ? i - 2 : i + 1];
    if (middles.has(a) || middles.has(b)) diagonals.add(edgeKey(Math.min(a, b), Math.max(a, b)));
  }
  let length = 0;
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const a = mesh.indices[i], b = mesh.indices[i + 1], c = mesh.indices[i + 2];
    if (!stitches.has(edgeKey(a, b)) && !stitches.has(edgeKey(b, c)) && !stitches.has(edgeKey(c, a))) {
      output[length++] = a;
      output[length++] = b;
      output[length++] = c;
      continue;
    }
    const original = [a, b, c];
    let replacement: number[][] | undefined;
    for (let edge = 0; edge < 3; edge++) {
      const from = original[edge], to = original[(edge + 1) % 3];
      const chain = stitches.get(edgeKey(from, to));
      if (!chain) continue;
      replacement ??= [original];
      const index = replacement.findIndex((face) => face.includes(from) && face.includes(to));
      if (index < 0) continue;
      const face = replacement[index];
      const other = face.find((vertex) => vertex !== from && vertex !== to)!;
      if (chain.includes(other)) continue;
      const diagonalsToAdd = chain.map((middle) => edgeKey(Math.min(middle, other), Math.max(middle, other)));
      const path = [from, ...chain, to];
      const triangles = path.slice(0, -1).map((vertex, i) => [vertex, path[i + 1], other]);
      const normal = facetNormal(positions, from * 3, to * 3, other * 3);
      if (triangles.some(([x, y, z]) => dot(normal, facetNormal(positions, x * 3, y * 3, z * 3)) <= 0)) continue;
      if (diagonalsToAdd.some((diagonal) => diagonals.has(diagonal))) {
        // A fan inside the original face avoids reusing an edge owned by another patch.
        if (positions === mesh.positions) {
          positions = new Float32Array(usedPositions + stitches.size * 3);
          positions.set(mesh.positions);
        }
        const center = usedPositions / 3;
        for (let axis = 0; axis < 3; axis++) {
          positions[usedPositions + axis] =
            (positions[from * 3 + axis] + positions[to * 3 + axis] + positions[other * 3 + axis]) / 3;
        }
        const ring = [...path, other];
        const fan = ring.map((vertex, i) => [vertex, ring[(i + 1) % ring.length], center]);
        if (fan.some(([x, y, z]) => dot(normal, facetNormal(positions, x * 3, y * 3, z * 3)) <= 0)) continue;
        replacement.splice(index, 1, ...fan);
        usedPositions += 3;
      } else {
        replacement.splice(index, 1, ...triangles);
        diagonalsToAdd.forEach((diagonal) => diagonals.add(diagonal));
      }
      report.stitchedSeams++;
    }
    if (replacement) {
      for (const face of replacement) {
        output.set(face, length);
        length += 3;
      }
    } else {
      output.set(original, length);
      length += 3;
    }
  }
  return { ...mesh, positions: positions.subarray(0, usedPositions), indices: output.subarray(0, length) };
}

/** Build a candidate in source millimeters without moving vertices.
 * The worker validates the serialized candidate before enabling Apply. */
export function repairMesh(kernel: ManifoldToplevel, original: ParsedStl, seal = false): { mesh: ParsedStl; report: RepairReport } {
  const report: RepairReport = { removedZeroArea: 0, removedDuplicates: 0, filledHoles: 0, stitchedSeams: 0, flippedFaces: 0 };
  const indices = cleanFaces(original, report);
  const mesh = { ...original, indices, degenerate: false, zeroArea: 0 };
  let diagnostics = meshHealth(mesh, true);
  if (diagnostics.health.nonManifold) {
    mesh.indices = orientFaces(mesh, report);
    if (report.flippedFaces) diagnostics = meshHealth(mesh, true);
  }
  const { health, edges } = diagnostics;
  if (health.boundary > 10_000) return { mesh, report };
  const caps: number[] = [];
  const stitches = new Map<number, number[]>();
  for (const loop of boundaryLoops(edges, seal ? MAX_SEAL_EDGES : MAX_HOLE_EDGES)) {
    const stitch = stitchEdge(mesh.positions, loop);
    if (stitch) {
      stitches.set(stitch.key, stitch.middle);
      continue;
    }
    const cap = capLoop(kernel, mesh.positions, loop, seal);
    if (!cap.length) continue;
    caps.push(...cap);
    report.filledHoles++;
  }
  const stitchedMesh = stitchFaces(mesh, stitches, report);
  const stitched = stitchedMesh.indices;
  if (!caps.length) return { mesh: stitchedMesh, report };
  const combined = new Uint32Array(stitched.length + caps.length);
  combined.set(stitched);
  combined.set(caps, stitched.length);
  const patched = { ...stitchedMesh, indices: combined };
  if (meshHealth(patched).health.nonManifold > meshHealth(stitchedMesh).health.nonManifold) {
    report.filledHoles = 0;
    return { mesh: stitchedMesh, report };
  }
  return { mesh: patched, report };
}
