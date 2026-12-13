import type { ManifoldToplevel, Vec2 } from 'manifold-3d';
import { ambiguousSeam, ContourAttachmentError, inspectContourCap, sectionEdges } from './contourSelection.ts';
import { lostSection, matchesSection, trackedSections } from './cutGuide.ts';
import type { SectionMatch } from './cutGuide.ts';
import { loopsFromEdges } from './cutOutline.ts';
import { CutPrecisionError, precisionCutPlanes } from './cutPrecision.ts';
import { materialSections, sectionBounds } from './cutSections.ts';
import type { MaterialSection } from './cutSections.ts';
import { localComponents } from './localConnections.ts';
import type { SeamConnection } from './localConnections.ts';
import { cutFootprintScope, dot, noCutSeam, partialCutSeam, planeFrame, validateCutRegion } from './plane.ts';
import type { CutFootprint } from './plane.ts';
import { facetNormal } from './stl.ts';
import type { CutRegion, CutSide, IndexedMesh, Plane, Vec3 } from './types.ts';

type Edge = { from: number; to: number; paired: boolean };
type Edges = Map<string, Edge>;
const seamError = 'The cut seam is open, crossed, or inconsistently wound. Move the plane away from damaged areas or seal the openings first.';
const coincidentFace = 'The plane overlaps an existing face. Nudge it slightly to cut a distinct seam.';
const enclosedShell = 'A separate shell may be enclosed by the local piece. Move the plane to include its seam or seal the mesh first.';
const precisionError = 'The cut would create a seam defect at STL precision. Move the plane slightly to try again.';
export class SurfaceCutError extends Error {}
export class CrossedCutSeamError extends SurfaceCutError {}
class LocalSeamSelectionError extends SurfaceCutError {}
export type SurfaceCutOptions = { closed?: boolean; reuseRoundedEndpoints?: boolean; checkPickedRims?: boolean };
type PolygonMeasure = (polygon: number[]) => number;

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

/** Test the rounded fan against the source face's outward normal. */
function positiveFan(polygon: number[], point: (id: number) => Vec3, normal: Vec3): boolean {
  const [x, y, z] = point(polygon[0]);
  for (let i = 1; i < polygon.length - 1; i++) {
    const [bx, by, bz] = point(polygon[i]), [cx, cy, cz] = point(polygon[i + 1]);
    const ux = bx - x, uy = by - y, uz = bz - z;
    const vx = cx - x, vy = cy - y, vz = cz - z;
    if (!(dot([uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], normal) > 0)) return false;
  }
  return true;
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
      if (!recordEdge(this.edges, key, a, b)) throw new SurfaceCutError(seamError);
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

/** Preserve source intersection IDs so the opposite rim can be matched exactly. */
function surfaceRims(mesh: IndexedMesh, distances: Float64Array, side: number, intersection: (a: number, b: number) => number,
  measure?: PolygonMeasure, onCoplanar?: (face: number[]) => void) {
  const { indices } = mesh;
  const components = surfaceComponents(indices, distances, side);
  const { inside, component } = components;
  const rims = new Map<number, { edges: Edges; valid: boolean }>();
  const volumes = measure && new Map<number, number>();
  let coplanar = false;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    const uncut = inside(a) && inside(b) && inside(c);
    if (uncut && !measure) continue;
    const id = component(a, b, c);
    if (id < 0) {
      if (distances[a] === 0 && distances[b] === 0 && distances[c] === 0) {
        coplanar = true;
        onCoplanar?.([a, b, c]);
      }
      continue;
    }
    const polygon = uncut ? [a, b, c] : clipTriangle([a, b, c], side, distances, intersection);
    if (measure) volumes!.set(id, (volumes!.get(id) ?? 0) + measure(polygon));
    if (uncut) continue;
    for (const [from, to] of planeEdges(polygon, distances)) {
      let rim = rims.get(id);
      if (!rim) { rim = { edges: new Map(), valid: true }; rims.set(id, rim); }
      if (!recordEdge(rim.edges, edgeKey(from, to), from, to)) rim.valid = false;
    }
  }
  return { ...components, rims, coplanar, volumes };
}

/** Collect the entire seam footprint of each component on the detach side.
 * Damage at excluded seams is kept in the original facets and need not form closed loops. */
function selectLocalSeams(
  mesh: IndexedMesh, distances: Float64Array, region: CutRegion & { side: CutSide }, u: Vec3, v: Vec3,
  intersection: (a: number, b: number) => number, point: (id: number) => Vec3, matches?: SectionMatch[], measure?: PolygonMeasure,
) {
  validateCutRegion(region);
  const side = region.side === 'negative' ? -1 : 1;
  const { positions } = mesh;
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
  const { component, root, parents, rims, volumes } = surfaceRims(mesh, distances, side, intersection, measure, (face) => {
    coincident ||= cutFootprintScope(footprint(face), region) !== 'outside';
  });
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
      throw new LocalSeamSelectionError(enclosedShell);
    }
  }
  const extent = volumes ? [...selected].reduce((volume, id) => volume + (volumes.get(id) ?? 0), 0)
    : high.reduce((volume, value, axis) => volume * (value - low[axis]), 1);
  return { side, partial, extent, seams, additional, detaches: (a: number, b: number, c: number) => selected.has(component(a, b, c)) };
}

/** Compare rebuilt volumes for solids and bounding extents for open surfaces. */
function localSeams(mesh: IndexedMesh, distances: Float64Array, region: CutRegion, u: Vec3, v: Vec3,
  intersection: (a: number, b: number) => number, point: (id: number) => Vec3, matches?: SectionMatch[], measure?: PolygonMeasure) {
  validateCutRegion(region);
  if (region.side !== 'auto') return selectLocalSeams(mesh, distances, { ...region, side: region.side }, u, v, intersection, point, matches);
  const candidates = [];
  let failure: LocalSeamSelectionError | undefined;
  for (const side of ['positive', 'negative'] as const) {
    try {
      candidates.push(selectLocalSeams(mesh, distances, { ...region, side }, u, v, intersection, point, matches, measure));
    } catch (error) {
      if (!(error instanceof LocalSeamSelectionError)) throw error;
      if (!failure || failure.message === noCutSeam || failure.message === lostSection) failure = error;
    }
  }
  if (!candidates.length) throw failure;
  return candidates.sort((a, b) => a.additional.length - b.additional.length || a.extent - b.extent)[0];
}

/** Rejoin source surface components across untouched sections. Shared cut
 * vertices provide the same seam connections as caps in the solid cutter. */
function rejoinSurface(mesh: IndexedMesh, distances: Float64Array, region: CutRegion, u: Vec3, v: Vec3,
  intersection: (a: number, b: number) => number, point: (id: number) => Vec3, matches?: SectionMatch[], measure?: PolygonMeasure) {
  const sides = [surfaceRims(mesh, distances, 1, intersection, measure), surfaceRims(mesh, distances, -1, intersection, measure)];
  // A face lying entirely in the candidate plane has no unique side component.
  if (sides.some(({ coplanar }) => coplanar)) return null;
  const boundaries = sides.map(({ rims }) => {
    const result = new Map<string, { id: number; edge: Edge; valid: boolean }>();
    for (const [id, { edges, valid }] of rims) for (const [key, edge] of edges) {
      if (!edge.paired) result.set(key, { id, edge, valid: valid && !result.has(key) });
    }
    return result;
  });
  type Link = SeamConnection & { key: string; points: [Vec2, Vec2]; valid: boolean; order: number };
  const links = new Map<string, Link>();
  const project = (id: number): Vec2 => { const position = point(id); return [dot(position, u), dot(position, v)]; };
  function projectedKey(a: Vec2, b: Vec2): string {
    const one = a.join('/'), two = b.join('/');
    return one < two ? one + ':' + two : two + ':' + one;
  }
  for (const [key, { id, edge, valid }] of boundaries[0]) {
    const opposite = boundaries[1].get(key);
    if (!opposite) continue;
    const points: [Vec2, Vec2] = [project(edge.from), project(edge.to)];
    const projected = projectedKey(...points);
    if (links.has(projected)) return null;
    links.set(projected, { positive: id, negative: opposite.id, selected: false, key, points,
      order: -1, valid: valid && opposite.valid && edge.from === opposite.edge.to });
  }
  const loops = loopsFromEdges([...links.values()].map(({ points }) => points));
  const picked = new Set<number>(), seams = new Set<string>();
  let partial = false;
  for (const section of materialSections(loops)) {
    const edges = sectionEdges(section);
    let order = 0;
    if (matches) {
      const approvals = matches.flatMap((match, i) => matchesSection(match, edges) ? [i] : []);
      if (!approvals.length) continue;
      if (approvals.length > 1 || picked.has(approvals[0])) return null;
      order = approvals[0];
      picked.add(order);
    } else {
      const scope = cutFootprintScope(sectionBounds(section[0]), region);
      partial ||= scope === 'partial';
      if (scope !== 'inside') continue;
    }
    for (const edge of edges) {
      const link = links.get(projectedKey(...edge))!;
      if (!link.valid) return null;
      link.selected = true;
      link.order = order;
      seams.add(link.key);
    }
  }
  if (matches && picked.size !== matches.length) return null;
  const groups = localComponents([...links.values()].sort((a, b) => a.order - b.order));
  if (!groups) return null;
  const bounds = groups.map(() => ({ low: [Infinity, Infinity, Infinity], high: [-Infinity, -Infinity, -Infinity] }));
  function extend(group: number, position: Vec3) {
    const { low, high } = bounds[group];
    for (let i = 0; i < 3; i++) { low[i] = Math.min(low[i], position[i]); high[i] = Math.max(high[i], position[i]); }
  }
  for (let id = 0; id < distances.length; id++) {
    const sign = distances[id];
    if (!sign) continue;
    const component = sides[Number(sign < 0)].root(id);
    for (const [group, ids] of groups.entries()) if (ids.has(component)) extend(group, point(id));
  }
  for (const link of links.values()) if (link.selected) {
    const { from, to } = boundaries[0].get(link.key)!.edge;
    for (let i = 0; i < 2; i++) { extend(i, point(from)); extend(i, point(to)); }
  }
  const extent = measure ? groups.map((ids) => [...ids].reduce((volume, id) =>
    volume + (sides[Number(distances[id] < 0)].volumes?.get(id) ?? 0), 0))
    : bounds.map(({ low, high }) => high.reduce((volume, end, i) => volume * (end - low[i]), 1));
  const index = region.side === 'auto' ? Number(extent[1] < extent[0]) : Number(region.side === 'negative');
  for (let id = 0; id < distances.length; id++) {
    if (!distances[id]) continue;
    const { rims, parents, root } = sides[Number(distances[id] < 0)];
    if (!parents[id] || rims.has(root(id))) continue;
    const { low, high } = bounds[index];
    if (point(id).every((value, axis) => low[axis] <= value && value <= high[axis])) {
      throw new LocalSeamSelectionError(enclosedShell);
    }
  }
  return { detached: index ? 'negative' as const : 'positive' as const, partial, seams,
    fragment: (side: number, a: number, b: number, c: number) => {
      const id = sides[side].component(a, b, c);
      return id < 0 ? undefined : groups[index].has(id) ? index : 1 - index;
    } };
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
      throw new SurfaceCutError(seamError);
    }
    next.set(edge.to, edge.from);
    incoming.add(edge.from);
  }
  if ([...positive.values()].filter((edge) => !edge.paired).length !== next.size) throw new SurfaceCutError(seamError);
  const loops: number[][] = [];
  while (next.size) {
    const start = next.keys().next().value!;
    const loop: number[] = [];
    let vertex = start;
    do {
      const after = next.get(vertex);
      if (after === undefined) throw new SurfaceCutError(seamError);
      loop.push(vertex);
      next.delete(vertex);
      vertex = after;
    } while (vertex !== start);
    if (loop.length < 3) throw new SurfaceCutError(seamError);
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
    if (a[0] === b[0] && a[1] === b[1]) throw new SurfaceCutError(seamError);
    return { a, b, left: Math.min(a[0], b[0]), right: Math.max(a[0], b[0]) };
  })).sort((a, b) => a.left - b.left);
  let comparisons = 0;
  for (let i = 0; i < segments.length; i++) {
    const { a, b, right } = segments[i];
    for (let j = i + 1; j < segments.length && segments[j].left <= right; j++) {
      if (++comparisons > 4_000_000) throw new SurfaceCutError('This cut seam is too complex to verify. Try a different plane or seal the mesh first.');
      const { a: c, b: d } = segments[j];
      if (a === d || b === c) {
        const shared = a === d ? a : b;
        const first = a === d ? b : a, second = a === d ? c : d;
        const sameDirection = (first[0] - shared[0]) * (second[0] - shared[0]) +
          (first[1] - shared[1]) * (second[1] - shared[1]) > 0;
        if (sameDirection && turn(first, shared, second) === 0) throw new CrossedCutSeamError(seamError);
        continue;
      }
      if (Math.max(Math.min(a[1], b[1]), Math.min(c[1], d[1])) > Math.min(Math.max(a[1], b[1]), Math.max(c[1], d[1]))) continue;
      if (turn(a, b, c) * turn(a, b, d) <= 0 && turn(c, d, a) * turn(c, d, b) <= 0) throw new CrossedCutSeamError(seamError);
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
  if (!(twiceArea > 0)) throw new SurfaceCutError(seamError);
  let covered = 0;
  const edges: Edges = new Map();
  const triangles = kernel.triangulate(contours).map(([i, j, k]): Vec3 => {
    const area = turn(points[i], points[j], points[k]);
    if (!(area > 0)) throw new SurfaceCutError(seamError);
    covered += area;
    const a = vertices[i], b = vertices[j], c = vertices[k];
    if (!recordEdge(edges, edgeKey(a, b), a, b) ||
        !recordEdge(edges, edgeKey(b, c), b, c) ||
        !recordEdge(edges, edgeKey(c, a), c, a)) throw new SurfaceCutError(seamError);
    return [a, b, c];
  });
  let boundary = vertices.length;
  for (const [key, edge] of edges) {
    const original = seam.get(key);
    if (original && !original.paired) {
      if (edge.paired || edge.from !== original.to) throw new SurfaceCutError(seamError);
      boundary--;
    } else if (!edge.paired) throw new SurfaceCutError(seamError);
  }
  if (boundary || Math.abs(covered - twiceArea) > twiceArea * 1e-7) throw new SurfaceCutError(seamError);
  return triangles;
}

/** In a rejoined output, different sections can face in opposite directions.
 * Validate and cap each material section with its own winding. */
function capRejoined(kernel: ManifoldToplevel, loops: number[][], point: (id: number) => Vec2, seam: Edges): Vec3[] {
  const contours = new Map(loops.map((loop) => [loop.map(point), loop]));
  const paths = [...contours.keys()];
  checkContours(paths);
  return materialSections(paths).flatMap((section) => {
    const rim = section[0];
    const sign = Math.sign(rim.reduce((sum, [ax, ay], i) => {
      const [bx, by] = rim[(i + 1) % rim.length];
      return sum + ax * by - bx * ay;
    }, 0));
    return capLoops(kernel, section.map((path) => contours.get(path)!), (id) => {
      const [x, y] = point(id);
      return [x, y * sign];
    }, seam);
  });
}

/** STL reimport welds identical XYZ. A new rim can hit an original vertex that was
 * outside the exact plane, even when the rounded rim itself has no duplicates. */
function checkRoundedSeam(loops: number[][], positions: Float32Array, distances: Float64Array,
  rounded: (id: number) => Vec3, n: Vec3, offset: number): void {
  const vertices = new Map<string, number>();
  let reach = 0;
  for (const loop of loops) for (const id of loop) {
    const point = rounded(id), key = point.join('/');
    if (vertices.has(key)) throw new CutPrecisionError(precisionError);
    vertices.set(key, id);
    reach = Math.max(reach, Math.abs(dot(point, n) - offset));
  }
  for (let id = 0; id < distances.length; id++) {
    if (Math.abs(distances[id]) > reach) continue;
    const i = id * 3;
    const index = vertices.get(`${positions[i]}/${positions[i + 1]}/${positions[i + 2]}`);
    if (index !== undefined && index !== id) throw new CutPrecisionError(precisionError);
  }
}

function cutPoint(positions: Float32Array, distances: Float64Array, a: number, b: number): Vec3 {
  const t = distances[a] / (distances[a] - distances[b]);
  const i = a * 3, j = b * 3;
  return [positions[i] + (positions[j] - positions[i]) * t,
    positions[i + 1] + (positions[j + 1] - positions[i + 1]) * t,
    positions[i + 2] + (positions[j + 2] - positions[i + 2]) * t];
}

/** Reuse a vertex only when the new intersection would serialize to exactly
 * that vertex. Classify it consistently on every incident face. */
function reuseRoundedEndpoints({ indices, positions }: IndexedMesh, distances: Float64Array): void {
  const onPlane = new Set<number>();
  for (let i = 0; i < indices.length; i += 3) for (let corner = 0; corner < 3; corner++) {
    const a = indices[i + corner], b = indices[i + (corner + 1) % 3];
    if (distances[a] * distances[b] >= 0) continue;
    const [x, y, z] = cutPoint(positions, distances, a, b).map(Math.fround);
    for (const id of [a, b]) if (x === positions[id * 3] && y === positions[id * 3 + 1] && z === positions[id * 3 + 2]) {
      onPlane.add(id);
    }
  }
  for (const id of onPlane) distances[id] = 0;
}

/** Caps contribute zero volume around a reference point on the cut plane. */
function fragmentMeasure(point: (id: number) => Vec3, origin: Vec3): PolygonMeasure {
  return (polygon) => {
    if (polygon.length < 3) return 0;
    const first = point(polygon[0]);
    const a = first[0] - origin[0], b = first[1] - origin[1], c = first[2] - origin[2];
    let previous = point(polygon[1]);
    let volume = 0;
    for (let i = 2; i < polygon.length; i++) {
      const next = point(polygon[i]);
      const x = previous[0] - origin[0], y = previous[1] - origin[1], z = previous[2] - origin[2];
      const u = next[0] - origin[0], v = next[1] - origin[1], w = next[2] - origin[2];
      volume += a * (y * w - z * v) + b * (z * u - x * w) + c * (x * v - y * u);
      previous = next;
    }
    return volume / 6;
  };
}

/** Split an already cleaned, posed surface at a plane in world mm. A local region detaches
 * components with complete seams inside the rectangle. Existing defects can remain outside it. */
export function splitOpenSurface(
  kernel: ManifoldToplevel, mesh: IndexedMesh, plane: Plane, options: SurfaceCutOptions = {},
): { halves: [IndexedMesh, IndexedMesh]; detached?: CutSide; partial?: boolean; seam: Float32Array; capTriangles: number } | null {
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
  if (options.reuseRoundedEndpoints) reuseRoundedEndpoints(mesh, distances);
  const extra: number[] = [];
  const crossing = new Map<string, number>();
  function intersection(a: number, b: number): number {
    const key = edgeKey(a, b);
    let id = crossing.get(key);
    if (id !== undefined) return id;
    id = distances.length + extra.length / 3;
    crossing.set(key, id);
    extra.push(...cutPoint(positions, distances, a, b));
    return id;
  }
  const get = (id: number): Vec3 => {
    const array = id < distances.length ? positions : extra;
    const i = (id < distances.length ? id : id - distances.length) * 3;
    return [array[i], array[i + 1], array[i + 2]];
  };
  const rounded = (id: number): Vec3 => get(id).map(Math.fround) as Vec3;
  const tracked = plane.region?.snap && trackedSections(mesh, { ...plane, region: plane.region });
  // Reject another crossed section before rebuilding both full surfaces during a retry.
  if (tracked && options.checkPickedRims) checkContours(tracked.sections.flat());
  const matches = tracked && tracked.matches;
  let local: ReturnType<typeof localSeams> | undefined;
  let rejoined: ReturnType<typeof rejoinSurface> = null;
  if (plane.region) {
    const region = plane.region;
    const measure = options.closed && region.side === 'auto' ?
      fragmentMeasure(get, n.map((value) => value * plane.offset) as Vec3) : undefined;
    let failure: LocalSeamSelectionError | undefined;
    try { local = localSeams(mesh, distances, region, u, v, intersection, get, matches, measure); }
    catch (error) {
      if (!(error instanceof LocalSeamSelectionError) || error.message === enclosedShell) throw error;
      failure = error;
    }
    // A partially covered component can carry an enclosed seam on its other
    // side. Inspect the individual rims before accepting the one-side split.
    if (local?.additional.length || local?.partial || failure && (matches || failure.message === partialCutSeam)) {
      const connected = rejoinSurface(mesh, distances, region, u, v, intersection, get, matches, measure);
      // Keep the direct result when rejoining finds the same or fewer seams.
      // A nearby damaged rim may be missing from the paired-loop trace.
      if (!local || local.additional.length || connected && connected.seams.size > local.seams.size &&
          [...local.seams].every((edge) => connected.seams.has(edge))) rejoined = connected;
    }
    if (!rejoined && failure) throw failure;
    if (!rejoined && local?.additional.length) throw new ContourAttachmentError(plane, local.additional);
  }
  const positive = new Half(Math.ceil(indices.length / 2)), negative = new Half(Math.ceil(indices.length / 2));
  const output = [positive, negative];
  const retained = local?.side === -1 ? positive : negative;
  function addClipped(half: Half, face: [number, number, number], side: number, seams?: Set<string>): void {
    const polygon = clipTriangle(face, side, distances, intersection);
    if (polygon.some((id) => id >= distances.length)) {
      const normal = facetNormal(positions, face[0] * 3, face[1] * 3, face[2] * 3);
      if (!positiveFan(polygon, rounded, normal)) {
        // A clipped quad can use its other diagonal without changing the rim.
        if (polygon.length !== 4) throw new CutPrecisionError(precisionError);
        polygon.push(polygon.shift()!);
        if (!positiveFan(polygon, rounded, normal)) throw new CutPrecisionError(precisionError);
      }
    }
    half.addPolygon(polygon, distances, seams);
  }
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    const x = distances[a], y = distances[b], z = distances[c];
    if (rejoined) {
      const above = rejoined.fragment(0, a, b, c), below = rejoined.fragment(1, a, b, c);
      if (above !== undefined && below !== undefined && above !== below) {
        addClipped(output[above], [a, b, c], 1, rejoined.seams);
        addClipped(output[below], [a, b, c], -1, rejoined.seams);
      } else {
        const half = output[(above ?? below)!];
        if (!x || !y || !z) half.addPolygon([a, b, c], distances, rejoined.seams);
        else half.push(a, b, c);
      }
    } else if (local && !local.detaches(a, b, c)) {
      // Off-region triangles keep their exact source facets, including those crossed by the plane.
      if (!x || !y || !z) retained.addPolygon([a, b, c], distances, local.seams);
      else retained.push(a, b, c);
    } else if (x > 0 && y > 0 && z > 0) positive.push(a, b, c);
    else if (x < 0 && y < 0 && z < 0) negative.push(a, b, c);
    else {
      if (!x && !y && !z) throw new SurfaceCutError(coincidentFace);
      if (x > 0 || y > 0 || z > 0) addClipped(positive, [a, b, c], 1, local?.seams);
      if (x < 0 || y < 0 || z < 0) addClipped(negative, [a, b, c], -1, local?.seams);
    }
  }
  if (!positive.length || !negative.length) return null;
  const loops = cutLoops(positive.edges, negative.edges);
  let capTriangles = 0;
  if (loops.length) {
    checkRoundedSeam(loops, positions, distances, rounded, n, plane.offset);
    const origin = get(loops[0][0]);
    // Y's preset U/V pair is left-handed. The negative cap must face +N.
    const direction = plane.axis === 'Y' ? -1 : 1;
    const project = ([x, y, z]: Vec3): Vec2 => {
      const p: Vec3 = [x - origin[0], y - origin[1], z - origin[2]];
      return [dot(p, u), direction * dot(p, v)];
    };
    const cap = rejoined ? capRejoined : capLoops;
    const precise = (id: number) => project(get(id));
    checkContours(loops.map((loop) => loop.map(precise)));
    let triangles;
    try {
      triangles = cap(kernel, loops, (id) => project(rounded(id)), negative.edges);
    } catch (error) {
      if (!(error instanceof Error) || error.message !== seamError) throw error;
      // Recovery applies only when the exact topology could be capped.
      cap(kernel, loops, precise, negative.edges);
      throw new CutPrecisionError(precisionError);
    }
    // Both halves end with exactly this many new faces, also after STL welding.
    capTriangles = triangles.length;
    for (const [a, b, c] of triangles) {
      negative.push(a, b, c);
      positive.push(a, c, b);
    }
  } else if (plane.region) {
    throw new SurfaceCutError(noCutSeam);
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
  return { halves, seam, capTriangles, detached: rejoined?.detached ?? (local && (local.side < 0 ? 'negative' : 'positive')),
    partial: rejoined?.partial ?? local?.partial };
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
    if (!(error instanceof CutPrecisionError)) throw error;
    let scale = Math.abs(plane.offset);
    for (const value of mesh.positions) scale = Math.max(scale, Math.abs(value));
    for (const candidate of precisionCutPlanes(plane, scale)) {
      try {
        const split = attempt(candidate);
        if (split) return split;
      } catch (retry) {
        if (!(retry instanceof CutPrecisionError) && !(retry instanceof LocalSeamSelectionError) &&
            !(retry instanceof Error && (retry.message === seamError || retry.message === coincidentFace))) throw retry;
      }
    }
    throw error;
  }
}
