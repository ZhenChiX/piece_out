import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { verifyPartition } from './kernel.ts';
import type { Solid } from './kernel.ts';
import { dot, planeFrame, pointOnPlane } from './plane.ts';
import { shapeProblem } from './shapeDraft.ts';
import type { CapPlane, ShapeCut, Vec3 } from './types.ts';

/** Generated planes let the display preserve hard cutter edges on either result. */
export function shapePlanes({ plane, points, near, far }: ShapeCut): CapPlane[] {
  const frame = planeFrame(plane);
  const ends = [near, far].map((depth) => ({ normal: frame.n, offset: plane.offset + depth }));
  return [...ends, ...points.map(([x, y], i) => {
    const [nextX, nextY] = points[(i + 1) % points.length];
    const dx = nextX - x, dy = nextY - y, length = Math.hypot(dx, dy);
    const normal = frame.u.map((value, axis) => (value * dy - frame.v[axis] * dx) / length) as Vec3;
    return { normal, offset: dot(normal, pointOnPlane(frame, [x, y], plane.offset)) };
  })];
}

/** Extrude the outline in its fixed view frame and partition posed solid material.
 * The caller owns the intersection and remainder; the input stays immutable. */
export function splitShape(kernel: ManifoldToplevel, source: Solid, shape: ShapeCut): [Manifold, Manifold] {
  const issue = shapeProblem(shape);
  if (issue) throw new Error(issue);
  const { plane, points, near, far } = shape;
  const { u, v, n } = planeFrame(plane);
  const origin = pointOnPlane({ u, v, n }, [0, 0], plane.offset + near);
  const section = kernel.CrossSection.ofPolygons(points, 'EvenOdd');
  let prism: Manifold | undefined, cutter: Manifold | undefined;
  let pieces: [Manifold, Manifold] | undefined;
  try {
    prism = section.extrude(far - near);
    cutter = prism.transform([...u, 0, ...v, 0, ...n, 0, ...origin, 1]);
    pieces = source.body.split(cutter);
    if (pieces.some((body) => body.isEmpty())) throw new Error('The outline depth must leave material inside and outside the cutter. Adjust the outline or depth.');
    verifyPartition(source, pieces);
    return pieces;
  } catch (error) {
    pieces?.forEach((body) => body.delete());
    throw error;
  } finally {
    cutter?.delete();
    prism?.delete();
    section.delete();
  }
}
