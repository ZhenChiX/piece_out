import { facetNormal } from './stl.ts';
import type { IndexedMesh, OverhangStats } from './types.ts';

/** Avoid flagging faces in contact with the build plate. Coordinates are posed millimeters. */
export const PLATE_CONTACT_MM = 0.001;

/** An angle from the plate, where a horizontal underside is 0 degrees. */
export function overhangThreshold(angle: number): number {
  return -Math.cos(Math.min(90, Math.max(0, angle)) * Math.PI / 180);
}

/** Fraction of a triangle above the plate. The section divides off a similar sub-triangle
 * in barycentric coordinates, so the product of the two edge ratios gives its area fraction. */
function areaAbovePlate(a: number, b: number, c: number): number {
  const positive = Number(a > 0) + Number(b > 0) + Number(c > 0);
  if (positive === 3) return 1;
  if (positive === 0) return 0;
  const isolated = positive === 1 ? Math.max(a, b, c) : Math.min(a, b, c);
  const first = a === isolated ? b : a;
  const second = c === isolated ? b : c;
  const fraction = isolated / (isolated - first) * (isolated / (isolated - second));
  return positive === 1 ? fraction : 1 - fraction;
}

/** Count candidate facets in the full mesh with geometric normals. Area is in mm².
 * A face whose highest point is on the plate needs no support from below. */
export function measureOverhangs(mesh: IndexedMesh, angle: number): OverhangStats {
  const { positions, indices } = mesh;
  const cutoff = overhangThreshold(angle);
  let faces = 0, area = 0, surfaceArea = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    const normal = facetNormal(positions, a, b, c);
    const length = Math.hypot(...normal);
    surfaceArea += length / 2;
    if (!(normal[2] < cutoff * length)) continue;
    const fraction = areaAbovePlate(positions[a + 2] - PLATE_CONTACT_MM,
      positions[b + 2] - PLATE_CONTACT_MM, positions[c + 2] - PLATE_CONTACT_MM);
    if (fraction > 0) { area += length / 2 * fraction; faces++; }
  }
  return { faces, area, surfaceArea };
}
