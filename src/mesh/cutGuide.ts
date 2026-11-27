import { dot, planeFrame } from './plane.ts';
import type { CutRegion, IndexedMesh, Plane, Vec3 } from './types.ts';

type Point = [number, number];
type Node = { point: Point; neighbors: Set<Node> };

/** Squared distance between a stroke hit and a section edge in cutter-plane millimeters. */
function distanceToSegment([x, y]: Point, [ax, ay]: Point, [bx, by]: Point): number {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2;
}

/** Fit a Local rectangle around the closest closed cross-section to the visible stroke hits.
 * All vertices and stroke samples are posed in world millimeters. The cut worker still
 * checks component connectivity, winding, intersections, and both cap boundaries. */
export function suggestCutRegion(mesh: IndexedMesh, plane: Plane, hits: Vec3[]): CutRegion {
  const { positions, indices } = mesh;
  const { n, u, v } = planeFrame(plane);
  const distances = new Float64Array(positions.length / 3);
  for (let i = 0; i < positions.length; i += 3) {
    distances[i / 3] = positions[i] * n[0] + positions[i + 1] * n[1] + positions[i + 2] * n[2] - plane.offset;
  }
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
  for (let i = 0; i < indices.length; i += 3) {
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
  const stroke = hits.map((point): Point => [dot(point, u), dot(point, v)]);
  const from = stroke[0], to = stroke[stroke.length - 1];
  if (!from || !to) throw new Error('Draw across a visible area of the selected part.');
  const reach = Math.max(0.5, Math.hypot(to[0] - from[0], to[1] - from[1]) / 2);
  // Mean distance avoids snapping to a different seam that grazes only one endpoint.
  let best = Infinity, nearest: Node[] = [];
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
    const score = proximity.reduce((sum, d) => sum + d, 0) / stroke.length;
    if (score < best) { best = score; nearest = component; }
  }
  if (best > reach * reach) throw new Error('No cut contour was found near the stroke. Draw across the part or place the plane manually.');
  if (nearest.length < 3 || nearest.some(({ neighbors }) => neighbors.size !== 2)) {
    throw new Error('The stroke found an open seam. Draw away from the opening or repair the mesh first.');
  }
  let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
  for (const { point: [x, y] } of nearest) {
    left = Math.min(left, x); right = Math.max(right, x);
    bottom = Math.min(bottom, y); top = Math.max(top, y);
  }
  return { u: (left + right) / 2, v: (bottom + top) / 2,
    width: Math.max(0.001, (right - left) * 1.06), height: Math.max(0.001, (top - bottom) * 1.06),
    side: plane.region?.side ?? 'positive' };
}
