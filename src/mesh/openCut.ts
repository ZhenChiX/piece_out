import type { ManifoldToplevel, Vec2 } from 'manifold-3d';
import { dot, planeFrame } from './plane.ts';
import type { IndexedMesh, Plane, Vec3 } from './types.ts';

type Edge = { from: number; to: number; paired: boolean };
type Edges = Map<string, Edge>;
const seamError = 'The cut seam is open, crossed, or inconsistently wound. Move the plane away from damaged areas or seal the openings first.';

/** Count directed edges on the plane or in the cap. Two uses must oppose each other. */
function addEdge(edges: Edges, from: number, to: number): void {
  const key = from < to ? `${from}/${to}` : `${to}/${from}`;
  const previous = edges.get(key);
  if (!previous) edges.set(key, { from, to, paired: false });
  else if (previous.paired || previous.from === from) throw new Error(seamError);
  else previous.paired = true;
}

/** Store the clipped index streams without allocating boxed numbers for the original facets. */
class Half {
  edges: Edges = new Map();
  indices: Uint32Array;
  length = 0;

  constructor(size: number) { this.indices = new Uint32Array(size); }

  push(a: number, b: number, c: number): void {
    if (this.length + 3 > this.indices.length) {
      const grown = new Uint32Array(Math.max(this.length + 3, Math.ceil(this.indices.length * 1.5)));
      grown.set(this.indices);
      this.indices = grown;
    }
    this.indices[this.length++] = a;
    this.indices[this.length++] = b;
    this.indices[this.length++] = c;
  }

  /** Clip a triangle in its original winding, then record the cut edges of the resulting polygon. */
  clip(face: number[], side: number, distances: Float64Array, intersection: (a: number, b: number) => number): void {
    const polygon: number[] = [];
    for (let i = 0; i < 3; i++) {
      const a = face[i], b = face[(i + 1) % 3];
      if (distances[a] * side >= 0) polygon.push(a);
      if (distances[a] * distances[b] < 0) polygon.push(intersection(a, b));
    }
    for (let i = 1; i + 1 < polygon.length; i++) this.push(polygon[0], polygon[i], polygon[i + 1]);
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i], b = polygon[(i + 1) % polygon.length];
      if ((a >= distances.length || distances[a] === 0) &&
          (b >= distances.length || distances[b] === 0)) addEdge(this.edges, a, b);
    }
  }
}

/** Each unpaired edge must be present, oppositely directed, in the other half. Follow its reverse
 * to obtain the negative half's cap winding, viewed along the positive plane normal. */
function cutLoops(positive: Edges, negative: Edges): number[][] {
  const next = new Map<number, number>();
  const incoming = new Set<number>();
  for (const [key, edge] of negative) {
    if (edge.paired) continue;
    const other = positive.get(key);
    if (!other || other.paired || other.from !== edge.to || next.has(edge.to) || incoming.has(edge.from)) {
      throw new Error(seamError);
    }
    next.set(edge.to, edge.from);
    incoming.add(edge.from);
  }
  if (!next.size || [...positive.values()].filter((edge) => !edge.paired).length !== next.size) throw new Error(seamError);
  const loops: number[][] = [];
  while (next.size) {
    const start = next.keys().next().value!;
    const loop: number[] = [];
    let vertex = start;
    do {
      const after = next.get(vertex);
      if (after === undefined) throw new Error(seamError);
      loop.push(vertex);
      next.delete(vertex);
      vertex = after;
    } while (vertex !== start);
    if (loop.length < 3) throw new Error(seamError);
    loops.push(loop);
  }
  return loops;
}

function turn(a: Vec2, b: Vec2, c: Vec2): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

/** Reject intersections or collapsed segments before triangulation. Sorting on X skips disjoint
 * spans. Cap the work for pathological cross sections with many overlapping spans. */
function checkContours(contours: Vec2[][]): void {
  const segments = contours.flatMap((loop) => loop.map((a, i) => {
    const b = loop[(i + 1) % loop.length];
    if (a[0] === b[0] && a[1] === b[1]) throw new Error(seamError);
    return { a, b, left: Math.min(a[0], b[0]), right: Math.max(a[0], b[0]) };
  })).sort((a, b) => a.left - b.left);
  let comparisons = 0;
  for (let i = 0; i < segments.length; i++) {
    const { a, b, right } = segments[i];
    for (let j = i + 1; j < segments.length && segments[j].left <= right; j++) {
      if (++comparisons > 4_000_000) throw new Error('This cut seam is too complex to verify. Try a different plane or seal the mesh first.');
      const { a: c, b: d } = segments[j];
      if (a === d || b === c) {
        const shared = a === d ? a : b;
        const first = a === d ? b : a, second = a === d ? c : d;
        const sameDirection = (first[0] - shared[0]) * (second[0] - shared[0]) +
          (first[1] - shared[1]) * (second[1] - shared[1]) > 0;
        if (sameDirection && turn(first, shared, second) === 0) throw new Error(seamError);
        continue;
      }
      if (Math.max(Math.min(a[1], b[1]), Math.min(c[1], d[1])) > Math.min(Math.max(a[1], b[1]), Math.max(c[1], d[1]))) continue;
      if (turn(a, b, c) * turn(a, b, d) <= 0 && turn(c, d, a) * turn(c, d, b) <= 0) throw new Error(seamError);
    }
  }
}

/** Check that the triangulator covers a positive area and retains every boundary edge in place. */
function capLoops(kernel: ManifoldToplevel, loops: number[][], point: (id: number) => Vec2, seam: Edges): Vec3[] {
  const contours = loops.map((loop) => loop.map(point));
  checkContours(contours);
  const vertices = loops.flat();
  const points = contours.flat();
  const twiceArea = contours.reduce((sum, loop) => sum + loop.reduce((area, a, i) => {
    const b = loop[(i + 1) % loop.length];
    return area + a[0] * b[1] - a[1] * b[0];
  }, 0), 0);
  if (!(twiceArea > 0)) throw new Error(seamError);
  let covered = 0;
  const edges: Edges = new Map();
  const triangles = kernel.triangulate(contours).map(([i, j, k]): Vec3 => {
    const area = turn(points[i], points[j], points[k]);
    if (!(area > 0)) throw new Error(seamError);
    covered += area;
    const a = vertices[i], b = vertices[j], c = vertices[k];
    addEdge(edges, a, b);
    addEdge(edges, b, c);
    addEdge(edges, c, a);
    return [a, b, c];
  });
  let boundary = vertices.length;
  for (const [key, edge] of edges) {
    const original = seam.get(key);
    if (original && !original.paired) {
      if (edge.paired || edge.from !== original.to) throw new Error(seamError);
      boundary--;
    } else if (!edge.paired) throw new Error(seamError);
  }
  if (boundary || Math.abs(covered - twiceArea) > twiceArea * 1e-7) throw new Error(seamError);
  return triangles;
}

/** Split an already cleaned, posed surface at a global plane in world mm.
 * Exterior defects remain. Only a complete, non-self-crossing seam can produce capped outputs. */
export function splitOpenSurface(
  kernel: ManifoldToplevel, mesh: IndexedMesh, plane: Plane,
): [IndexedMesh, IndexedMesh] | null {
  const { positions, indices } = mesh;
  const { u, v, n } = planeFrame(plane);
  const distances = new Float64Array(positions.length / 3);
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i] * n[0], y = positions[i + 1] * n[1], z = positions[i + 2] * n[2];
    const distance = x + y + z - plane.offset;
    const rounding = (Math.abs(x) + Math.abs(y) + Math.abs(z) + Math.abs(plane.offset)) * 8 * Number.EPSILON;
    distances[i / 3] = Math.abs(distance) <= rounding ? 0 : distance;
  }
  const extra: number[] = [];
  const crossing = new Map<string, number>();
  function intersection(a: number, b: number): number {
    const key = a < b ? `${a}/${b}` : `${b}/${a}`;
    let id = crossing.get(key);
    if (id !== undefined) return id;
    id = distances.length + extra.length / 3;
    crossing.set(key, id);
    const t = distances[a] / (distances[a] - distances[b]);
    for (let axis = 0; axis < 3; axis++) {
      const from = positions[a * 3 + axis], to = positions[b * 3 + axis];
      extra.push(from + (to - from) * t);
    }
    return id;
  }
  const positive = new Half(Math.ceil(indices.length / 2)), negative = new Half(Math.ceil(indices.length / 2));
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    const x = distances[a], y = distances[b], z = distances[c];
    if (x > 0 && y > 0 && z > 0) positive.push(a, b, c);
    else if (x < 0 && y < 0 && z < 0) negative.push(a, b, c);
    else {
      if (!x && !y && !z) throw new Error('The plane overlaps an existing face. Nudge it slightly to cut a distinct seam.');
      const face = [a, b, c];
      if (x > 0 || y > 0 || z > 0) positive.clip(face, 1, distances, intersection);
      if (x < 0 || y < 0 || z < 0) negative.clip(face, -1, distances, intersection);
    }
  }
  if (!positive.length || !negative.length) return null;
  const loops = cutLoops(positive.edges, negative.edges);
  const get = (id: number): Vec3 => {
    const array = id < distances.length ? positions : extra;
    const i = (id < distances.length ? id : id - distances.length) * 3;
    return [array[i], array[i + 1], array[i + 2]];
  };
  // Distinct seam vertices must still be distinct after encoding the output STL.
  const encoded = new Set<string>();
  for (const loop of loops) for (const id of loop) {
    const key = get(id).map(Math.fround).join('/');
    if (encoded.has(key)) throw new Error('The cut joins distinct seam points at STL precision. Nudge the plane slightly.');
    encoded.add(key);
  }
  const origin = get(loops[0][0]);
  // Y's preset U/V pair is left-handed. The negative cap must face +N.
  const direction = plane.axis === 'Y' ? -1 : 1;
  const triangles = capLoops(kernel, loops, (id) => {
    const [x, y, z] = get(id);
    const p: Vec3 = [x - origin[0], y - origin[1], z - origin[2]];
    return [dot(p, u), direction * dot(p, v)];
  }, negative.edges);
  for (const [a, b, c] of triangles) {
    negative.push(a, b, c);
    positive.push(a, c, b);
  }
  const combined = new Float32Array(positions.length + extra.length);
  combined.set(positions);
  combined.set(extra, positions.length);
  return [positive, negative].map(({ indices, length }) =>
    ({ positions: combined, indices: indices.subarray(0, length) })) as [IndexedMesh, IndexedMesh];
}
