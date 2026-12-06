import { dot, planeFrame, pointOnPlane } from './plane.ts';
import { MAX_COORDINATE_MM } from './stl.ts';
import type { ShapeCut, Vec2, Vec3 } from './types.ts';

export const MAX_SHAPE_POINTS = 24;
const MIN_EDGE_MM = 0.01;

function turn([ax, ay]: Vec2, [bx, by]: Vec2, [cx, cy]: Vec2): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function onSegment(a: Vec2, b: Vec2, p: Vec2): boolean {
  return p.every((value, axis) => value >= Math.min(a[axis], b[axis]) - 1e-8 && value <= Math.max(a[axis], b[axis]) + 1e-8);
}

function crosses(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const x = turn(a, b, c), y = turn(a, b, d), z = turn(c, d, a), w = turn(c, d, b);
  return x * y < 0 && z * w < 0 || Math.abs(x) < 1e-8 && onSegment(a, b, c) ||
    Math.abs(y) < 1e-8 && onSegment(a, b, d) || Math.abs(z) < 1e-8 && onSegment(c, d, a) ||
    Math.abs(w) < 1e-8 && onSegment(c, d, b);
}

/** Validate the user-sized loop before passing it to the polygon and solid kernels. */
export function outlineProblem(points: Vec2[]): string | undefined {
  if (points.length < 3 || points.length > MAX_SHAPE_POINTS) return 'Use 3 to 24 points to close the outline.';
  if (points.some((p) => p.length !== 2 || p.some((v) => !Number.isFinite(v) || Math.abs(v) > MAX_COORDINATE_MM * 2))) {
    return 'The outline must fit in the supported coordinate range.';
  }
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length], c = points[(i + 2) % points.length];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < MIN_EDGE_MM) return 'Move points farther apart or remove a duplicate.';
    if (Math.abs(turn(a, b, c)) < 1e-8 && (a[0] - b[0]) * (c[0] - b[0]) + (a[1] - b[1]) * (c[1] - b[1]) > 0) {
      return 'Move points so the outline does not double back.';
    }
    for (let j = i + 2; j < points.length; j++) {
      if (i === 0 && j === points.length - 1) continue;
      if (crosses(a, b, points[j], points[(j + 1) % points.length])) return 'Move points so the outline does not cross itself.';
    }
    area += turn(points[0], a, b);
  }
  if (Math.abs(area) < MIN_EDGE_MM ** 2) return 'Draw an outline with more area.';
}

/** Build the projected cutter and its visible vertex from the same ray/mesh hit.
 * Extend the default depth to cover the anchors until the user sets it manually. */
export function setShapeAnchor(shape: ShapeCut, anchor: Vec3, index = shape.points.length): ShapeCut {
  const { u, v, n } = planeFrame(shape.plane);
  const anchors = shape.anchors?.slice() ?? [];
  const points = shape.points.slice();
  anchors[index] = anchor;
  points[index] = [dot(anchor, u), dot(anchor, v)];
  const depth = dot(anchor, n) - shape.plane.offset;
  return { ...shape, anchors, points,
    near: shape.fitDepth ? Math.min(shape.near, depth - 0.1) : shape.near,
    far: shape.fitDepth ? Math.max(shape.far, depth + 0.1) : shape.far };
}

export function removeShapePoint(shape: ShapeCut): ShapeCut | null {
  return shape.points.length <= 1 ? null : { ...shape, points: shape.points.slice(0, -1),
    anchors: shape.anchors?.slice(0, -1), closed: shape.closed && shape.points.length > 3 };
}

export function shapeProblem({ closed, points, near, far, plane, anchors }: ShapeCut): string | undefined {
  if (!closed) return 'Close the outline to preview the cut.';
  const issue = outlineProblem(points);
  if (issue) return issue;
  if (!Number.isFinite(near) || !Number.isFinite(far) || far - near < MIN_EDGE_MM) return 'Set the far depth beyond the near depth.';
  if (plane.axis !== 'Z' || !Number.isFinite(plane.offset) || plane.rotation?.some((value) => !Number.isFinite(value))) {
    return 'Place the outline in a valid view.';
  }
  const frame = planeFrame(plane);
  if (anchors && (anchors.length !== points.length || points.some(([u, v], i) => {
    const point = anchors[i];
    return !point || point.length !== 3 || point.some((value) => !Number.isFinite(value) || Math.abs(value) > MAX_COORDINATE_MM) ||
      Math.abs(dot(point, frame.u) - u) > 1e-6 || Math.abs(dot(point, frame.v) - v) > 1e-6;
  }))) {
    return 'Place each outline point on the selected model.';
  }
  if (points.some((p) => [near, far].some((depth) =>
    pointOnPlane(frame, p, plane.offset + depth).some((v) => Math.abs(v) > MAX_COORDINATE_MM)))) {
    return 'Move the outline or its depth inside the supported coordinate range.';
  }
}
