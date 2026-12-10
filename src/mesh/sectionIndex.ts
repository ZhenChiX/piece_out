import { BufferAttribute, BufferGeometry, Plane as ThreePlane } from 'three';
import { CENTER, MeshBVH } from 'three-mesh-bvh';
import { planeFrame } from './plane.ts';
import type { IndexedMesh, Plane } from './types.ts';

/** Index a fixed posed mesh in world millimeters. Retain its source triangle order
 * so the fast path chooses the same tracked loop as the whole-mesh scan. */
export function createSectionIndex(mesh: IndexedMesh): (plane: Plane) => number[] {
  const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(mesh.positions, 3))
    .setIndex(new BufferAttribute(mesh.indices, 1));
  const tree = new MeshBVH(geometry, { strategy: CENTER, indirect: true });
  const section = new ThreePlane();
  return (plane) => {
    section.normal.set(...planeFrame(plane).n);
    section.constant = -plane.offset;
    const triangles: number[] = [];
    tree.shapecast({
      intersectsBounds: (box) => box.intersectsPlane(section),
      intersectsRange: (first, count) => {
        for (let i = first; i < first + count; i++) triangles.push(tree.resolveTriangleIndex(i));
        return false;
      },
    });
    return triangles.sort((a, b) => a - b);
  };
}
