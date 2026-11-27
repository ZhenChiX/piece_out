import type { ManifoldToplevel } from 'manifold-3d';
import { BufferAttribute, BufferGeometry, DoubleSide, Ray, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { indexMesh } from './meshData.ts';
import { meshHealth, repairMesh } from './repair.ts';
import type { ParsedStl } from './stl.ts';
import type { Vec3 } from './types.ts';

/** Approximate a solid from a triangle soup. Three ray directions vote on inside/outside
 * so a localized gap along one direction does not necessarily leak into the result.
 * Grid spacing is in mm and bounds sampling cost independently of the original tessellation.
 * Interpolate occupancy rather than raw distances near gaps, where the sign can jump. */
export function rebuildSolid(kernel: ManifoldToplevel, source: ParsedStl): { mesh: ParsedStl; gridMm: number } {
  const { min, max } = source.bounds;
  const gridMm = Math.max(0.01, ...max.map((value, axis) => (value - min[axis]) / 80));
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(source.positions, 3));
  geometry.setIndex(new BufferAttribute(source.indices, 1));
  const bvh = new MeshBVH(geometry, { indirect: true });
  const rays = [[1, 0.119, 0.213], [0.173, 1, 0.091], [0.127, 0.229, 1]]
    .map(([x, y, z]) => new Ray(new Vector3(), new Vector3(x, y, z).normalize()));
  const point = new Vector3();
  const epsilon = gridMm * 1e-6;
  const body = kernel.Manifold.levelSet(([x, y, z]) => {
    point.set(x, y, z);
    // Parity near a missing face can leak beyond the source bounds. Clip the
    // reconstructed field to the measured extent before the padded grid boundary.
    const boxDistance = Math.min(x - min[0], max[0] - x, y - min[1], max[1] - y, z - min[2], max[2] - z);
    if (boxDistance < 0) return -1;
    let inside = 0, outside = 0;
    for (const ray of rays) {
      ray.origin.copy(point);
      const hits = bvh.raycast(ray, DoubleSide, epsilon).sort((a, b) => a.distance - b.distance);
      let previous = -Infinity, crossings = 0;
      for (const intersection of hits) {
        if (intersection.distance - previous > epsilon) crossings++;
        previous = intersection.distance;
      }
      inside += crossings % 2;
      outside += 1 - crossings % 2;
      if (inside === 2 || outside === 2) break;
    }
    return inside > outside ? 1 : -1;
  }, {
    min: min.map((value, axis) => value - [2.137, 2.271, 2.419][axis] * gridMm) as Vec3,
    max: max.map((value) => value + 2 * gridMm) as Vec3,
  }, gridMm, 0.117); // Offset the contour away from symmetric lattice midpoints.
  try {
    if (body.isEmpty() || body.status() !== 'NoError' || !(body.volume() > 0)) {
      throw new Error('Solid rebuild found no closed volume. Inspect the source for missing surfaces.');
    }
    const simplified = body.simplify(gridMm * 0.02);
    try {
      const mesh = simplified.getMesh();
      const indexed = indexMesh(mesh.vertProperties, mesh.triVerts);
      const candidate = indexed.degenerate ? repairMesh(kernel, indexed).mesh : indexed;
      const { health } = meshHealth(candidate);
      if (health.boundary || health.nonManifold || health.zeroArea) {
        throw new Error('The rebuilt surface still has topology defects. Try a repaired export from your slicer or mesh editor.');
      }
      return { mesh: candidate, gridMm };
    } finally {
      simplified.delete();
    }
  } finally {
    body.delete();
    geometry.dispose();
  }
}
