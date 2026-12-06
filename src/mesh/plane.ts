import type { Mat4 } from 'manifold-3d';
import { centerOf, rotationMatrix } from './transform.ts';
import { axisIndex, planeAxes } from './types.ts';
import type { Bounds, CapPlane, CutRegion, Plane, Vec2, Vec3 } from './types.ts';

const origin: Bounds = { min: [0, 0, 0], max: [0, 0, 0] };

/** Bounds of a seam projected into the cutter's U/V axes, in mm. */
export type CutFootprint = [minU: number, minV: number, maxU: number, maxV: number];

export function validateCutRegion(region: CutRegion): void {
  if (![region.u, region.v, region.width, region.height].every(Number.isFinite) || region.width <= 0 || region.height <= 0) {
    throw new Error('Set a valid center and positive width and height for the local region.');
  }
}

/** A footprint crossing the rectangle needs sidewall cuts and cannot be detached by this tool. */
export function cutFootprintScope([left, bottom, right, top]: CutFootprint, region: CutRegion, slack = 0): 'inside' | 'outside' | 'partial' {
  const minU = region.u - region.width / 2 - slack, maxU = region.u + region.width / 2 + slack;
  const minV = region.v - region.height / 2 - slack, maxV = region.v + region.height / 2 + slack;
  if (left > maxU || right < minU || bottom > maxV || top < minV) return 'outside';
  return left < minU || right > maxU || bottom < minV || top > maxV ? 'partial' : 'inside';
}

export const partialCutSeam = 'The local region crosses part of a cut seam. Enclose all seams of the piece, or switch the detach side.';
export const noCutSeam = 'The local region contains no complete cut seam. Move or enlarge the rectangle, or switch the detach side.';

/** Signed coordinate along a unit basis vector in millimeters. */
export function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** Apply the same XYZ rotation to the preset normal and its two positive in-plane axes. */
export function planeFrame(plane: Plane): { u: Vec3; v: Vec3; n: Vec3 } {
  const m = rotationMatrix(origin, plane.rotation ?? [0, 0, 0]);
  const columns: Vec3[] = [[m[0], m[1], m[2]], [m[4], m[5], m[6]], [m[8], m[9], m[10]]];
  const [u, v] = planeAxes[plane.axis];
  return { u: columns[u], v: columns[v], n: columns[axisIndex[plane.axis]] };
}

/** Map a U/V position and signed normal coordinate back into posed world mm. */
export function pointOnPlane(frame: ReturnType<typeof planeFrame>, [u, v]: Vec2, offset: number): Vec3 {
  return frame.n.map((n, i) => n * offset + frame.u[i] * u + frame.v[i] * v) as Vec3;
}

/** Exact range of the bounding box projected onto a unit vector. */
export function projectedRange(bounds: Bounds, axis: Vec3): [number, number] {
  let low = 0, high = 0;
  for (let i = 0; i < 3; i++) {
    const a = axis[i] * bounds.min[i], b = axis[i] * bounds.max[i];
    low += Math.min(a, b);
    high += Math.max(a, b);
  }
  return [low, high];
}

/** Reconstruct the visible handle in world space from coordinates in the cutter frame. */
export function planeCenter(plane: Plane, bounds: Bounds): Vec3 {
  const { n, u, v } = planeFrame(plane);
  const center = centerOf(bounds);
  const x = plane.region?.u ?? plane.center?.[0] ?? dot(center, u);
  const y = plane.region?.v ?? plane.center?.[1] ?? dot(center, v);
  return n.map((value, i) => value * plane.offset + u[i] * x + v[i] * y) as Vec3;
}

/** Move or rotate about a world-space handle, retaining the physical rectangle dimensions. */
export function placePlane(plane: Plane, point: Vec3, rotation = plane.rotation): Plane {
  const { n, u, v } = planeFrame({ ...plane, rotation });
  const center: [number, number] = [dot(point, u), dot(point, v)];
  return { ...plane, rotation, offset: dot(point, n), center,
    region: plane.region && { ...plane.region, u: center[0], v: center[1] } };
}

/** Carry an existing cap through the same rigid transform as the source before a recut. */
export function transformCap(cap: CapPlane, matrix: Mat4): CapPlane {
  const [x, y, z] = cap.normal;
  const normal: Vec3 = [0, 1, 2].map((i) => matrix[i] * x + matrix[4 + i] * y + matrix[8 + i] * z) as Vec3;
  return { normal, offset: cap.offset + dot(normal, [matrix[12], matrix[13], matrix[14]]) };
}
