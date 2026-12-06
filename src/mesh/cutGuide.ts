import { dot, planeFrame, pointOnPlane } from './plane.ts';
import type { CutRegion, IndexedMesh, Plane, Vec2, Vec3 } from './types.ts';

type Node = { point: Vec2; neighbors: Set<Node> };
export type SectionMatch = { probes: Vec2[]; epsilon: number };
export const lostSection = 'The picked seam ends here or has an opening. Move the plane back or pick another seam.';

/** Squared distance between a stroke hit and a section edge in cutter-plane millimeters. */
export function distanceToSegment([x, y]: Vec2, [ax, ay]: Vec2, [bx, by]: Vec2): number {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2;
}

/** A parity ray works for concave sections and for a set of nested boundaries. */
export function crossesRay([x, y]: Vec2, [ax, ay]: Vec2, [bx, by]: Vec2): boolean {
  return (ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay);
}

function contains(point: Vec2, loop: Vec2[]): boolean {
  let inside = false;
  for (let i = 0; i < loop.length; i++) if (crossesRay(point, loop[i], loop[(i + 1) % loop.length])) inside = !inside;
  return inside;
}

/** Require several points from the same picked loop to match the new cap boundary.
 * This also works when the kernel removes collinear vertices from the cap. */
export function matchesSection({ probes, epsilon }: SectionMatch, edges: Iterable<[Vec2, Vec2]>): boolean {
  const found = probes.map(() => false);
  let remaining = probes.length;
  for (const [from, to] of edges) {
    for (let i = 0; i < probes.length; i++) {
      if (!found[i] && distanceToSegment(probes[i], from, to) <= epsilon * epsilon) {
        found[i] = true;
        remaining--;
      }
    }
    if (!remaining) return true;
  }
  return false;
}

function sectionDistances({ positions, indices }: IndexedMesh, plane: Plane, n: Vec3, triangles?: number[]): Float64Array {
  if (!Number.isFinite(plane.offset) || !n.every(Number.isFinite)) throw new Error('Draw a valid cut line.');
  const distances = new Float64Array(positions.length / 3);
  function measure(i: number): void {
    const x = positions[i] * n[0], y = positions[i + 1] * n[1], z = positions[i + 2] * n[2];
    const distance = x + y + z - plane.offset;
    const rounding = (Math.abs(x) + Math.abs(y) + Math.abs(z) + Math.abs(plane.offset)) * 8 * Number.EPSILON;
    distances[i / 3] = Math.abs(distance) <= rounding ? 0 : distance;
  }
  if (triangles) {
    for (const triangle of triangles) for (let corner = 0; corner < 3; corner++) {
      measure(indices[triangle * 3 + corner] * 3);
    }
  } else {
    for (let i = 0; i < positions.length; i += 3) measure(i);
  }
  return distances;
}

/** Connect each intersected face's endpoints into contours in the plane's U/V frame. */
function sectionGraph({ positions, indices }: IndexedMesh, distances: Float64Array, u: Vec3, v: Vec3,
  triangles?: number[]): Map<string | number, Node> {
  const nodes = new Map<string | number, Node>();
  function sectionNode(a: number, b: number): Node {
    const vertex = distances[a] === 0 ? a : distances[b] === 0 ? b : null;
    const key = vertex ?? (a < b ? `${a}/${b}` : `${b}/${a}`);
    let node = nodes.get(key);
    if (!node) {
      const t = vertex === null ? distances[a] / (distances[a] - distances[b]) : Number(vertex === b);
      const p = [0, 1, 2].map((axis) => positions[a * 3 + axis] + (positions[b * 3 + axis] - positions[a * 3 + axis]) * t) as Vec3;
      node = { point: [dot(p, u), dot(p, v)], neighbors: new Set() };
      nodes.set(key, node);
    }
    return node;
  }
  const count = triangles?.length ?? indices.length / 3;
  for (let triangle = 0; triangle < count; triangle++) {
    const i = (triangles ? triangles[triangle] : triangle) * 3;
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    const x = distances[a], y = distances[b], z = distances[c];
    if (x > 0 && y > 0 && z > 0 || x < 0 && y < 0 && z < 0 || x === 0 && y === 0 && z === 0) continue;
    const face = [a, b, c];
    const segment = new Set<Node>();
    for (let j = 0; j < 3; j++) {
      const from = face[j], to = face[(j + 1) % 3];
      if (distances[from] === 0) segment.add(sectionNode(from, from));
      else if (distances[from] * distances[to] < 0) segment.add(sectionNode(from, to));
    }
    if (segment.size !== 2) continue;
    const [p, q] = segment;
    p.neighbors.add(q);
    q.neighbors.add(p);
  }
  return nodes;
}

/** Keep the drawn plane unbounded. Open-mesh Global needs every intersected contour closed. */
export function suggestGlobalCut(mesh: IndexedMesh, plane: Plane, surfaceCut: boolean): Plane {
  const { n, u, v } = planeFrame(plane);
  const distances = sectionDistances(mesh, plane, n);
  if (!distances.some((distance) => distance > 0) || !distances.some((distance) => distance < 0)) {
    throw new Error('The drawn plane touches the outside of the model. Draw across its interior.');
  }
  if (surfaceCut) {
    const nodes = sectionGraph(mesh, distances, u, v);
    if (!nodes.size || Array.from(nodes.values()).some(({ neighbors }) => neighbors.size !== 2)) {
      throw new Error('The Global plane meets an open seam. Draw away from the opening, use Local for an intact seam, or repair the mesh.');
    }
  }
  return { ...plane, region: undefined };
}

/** Trace one connected intersection in the cutter's U/V frame from posed world mm.
 * A tracked section must still cover the landmark or approach it within local slack. */
function nearestLoop(mesh: IndexedMesh, plane: Plane, hits: Vec3[], tracking: boolean, triangles?: number[]): Vec2[] {
  const { n, u, v } = planeFrame(plane);
  const distances = sectionDistances(mesh, plane, n, triangles);
  const nodes = sectionGraph(mesh, distances, u, v, triangles);
  const stroke = hits.map((point): Vec2 => [dot(point, u), dot(point, v)]);
  const from = stroke[0], to = stroke[stroke.length - 1];
  if (!from || !to) throw new Error('Draw across a visible area of the selected part.');
  const reach = tracking ? plane.region!.snap!.reach : stroke.length === 1 && plane.region
    ? Math.max(0.5, Math.min(6, Math.min(plane.region.width, plane.region.height) * 0.35))
    : Math.max(0.5, Math.hypot(to[0] - from[0], to[1] - from[1]) / 2);
  // Mean distance avoids snapping to a different seam that grazes only one endpoint.
  let best = Infinity, nearest: Vec2[] = [], open = false;
  const visited = new Set<Node>();
  for (const seed of nodes.values()) {
    if (visited.has(seed) || !seed.neighbors.size) continue;
    const component = [seed];
    const proximity = stroke.map(() => Infinity);
    visited.add(seed);
    for (let i = 0; i < component.length; i++) {
      const node = component[i];
      for (const neighbor of node.neighbors) {
        for (let j = 0; j < stroke.length; j++) {
          proximity[j] = Math.min(proximity[j], distanceToSegment(stroke[j], node.point, neighbor.point));
        }
        if (!visited.has(neighbor)) { visited.add(neighbor); component.push(neighbor); }
      }
    }
    const valid = component.length >= 3 && component.every(({ neighbors }) => neighbors.size === 2);
    const loop: Vec2[] = [];
    if (valid) {
      let previous: Node | undefined, current = seed;
      do {
        loop.push(current.point);
        const next = [...current.neighbors].find((neighbor) => neighbor !== previous)!;
        previous = current;
        current = next;
      } while (current !== seed);
    }
    const covered = (tracking || stroke.length === 1) && valid && contains(from, loop);
    const distance = proximity.reduce((sum, d) => sum + d, 0) / stroke.length;
    // Prefer a section that still contains the picked landmark. Use edge distance
    // to resolve nested loops and preserve the nearest open seam as a failure.
    const score = covered ? -1 / (1 + distance) : distance;
    if (score < best) { best = score; nearest = loop; open = !valid; }
  }
  if (best > reach * reach) throw new Error(tracking ? lostSection : 'No cut contour was found near the stroke. Draw across the part or place the plane manually.');
  if (open) throw new Error(tracking ? lostSection : 'The stroke found an open seam. Draw away from the opening or repair the mesh first.');
  return nearest;
}

/** Fit either a manual rectangle or a tracked landmark to a visible stroke on a posed mesh. */
export function suggestCutRegion(mesh: IndexedMesh, plane: Plane, hits: Vec3[],
  side: CutRegion['side'] = plane.region?.side ?? 'auto', snap = false): CutRegion {
  const loop = nearestLoop(mesh, plane, hits, false);
  let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
  for (const [x, y] of loop) {
    left = Math.min(left, x); right = Math.max(right, x);
    bottom = Math.min(bottom, y); top = Math.max(top, y);
  }
  const region: CutRegion = { u: (left + right) / 2, v: (bottom + top) / 2,
    width: Math.max(0.001, (right - left) * 1.06), height: Math.max(0.001, (top - bottom) * 1.06), side };
  if (snap) {
    const center: Vec2 = [region.u, region.v];
    // Find an interior landmark near the bounds center even on a concave section.
    const y = center[1] + (top - bottom) * 0.0001;
    const span: number[] = [];
    for (let i = 0; i < loop.length; i++) {
      const [ax, ay] = loop[i], [bx, by] = loop[(i + 1) % loop.length];
      if ((ay > y) !== (by > y)) span.push(ax + (bx - ax) * (y - ay) / (by - ay));
    }
    span.sort((a, b) => a - b);
    let widest = 0, anchor = contains(center, loop) ? center : loop[0];
    if (anchor !== center) for (let i = 0; i + 1 < span.length; i += 2) {
      if (span[i + 1] - span[i] <= widest) continue;
      widest = span[i + 1] - span[i];
      anchor = [(span[i] + span[i + 1]) / 2, y];
    }
    region.snap = { anchor: pointOnPlane(planeFrame(plane), anchor, plane.offset),
      reach: Math.max(0.04, Math.min(0.6, Math.min(region.width, region.height) * 0.12)) };
  }
  return region;
}

/** The moving outline can pass sorted candidate triangle IDs from a spatial index.
 * Candidates must include every face touching the plane in posed world millimeters. */
export function trackedSection(mesh: IndexedMesh, plane: Plane & { region: CutRegion }, triangles?: number[]): { loop: Vec2[]; match: SectionMatch } {
  const snap = plane.region.snap;
  if (!snap || !snap.anchor.every(Number.isFinite) || !(snap.reach > 0 && snap.reach <= 1)) throw new Error('Pick a valid Local seam.');
  const loop = nearestLoop(mesh, plane, [snap.anchor], true, triangles);
  const probes = [0, 1 / 3, 2 / 3].map((fraction): Vec2 => {
    const i = Math.floor(loop.length * fraction);
    const [ax, ay] = loop[i], [bx, by] = loop[(i + 1) % loop.length];
    return [(ax + bx) / 2, (ay + by) / 2];
  });
  const epsilon = Math.max(0.0003, Math.max(Math.abs(plane.offset), ...snap.anchor.map(Math.abs)) * 1.2e-6);
  return { loop, match: { probes, epsilon } };
}

/** Offer a small change of offset along the same normal. The full preview still
 * verifies whether the nearby contour yields two valid pieces. */
export function findNearbySection(mesh: IndexedMesh, plane: Plane & { region: CutRegion }): Plane {
  const unit = Math.max(0.02, Math.min(0.25, Math.min(plane.region.height, plane.region.width) * 0.02));
  for (const distance of [unit, 3 * unit, 8 * unit]) {
    for (const direction of [1, -1]) {
      const candidate = { ...plane, offset: plane.offset + distance * direction };
      try {
        trackedSection(mesh, candidate);
        return candidate;
      } catch (error) {
        if (!(error instanceof Error) || error.message !== lostSection) throw error;
      }
    }
  }
  throw new Error('No closed contour nearby. Move the plane farther or pick another seam.');
}
