import type { Mat4 } from 'manifold-3d';
import type { Bounds, Vec3 } from './types.ts';

/** Find the rotation pivot from the source bounds in millimeters. */
export function centerOf({ min, max }: Bounds): Vec3 {
  return [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
}

/** Match Three.js's XYZ Euler order and rotate around the source center, then translate by world mm. */
export function rotationMatrix(bounds: Bounds, degrees: Vec3, translation: Vec3 = [0, 0, 0]): Mat4 {
  const [x, y, z] = degrees.map((value) => value * Math.PI / 180);
  const a = Math.cos(x), b = Math.sin(x);
  const c = Math.cos(y), d = Math.sin(y);
  const e = Math.cos(z), f = Math.sin(z);
  const matrix: Mat4 = [
    c * e, a * f + b * e * d, b * f - a * e * d, 0,
    -c * f, a * e - b * f * d, b * e + a * f * d, 0,
    d, -b * c, a * c, 0,
    0, 0, 0, 1,
  ];
  const pivot = centerOf(bounds);
  for (let i = 0; i < 3; i++) {
    matrix[i + 12] = translation[i] + pivot[i] - matrix[i] * pivot[0] - matrix[i + 4] * pivot[1] - matrix[i + 8] * pivot[2];
  }
  return matrix;
}

/** Convert the rotation of a column-major rigid matrix to XYZ degrees.
 * The matrix retains tiny cosine terms near a 90° pitch. Using them avoids tilting
 * an exactly aligned face when the Euler representation is nearly singular. */
export function xyzDegrees(matrix: ArrayLike<number>): Vec3 {
  const cosPitch = Math.hypot(matrix[0], matrix[4]);
  const y = Math.atan2(matrix[8], cosPitch);
  const x = cosPitch > 1e-12 ? Math.atan2(-matrix[9], matrix[10]) : Math.atan2(matrix[6], matrix[5]);
  const z = cosPitch > 1e-12 ? Math.atan2(-matrix[4], matrix[0]) : 0;
  return [x * 180 / Math.PI, y * 180 / Math.PI, z * 180 / Math.PI];
}

/** Apply the same affine transform used by the kernel to an XYZ point. */
export function transformPoint(matrix: Mat4, point: Vec3): Vec3 {
  const [x, y, z] = point;
  return [
    matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12],
    matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13],
    matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14],
  ];
}

/** Bake an XYZ pose into a worker-owned full-resolution position buffer in place. */
export function transformPositions(positions: Float32Array, matrix: Mat4): void {
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    positions[i] = matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12];
    positions[i + 1] = matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13];
    positions[i + 2] = matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14];
  }
}

/** Enclose all eight transformed corners. The kernel later checks actual intersections. */
export function rotatedBounds(bounds: Bounds, rotation: Vec3, translation: Vec3 = [0, 0, 0]): Bounds {
  if (!rotation.some(Boolean) && !translation.some(Boolean)) return bounds;
  const matrix = rotationMatrix(bounds, rotation, translation);
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const x of [bounds.min[0], bounds.max[0]]) {
    for (const y of [bounds.min[1], bounds.max[1]]) {
      for (const z of [bounds.min[2], bounds.max[2]]) {
        transformPoint(matrix, [x, y, z]).forEach((value, i) => {
          min[i] = Math.min(min[i], value);
          max[i] = Math.max(max[i], value);
        });
      }
    }
  }
  return { min, max };
}
