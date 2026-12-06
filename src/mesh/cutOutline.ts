import type { ManifoldToplevel } from 'manifold-3d';
import { projectedSeam } from './cutFaces.ts';
import { planeFrame, pointOnPlane } from './plane.ts';
import type { CutOutline, Plane, Vec2 } from './types.ts';

export const outlineMargin = { min: 0.05, max: 20, step: 0.05 };

/** Recover ordered loops from the finished cap perimeter, including every hole and
 * disconnected seam belonging to the selected component. Coordinates are U/V mm. */
export function seamLoops(seam: Float32Array, plane: Plane): Vec2[][] {
  type Node = { point: Vec2; edges: Set<Node> };
  const nodes = new Map<string, Node>();
  function get(point: Vec2): Node {
    const key = point.join('/');
    let node = nodes.get(key);
    if (!node) { node = { point, edges: new Set() }; nodes.set(key, node); }
    return node;
  }
  for (const [a, b] of projectedSeam(seam, planeFrame(plane))) {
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

/** The padded footprint is for the viewport. Adjusting it never changes the
 * authoritative seam or the set of components the cut worker detaches. */
export function cutOutline(kernel: ManifoldToplevel, plane: Plane, loops: Vec2[][], margin: number): CutOutline {
  const frame = planeFrame(plane);
  const world = (p: Vec2) => pointOnPlane(frame, p, plane.offset);
  function edges(paths: Vec2[][]): Float32Array {
    const segments = new Float32Array(paths.reduce((count, path) => count + path.length, 0) * 6);
    let i = 0;
    for (const path of paths) for (let j = 0; j < path.length; j++, i += 6) {
      segments.set(world(path[j]), i);
      segments.set(world(path[(j + 1) % path.length]), i + 3);
    }
    return segments;
  }
  const section = kernel.CrossSection.ofPolygons(loops, 'EvenOdd');
  try {
    const offset = section.offset(Math.min(outlineMargin.max, Math.max(outlineMargin.min, margin)), 'Round', 2, 16);
    try {
      const paths = offset.toPolygons();
      return { seam: edges(loops), edge: edges(paths),
        fill: { positions: Float32Array.from(paths.flatMap((path) => path.flatMap(world))),
          indices: Uint32Array.from(kernel.triangulate(paths).flat()) } };
    } finally { offset.delete(); }
  } finally { section.delete(); }
}
