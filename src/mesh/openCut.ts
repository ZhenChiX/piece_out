import type { ManifoldToplevel, Vec2 } from 'manifold-3d';
import { ambiguousSeam, ContourAttachmentError, inspectContourCap } from './contourSelection.ts';
import { lostSection, trackedSections } from './cutGuide.ts';
import type { SectionMatch } from './cutGuide.ts';
import type { MaterialSection } from './cutSections.ts';
import { cutFootprintScope, dot, noCutSeam, partialCutSeam, planeFrame, validateCutRegion } from './plane.ts';
import type { CutFootprint } from './plane.ts';
import type { CutRegion, CutSide, IndexedMesh, Plane, Vec3 } from './types.ts';

type Edge = { from: number; to: number; paired: boolean };
type Edges = Map<string, Edge>;
const seamError = 'The cut seam is open, crossed, or inconsistently wound. Move the plane away from damaged areas or seal the openings first.';
const coincidentFace = 'The plane overlaps an existing face. Nudge it slightly to cut a distinct seam.';
class SeamPrecisionError extends Error {}
class LocalSeamSelectionError extends Error {}

function edgeKey(from: number, to: number): string {
  return from < to ? `${from}/${to}` : `${to}/${from}`;
}

/** The second use of a directed edge must oppose the first. */
function recordEdge(edges: Edges, key: string, from: number, to: number): boolean {
  const previous = edges.get(key);
  if (!previous) edges.set(key, { from, to, paired: false });
  else if (previous.paired || previous.from === from) return false;
  else previous.paired = true;
  return true;
}

/** Clip a triangle in its original winding, sharing intersections along source edges. */
function clipTriangle(face: number[], side: number, distances: Float64Array, intersection: (a: number, b: number) => number): number[] {
  const polygon: number[] = [];
  for (let i = 0; i < 3; i++) {
    const a = face[i], b = face[(i + 1) % 3];
    if (distances[a] * side >= 0) polygon.push(a);
    if (distances[a] * distances[b] < 0) polygon.push(intersection(a, b));
  }
  return polygon;
}

/** New vertices and original vertices with zero signed distance are on the cutting plane. */
function* planeEdges(polygon: number[], distances: Float64Array) {
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i], b = polygon[(i + 1) % polygon.length];
    if ((a >= distances.length || distances[a] === 0) &&
        (b >= distances.length || distances[b] === 0)) yield [a, b];
  }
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

  /** Record just the selected boundary when bordering an untouched region. */
  addPolygon(polygon: number[], distances: Float64Array, selectedSeams?: Set<string>): void {
    for (let i = 1; i + 1 < polygon.length; i++) this.push(polygon[0], polygon[i], polygon[i + 1]);
    for (const [a, b] of planeEdges(polygon, distances)) {
      const key = edgeKey(a, b);
      if (selectedSeams && !selectedSeams.has(key)) continue;
      if (!recordEdge(this.edges, key, a, b)) throw new Error(seamError);
    }
  }
}

/** Join each part of the source surface above or below the plane using its surviving vertices.
 * Shared vertices may join otherwise separate shells. Treat those as one component conservatively. */
function surfaceComponents(indices: Uint32Array, distances: Float64Array, side: number) {
  const parents = new Int32Array(distances.length);
  const inside = (vertex: number) => side * distances[vertex] > 0;
  function root(vertex: number): number {
    // A negative entry stores the root's weight. A positive entry stores parent ID + 1.
    while (parents[vertex] > 0) {
      const parent = parents[vertex] - 1;
      if (parents[parent] > 0) parents[vertex] = parents[parent];
      vertex = parent;
    }
    return vertex;
  }
  function join(a: number, b: number): void {
    let left = root(a), right = root(b);
    if (left === right) return;
    if (parents[left] > parents[right]) [left, right] = [right, left];
    parents[left] += parents[right];
    parents[right] = left + 1;
  }
  for (let i = 0; i < indices.length; i += 3) {
    let first = -1;
    for (let j = i; j < i + 3; j++) {
      const vertex = indices[j];
      if (!inside(vertex)) continue;
      if (parents[vertex] === 0) parents[vertex] = -1;
      if (first < 0) first = vertex;
      else join(first, vertex);
    }
  }
  return {
    inside, parents, root,
    component: (a: number, b: number, c: number) => inside(a) ? root(a) : inside(b) ? root(b) : inside(c) ? root(c) : -1,
  };
}

/** Collect the entire seam footprint of each component on the detach side.
 * Damage at excluded seams is kept in the original facets and need not form closed loops. */
function selectLocalSeams(
  mesh: IndexedMesh, distances: Float64Array, region: CutRegion & { side: CutSide }, u: Vec3, v: Vec3,
  intersection: (a: number, b: number) => number, point: (id: number) => Vec3, matches?: SectionMatch[],
) {
  validateCutRegion(region);
  const side = region.side === 'negative' ? -1 : 1;
  const { indices, positions } = mesh;
  const { inside, component, root, parents } = surfaceComponents(indices, distances, side);
  const rims = new Map<number, { edges: Edges; valid: boolean }>();
  let coincident = false;
  const low: Vec3 = [Infinity, Infinity, Infinity], high: Vec3 = [-Infinity, -Infinity, -Infinity];
  function extendBounds(x: number, y: number, z: number): void {
    low[0] = Math.min(low[0], x); high[0] = Math.max(high[0], x);
    low[1] = Math.min(low[1], y); high[1] = Math.max(high[1], y);
    low[2] = Math.min(low[2], z); high[2] = Math.max(high[2], z);
  }
  function footprint(vertices: Iterable<number>): CutFootprint {
    const result: CutFootprint = [Infinity, Infinity, -Infinity, -Infinity];
    for (const vertex of vertices) {
      const position = point(vertex);
      const x = dot(position, u), y = dot(position, v);
      result[0] = Math.min(result[0], x); result[1] = Math.min(result[1], y);
      result[2] = Math.max(result[2], x); result[3] = Math.max(result[3], y);
    }
    return result;
  }
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    if (inside(a) && inside(b) && inside(c)) continue;
    const id = component(a, b, c);
    if (id < 0) {
      if (distances[a] === 0 && distances[b] === 0 && distances[c] === 0 &&
          cutFootprintScope(footprint([a, b, c]), region) !== 'outside') coincident = true;
      continue;
    }
    const polygon = clipTriangle([a, b, c], side, distances, intersection);
    for (const [from, to] of planeEdges(polygon, distances)) {
      let rim = rims.get(id);
      if (!rim) {
        rim = { edges: new Map(), valid: true };
        rims.set(id, rim);
      }
      if (!recordEdge(rim.edges, edgeKey(from, to), from, to)) rim.valid = false;
    }
  }
  const selected = new Set<number>(), seams = new Set<string>(), touchesPlane = new Set<number>();
  const picked = new Set<number>();
  const additional: MaterialSection[] = [];
  let partial = false;
  for (const [id, rim] of rims) {
    const boundary = [...rim.edges].filter(([, edge]) => !edge.paired);
    if (!boundary.length) continue;
    touchesPlane.add(id);
    const vertices = new Set(boundary.flatMap(([, { from, to }]) => [from, to]));
    const inPlane = (id: number): Vec2 => { const p = point(id); return [dot(p, u), dot(p, v)]; };
    if (matches) {
      let cap;
      try { cap = inspectContourCap(boundary.map(([, { from, to }]) => [inPlane(from), inPlane(to)]), matches); }
      catch (error) { throw new LocalSeamSelectionError(error instanceof Error ? error.message : seamError); }
      if (!cap) continue;
      for (const index of cap.matched) {
        if (picked.has(index)) throw new LocalSeamSelectionError(ambiguousSeam);
        picked.add(index);
      }
      additional.push(...cap.additional);
    } else {
      const scope = cutFootprintScope(footprint(vertices), region);
      partial ||= scope === 'partial';
      if (scope !== 'inside') continue;
    }
    if (!rim.valid) throw new LocalSeamSelectionError(seamError);
    selected.add(id);
    for (const [key] of boundary) seams.add(key);
    for (const vertex of vertices) extendBounds(...point(vertex));
  }
  if (!selected.size) throw new LocalSeamSelectionError(matches ? lostSection : partial ? partialCutSeam : coincident ? coincidentFace : noCutSeam);
  if (matches && picked.size !== matches.length) {
    throw new LocalSeamSelectionError('The picked seams do not bound a piece on this side. Choose a detach side or move the plane.');
  }

  // A closed cavity could be an independent shell entirely within the detached surface.
  // Decline that ambiguity instead of leaving a possible cavity behind with the other piece.
  for (let i = 0; i < parents.length; i++) {
    if (!parents[i] || !selected.has(root(i))) continue;
    extendBounds(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
  }
  for (let i = 0; i < parents.length; i++) {
    if (!parents[i] || touchesPlane.has(root(i))) continue;
    if (low.every((value, axis) => value <= positions[i * 3 + axis] && positions[i * 3 + axis] <= high[axis])) {
      throw new LocalSeamSelectionError('A separate shell may be enclosed by the local piece. Move the plane to include its seam or seal the mesh first.');
    }
  }
  const extent = high.reduce((volume, value, axis) => volume * (value - low[axis]), 1);
  return { side, partial, extent, seams, additional, detaches: (a: number, b: number, c: number) => selected.has(component(a, b, c)) };
}

/** Open pieces need not enclose a volume. Use their bounds to pick the smaller eligible side. */
function localSeams(mesh: IndexedMesh, distances: Float64Array, region: CutRegion, u: Vec3, v: Vec3,
  intersection: (a: number, b: number) => number, point: (id: number) => Vec3, matches?: SectionMatch[]) {
  validateCutRegion(region);
  if (region.side !== 'auto') return selectLocalSeams(mesh, distances, { ...region, side: region.side }, u, v, intersection, point, matches);
  const candidates = [];
  let failure: LocalSeamSelectionError | undefined;
  for (const side of ['positive', 'negative'] as const) {
    try {
      candidates.push(selectLocalSeams(mesh, distances, { ...region, side }, u, v, intersection, point, matches));
    } catch (error) {
      if (!(error instanceof LocalSeamSelectionError)) throw error;
      if (!failure || failure.message === noCutSeam || failure.message === lostSection) failure = error;
    }
  }
  if (!candidates.length) throw failure;
  return candidates.sort((a, b) => a.additional.length - b.additional.length || a.extent - b.extent)[0];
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
    if (!recordEdge(edges, edgeKey(a, b), a, b) ||
        !recordEdge(edges, edgeKey(b, c), b, c) ||
        !recordEdge(edges, edgeKey(c, a), c, a)) throw new Error(seamError);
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

/** Split an already cleaned, posed surface at a plane in world mm. A local region detaches
 * components with complete seams inside the rectangle. Existing defects can remain outside it. */
export function splitOpenSurface(
  kernel: ManifoldToplevel, mesh: IndexedMesh, plane: Plane,
): { halves: [IndexedMesh, IndexedMesh]; detached?: CutSide; partial?: boolean; seam: Float32Array } | null {
  const { positions, indices } = mesh;
  const { u, v, n } = planeFrame(plane);
  if (!Number.isFinite(plane.offset) || !n.every(Number.isFinite)) throw new Error('Set a valid cutting plane.');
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
    const key = edgeKey(a, b);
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
  const get = (id: number): Vec3 => {
    const array = id < distances.length ? positions : extra;
    const i = (id < distances.length ? id : id - distances.length) * 3;
    return [array[i], array[i + 1], array[i + 2]];
  };
  const matches = plane.region?.snap && trackedSections(mesh, { ...plane, region: plane.region }).matches;
  const local = plane.region && localSeams(mesh, distances, plane.region, u, v, intersection, get, matches);
  if (local?.additional.length) throw new ContourAttachmentError(plane, local.additional);
  const positive = new Half(Math.ceil(indices.length / 2)), negative = new Half(Math.ceil(indices.length / 2));
  const retained = local?.side === -1 ? positive : negative;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    const x = distances[a], y = distances[b], z = distances[c];
    if (local && !local.detaches(a, b, c)) {
      // Off-region triangles keep their exact source facets, including those crossed by the plane.
      if (!x || !y || !z) retained.addPolygon([a, b, c], distances, local.seams);
      else retained.push(a, b, c);
    } else if (x > 0 && y > 0 && z > 0) positive.push(a, b, c);
    else if (x < 0 && y < 0 && z < 0) negative.push(a, b, c);
    else {
      if (!x && !y && !z) throw new Error(coincidentFace);
      const face = [a, b, c];
      if (x > 0 || y > 0 || z > 0) positive.addPolygon(clipTriangle(face, 1, distances, intersection), distances, local?.seams);
      if (x < 0 || y < 0 || z < 0) negative.addPolygon(clipTriangle(face, -1, distances, intersection), distances, local?.seams);
    }
  }
  if (!positive.length || !negative.length) return null;
  const loops = cutLoops(positive.edges, negative.edges);
  // Distinct seam vertices must still be distinct after encoding the output STL.
  const encoded = new Set<string>();
  for (const loop of loops) for (const id of loop) {
    const key = get(id).map(Math.fround).join('/');
    if (encoded.has(key)) throw new SeamPrecisionError('The cut joins distinct seam points at STL precision. Try moving the plane slightly.');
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
  const halves = [positive, negative].map(({ indices, length }) =>
    ({ positions: combined, indices: indices.subarray(0, length) })) as [IndexedMesh, IndexedMesh];
  const seam = new Float32Array(loops.reduce((size, loop) => size + loop.length * 6, 0));
  let cursor = 0;
  for (const loop of loops) for (let i = 0; i < loop.length; i++) {
    seam.set(get(loop[i]), cursor);
    seam.set(get(loop[(i + 1) % loop.length]), cursor + 3);
    cursor += 6;
  }
  return { halves, seam, detached: local && (local.side < 0 ? 'negative' : 'positive'), partial: local?.partial };
}

/** Retry a representational collision on both sides of the requested plane. Real seam
 * openings and partial Local selections still use the regular topology checks. */
export function splitOpenWithPrecisionRetry(kernel: ManifoldToplevel, mesh: IndexedMesh, plane: Plane) {
  function attempt(candidate: Plane) {
    const pieces = splitOpenSurface(kernel, mesh, candidate);
    return pieces && { ...pieces, plane: candidate };
  }
  try {
    return attempt(plane);
  } catch (error) {
    if (!(error instanceof SeamPrecisionError)) throw error;
    let scale = Math.abs(plane.offset);
    for (const value of mesh.positions) scale = Math.max(scale, Math.abs(value));
    const step = Math.min(0.005, Math.max(0.00001, scale * 1e-6));
    for (const delta of [step, -step]) {
      const candidate = { ...plane, offset: plane.offset + delta };
      try {
        const split = attempt(candidate);
        if (split) return split;
      } catch (retry) {
        if (!(retry instanceof SeamPrecisionError) && !(retry instanceof LocalSeamSelectionError) &&
            !(retry instanceof Error && (retry.message === seamError || retry.message === coincidentFace))) throw retry;
      }
    }
    throw error;
  }
}
