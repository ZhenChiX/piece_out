import type { ManifoldToplevel } from 'manifold-3d';
import { projectedSeam } from './cutFaces.ts';
import { planeFrame, pointOnPlane } from './plane.ts';
import type { CutOutline, Plane, Vec2 } from './types.ts';

export const outlineMargin = { min: 0.05, max: 20, step: 0.05 };

/** Recover ordered loops from the finished cap perimeter, including every hole and
 * disconnected seam belonging to the selected component. Coordinates are U/V mm. */
export function seamLoops(seam: Float32Array, plane: Plane): Vec2[][] {
  return loopsFromEdges(projectedSeam(seam, planeFrame(plane)));
}

/** Assemble complete rims from plane-space segments with shared endpoints. */
export function loopsFromEdges(edges: Iterable<[Vec2, Vec2]>): Vec2[][] {
  type Node = { point: Vec2; edges: Set<Node> };
  const nodes = new Map<string, Node>();
  function get(point: Vec2): Node {
    const key = point.join('/');
    let node = nodes.get(key);
    if (!node) { node = { point, edges: new Set() }; nodes.set(key, node); }
    return node;
  }
  for (const [a, b] of edges) {
    const first = get(a), second = get(b);
    if (first === second) continue;
    first.edges.add(second);
    second.edges.add(first);
  }
  const loops: Vec2[][] = [], visited = new Set<Node>();
  for (const seed of nodes.values()) {
    if (visited.has(seed)) continue;
    let current: Node | undefined = seed, previous: Node | undefined;
    const loop: Vec2[] = [];
    while (current && current.edges.size === 2 && !visited.has(current)) {
      loop.push(current.point);
      visited.add(current);
      const next: Node | undefined = [...current.edges].find((node) => node !== previous);
      previous = current;
      current = next;
    }
    if (current === seed && loop.length >= 3) loops.push(loop);
  }
  return loops;
}

/** Convert a closed U/V path into world-space line segments in millimeters. */
export function outlineSegments(plane: Plane, paths: Vec2[][]): Float32Array {
  const frame = planeFrame(plane);
  const segments = new Float32Array(paths.reduce((count, path) => count + path.length, 0) * 6);
  let i = 0;
  for (const path of paths) for (let j = 0; j < path.length; j++, i += 6) {
    segments.set(pointOnPlane(frame, path[j], plane.offset), i);
    segments.set(pointOnPlane(frame, path[(j + 1) % path.length], plane.offset), i + 3);
  }
  return segments;
}

/** The padded footprint is only drawn in the viewport. */
export function contourFootprint(kernel: ManifoldToplevel, plane: Plane, loops: Vec2[][], margin: number): Omit<CutOutline, 'seam'> {
  const frame = planeFrame(plane);
  const world = (p: Vec2) => pointOnPlane(frame, p, plane.offset);
  const section = kernel.CrossSection.ofPolygons(loops, 'EvenOdd');
  try {
    const padding = Math.min(outlineMargin.max, Math.max(outlineMargin.min, margin));
    const offset = section.offset(padding, 'Round', 2, 16);
    let simplified: typeof offset | undefined;
    try {
      // Triangulate a lighter guide footprint. The highlighted seam still uses
      // every original point, and the cut never reads this display polygon.
      simplified = offset.simplify(Math.min(0.01, padding / 10));
      const paths = (simplified.numContour() === offset.numContour() ? simplified : offset).toPolygons();
      return { edge: outlineSegments(plane, paths),
        fill: { positions: Float32Array.from(paths.flatMap((path) => path.flatMap(world))),
          indices: Uint32Array.from(kernel.triangulate(paths).flat()) } };
    } finally { simplified?.delete(); offset.delete(); }
  } finally { section.delete(); }
}

export function cutOutline(kernel: ManifoldToplevel, plane: Plane, loops: Vec2[][], margin: number): CutOutline {
  return { seam: outlineSegments(plane, loops), ...contourFootprint(kernel, plane, loops, margin) };
}
