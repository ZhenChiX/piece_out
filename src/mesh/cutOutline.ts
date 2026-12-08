import type { ManifoldToplevel } from 'manifold-3d';
import { projectedSeam } from './cutFaces.ts';
import { sectionBounds } from './cutSections.ts';
import { planeFrame, pointOnPlane } from './plane.ts';
import type { CutFootprint } from './plane.ts';
import type { CutOutline, Plane, Vec2 } from './types.ts';

export const outlineMargin = { min: 0.05, max: 20, step: 0.05 };
export const CONTOUR_MASK_SIZE = 160;
export type ContourMask = { pixels: Uint8Array; bounds: CutFootprint };

/** Rasterize the picked material in U/V millimeters for the GPU guide. Scanline
 * parity preserves bores, and the display padding never enters the mask. */
export function contourMask(loops: Vec2[][]): ContourMask {
  const bounds: CutFootprint = [Infinity, Infinity, -Infinity, -Infinity];
  for (const loop of loops) {
    const [left, bottom, right, top] = sectionBounds(loop);
    bounds[0] = Math.min(bounds[0], left); bounds[1] = Math.min(bounds[1], bottom);
    bounds[2] = Math.max(bounds[2], right); bounds[3] = Math.max(bounds[3], top);
  }
  const size = CONTOUR_MASK_SIZE;
  const pad = Math.max(0.0001, (bounds[2] - bounds[0]) / size, (bounds[3] - bounds[1]) / size);
  bounds[0] -= pad; bounds[1] -= pad;
  bounds[2] += pad; bounds[3] += pad;
  const pixels = new Uint8Array(size * size);
  const dx = (bounds[2] - bounds[0]) / size, dy = (bounds[3] - bounds[1]) / size;
  const crossings = Array.from({ length: size }, (): number[] => []);
  for (const loop of loops) for (let i = 0; i < loop.length; i++) {
    const [ax, ay] = loop[i], [bx, by] = loop[(i + 1) % loop.length];
    if (ay === by) continue;
    const first = Math.max(0, Math.ceil((Math.min(ay, by) - bounds[1]) / dy - 0.5));
    const end = Math.min(size, Math.ceil((Math.max(ay, by) - bounds[1]) / dy - 0.5));
    for (let row = first; row < end; row++) {
      const y = bounds[1] + (row + 0.5) * dy;
      crossings[row].push(ax + (bx - ax) * (y - ay) / (by - ay));
    }
  }
  for (const [row, points] of crossings.entries()) {
    points.sort((a, b) => a - b);
    for (let i = 0; i + 1 < points.length; i += 2) {
      const start = Math.max(0, Math.floor((points[i] - bounds[0]) / dx));
      const end = Math.min(size, Math.ceil((points[i + 1] - bounds[0]) / dx));
      pixels.fill(255, row * size + start, row * size + end);
    }
  }
  return { bounds, pixels };
}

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
