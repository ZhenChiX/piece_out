import { contains, materialSections, sectionAnchor, sectionBounds } from './cutSections.ts';
import type { MaterialSection } from './cutSections.ts';
import { dot, planeFrame } from './plane.ts';
import type { CutRegion, IndexedMesh, Plane, SeamAnchor, Vec2, Vec3 } from './types.ts';

type Node = { point: Vec2; neighbors: Set<Node> };
type Boundary = { loop?: Vec2[]; edges: [Vec2, Vec2][] };
export type SectionMatch = { probes: Vec2[]; epsilon: number };
export const lostSection = 'The picked seam ends here or has an opening. Move the plane back or pick another seam.';

/** Squared distance between a stroke hit and a section edge in cutter-plane millimeters. */
export function distanceToSegment([x, y]: Vec2, [ax, ay]: Vec2, [bx, by]: Vec2): number {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2;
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

/** Sample the outside rim at three points, independently of cap triangulation. */
export function sectionMatch(loop: Vec2[], epsilon: number): SectionMatch {
  const probes = [0, 1 / 3, 2 / 3].map((fraction): Vec2 => {
    const i = Math.floor(loop.length * fraction);
    const [ax, ay] = loop[i], [bx, by] = loop[(i + 1) % loop.length];
    return [(ax + bx) / 2, (ay + by) / 2];
  });
  return { probes, epsilon };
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

/** Trace one cross-section per draft, shared by all selected landmarks. */
function traceBoundaries(mesh: IndexedMesh, plane: Plane, triangles?: number[]): Boundary[] {
  const { n, u, v } = planeFrame(plane);
  const distances = sectionDistances(mesh, plane, n, triangles);
  const nodes = sectionGraph(mesh, distances, u, v, triangles);
  const boundaries: Boundary[] = [];
  const visited = new Set<Node>();
  for (const seed of nodes.values()) {
    if (visited.has(seed) || !seed.neighbors.size) continue;
    const component = [seed];
    visited.add(seed);
    for (let i = 0; i < component.length; i++) {
      for (const neighbor of component[i].neighbors) {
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
    const edges: [Vec2, Vec2][] = valid ? loop.map((point, i) => [point, loop[(i + 1) % loop.length]])
      : component.flatMap((node) => [...node.neighbors].map((neighbor): [Vec2, Vec2] => [node.point, neighbor.point]));
    boundaries.push({ loop: valid ? loop : undefined, edges });
  }
  return boundaries;
}

/** A tracked cut stays near its picked landmark. A nearer broken rim is an error. */
function nearestLoop(boundaries: Boundary[], stroke: Vec2[], reach: number, tracking: boolean, edgeOnly = false): Vec2[] {
  // Mean distance avoids snapping to a different seam that grazes only one endpoint.
  let best = Infinity, nearest: Vec2[] | undefined;
  for (const { edges, loop } of boundaries) {
    const proximity = stroke.map(() => Infinity);
    for (const [a, b] of edges) for (let j = 0; j < stroke.length; j++) {
      proximity[j] = Math.min(proximity[j], distanceToSegment(stroke[j], a, b));
    }
    const covered = !edgeOnly && (tracking || stroke.length === 1) && loop && contains(stroke[0], loop);
    const distance = proximity.reduce((sum, d) => sum + d, 0) / stroke.length;
    // Prefer a section that still contains the picked landmark. Use edge distance
    // to resolve nested loops and preserve the nearest open seam as a failure.
    const score = covered ? -1 / (1 + distance) : distance;
    if (score < best) { best = score; nearest = loop; }
  }
  if (best > reach * reach) throw new Error(tracking ? lostSection : 'No cut contour was found near the stroke. Draw across the part or place the plane manually.');
  if (!nearest) throw new Error(tracking ? lostSection : 'The stroke found an open seam. Draw away from the opening or repair the mesh first.');
  return nearest;
}

/** Fit a legacy rectangle, pick a seam, or collect the sections touched by a drawn line.
 * Stroke hits come from visible source triangles on the camera's cut plane. */
export function suggestCutRegion(mesh: IndexedMesh, plane: Plane, hits: (Vec3 | null)[],
  side: CutRegion['side'] = plane.region?.side ?? 'auto', contour?: 'stroke' | 'pick' | 'add'): CutRegion {
  const { u, v } = planeFrame(plane);
  const samples = hits.map((point): Vec2 | null => point && [dot(point, u), dot(point, v)]);
  const stroke = samples.filter((point): point is Vec2 => point !== null);
  const from = stroke[0], to = stroke[stroke.length - 1];
  if (!from || !to) throw new Error('Draw across a visible area of the selected part.');
  const reach = stroke.length === 1 && plane.region
    ? Math.max(0.5, Math.min(6, Math.min(plane.region.width, plane.region.height) * 0.35))
    : Math.max(0.5, Math.hypot(to[0] - from[0], to[1] - from[1]) / 2);
  const boundaries = traceBoundaries(mesh, plane);
  if (contour === 'stroke') {
    // Test each actual hit against the rims. The gap between hits can cross
    // background or an occluded branch and adds no evidence for selecting it.
    const tolerance = Math.max(0.015, ...stroke.map((point) => Math.max(...point.map(Math.abs)) * 2e-6));
    const sections = sectionGroups(boundaries);
    const alongStroke = samples.map((point) => {
      if (!point) return null;
      const rim = nearestLoop(boundaries, [point], tolerance, false, true);
      return sections.find((section) => section.includes(rim))!;
    });
    return regionOfSections(plane, strokeSections(alongStroke), side, true);
  }
  const loop = nearestLoop(boundaries, stroke, reach, false);
  const section = contour ? sectionGroups(boundaries).find((group) => group.includes(loop))! : [loop];
  const { region } = plane;
  if (contour === 'add' && region?.snap) {
    const { snap } = region;
    const existing = snap.additional ?? [];
    if ([snap, ...existing].some((pick) => section.includes(trackedRim(boundaries, u, v, pick)))) {
      throw new Error('That seam is already picked. Click another branch.');
    }
    return { ...region, snap: { ...snap, additional: [...existing, sectionAnchor(plane, section)] } };
  }
  return regionOfSections(plane, [section], side, Boolean(contour));
}

/** A short inset of a much smaller section between hits on the same larger
 * section is usually relief on that limb. A background gap breaks the run. */
function strokeSections(samples: (MaterialSection | null)[]): MaterialSection[] {
  const unique = new Set(samples.filter((section): section is MaterialSection => section !== null));
  function envelopeArea(section: MaterialSection) {
    const [left, bottom, right, top] = sectionBounds(section[0]);
    return (right - left) * (top - bottom);
  }
  return [...unique].filter((section) => {
    const first = samples.indexOf(section), last = samples.lastIndexOf(section);
    const neighbor = samples[first - 1];
    return !neighbor || neighbor !== samples[last + 1] ||
      !samples.slice(first, last + 1).every((sample) => sample === section) ||
      envelopeArea(section) >= envelopeArea(neighbor) * 0.15;
  });
}

function regionOfSections(plane: Plane, sections: MaterialSection[], side: CutRegion['side'], snap: boolean): CutRegion {
  const bounds = sections.map(([outer]) => sectionBounds(outer));
  const left = Math.min(...bounds.map(([u]) => u)), bottom = Math.min(...bounds.map(([, v]) => v));
  const right = Math.max(...bounds.map((range) => range[2])), top = Math.max(...bounds.map((range) => range[3]));
  const [first, ...additional] = sections.map((section) => sectionAnchor(plane, section));
  return { u: (left + right) / 2, v: (bottom + top) / 2,
    width: Math.max(0.001, (right - left) * 1.06), height: Math.max(0.001, (top - bottom) * 1.06),
    side, snap: snap ? { ...first, additional: additional.length ? additional : undefined } : undefined };
}

function sectionGroups(boundaries: Boundary[]): MaterialSection[] {
  return materialSections(boundaries.flatMap(({ loop }) => loop ? [loop] : []));
}

function trackedRim(boundaries: Boundary[], u: Vec3, v: Vec3, { anchor, reach }: SeamAnchor): Vec2[] {
  if (!anchor.every(Number.isFinite) || !(reach > 0 && reach <= 1)) throw new Error('Pick a valid Local seam.');
  return nearestLoop(boundaries, [[dot(anchor, u), dot(anchor, v)]], reach, true);
}

/** The moving outline can pass sorted candidate triangle IDs from a spatial index.
 * Candidates must include every face touching the plane in posed world millimeters. */
export function trackedSections(mesh: IndexedMesh, plane: Plane & { region: CutRegion }, triangles?: number[]): {
  sections: MaterialSection[]; matches: SectionMatch[];
} {
  const snap = plane.region.snap;
  if (!snap) throw new Error('Pick a valid Local seam.');
  const boundaries = traceBoundaries(mesh, plane, triangles);
  const groups = sectionGroups(boundaries);
  const { u, v } = planeFrame(plane);
  const sections: MaterialSection[] = [];
  const matches = [snap, ...(snap.additional ?? [])].map((pick) => {
    const rim = trackedRim(boundaries, u, v, pick);
    const section = groups.find((group) => group.includes(rim))!;
    if (sections.includes(section)) throw new Error('Picked seams meet at this plane. Move the plane or remove an added seam.');
    sections.push(section);
    const epsilon = Math.max(0.0003, Math.max(Math.abs(plane.offset), ...pick.anchor.map(Math.abs)) * 1.2e-6);
    return sectionMatch(section[0], epsilon);
  });
  return { sections, matches };
}

/** Offer a small change of offset along the same normal. The full preview still
 * verifies whether the nearby contour yields two valid pieces. */
export function findNearbySection(mesh: IndexedMesh, plane: Plane & { region: CutRegion }): Plane {
  const unit = Math.max(0.02, Math.min(0.25, Math.min(plane.region.height, plane.region.width) * 0.02));
  for (const distance of [unit, 3 * unit, 8 * unit]) {
    for (const direction of [1, -1]) {
      const candidate = { ...plane, offset: plane.offset + distance * direction };
      try {
        trackedSections(mesh, candidate);
        return candidate;
      } catch (error) {
        if (!(error instanceof Error) || error.message !== lostSection) throw error;
      }
    }
  }
  throw new Error('No closed contour nearby. Move the plane farther or pick another seam.');
}
