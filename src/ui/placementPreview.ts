import {
  BufferGeometry, Float32BufferAttribute, Group, LineBasicMaterial, LineLoop, Mesh, MeshBasicMaterial, Vector3,
} from 'three';
import type { Raycaster } from 'three';
import { dot } from '../mesh/plane.ts';
import { placementPlanes, supportPoint } from '../mesh/placementPlanes.ts';
import { centerOf } from '../mesh/transform.ts';
import type { Inspection } from '../mesh/types.ts';

/** Build a disposable pick surface for one part. The part group owns the scene transform. */
export function createPlacementPreview(parent: Group, id: string, { detail, bounds }: Pick<Inspection, 'detail' | 'bounds'>) {
  const planes = placementPlanes(detail, bounds);
  const center = new Vector3(...centerOf(bounds));
  const size = Math.max(...bounds.max.map((value, axis) => value - bounds.min[axis]));
  const footprints = planes.map(({ vertices }) => vertices.map((point) => new Vector3(...point).sub(center)));
  const indices: number[] = [];
  const facePlaneIndices: number[] = [];
  let count = 0;
  for (const [i, polygon] of footprints.entries()) {
    for (let j = 1; j + 1 < polygon.length; j++) {
      indices.push(count, count + j, count + j + 1);
      facePlaneIndices.push(i);
    }
    count += polygon.length;
  }
  // The overlay can cross the sampled surface. Draw it above opaque geometry with no depth writes.
  // This keeps near-contact triangles from flickering as the camera orbits.
  const shell = new Mesh(new BufferGeometry().setFromPoints(footprints.flat()).setIndex(indices),
    new MeshBasicMaterial({ color: 0xd5e2d5, transparent: true, opacity: 0.08, depthTest: false, depthWrite: false }));
  shell.scale.setScalar(1.006);
  shell.renderOrder = 2;
  const fill = new Mesh(new BufferGeometry(), new MeshBasicMaterial({
    color: 0xffce89, transparent: true, opacity: 0.32, depthTest: false, depthWrite: false,
  }));
  const outline = new LineLoop(new BufferGeometry(), new LineBasicMaterial({
    color: 0xffdb9f, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false,
  }));
  fill.renderOrder = 3;
  outline.renderOrder = 4;
  fill.visible = outline.visible = false;
  const group = new Group();
  group.add(shell, fill, outline);
  parent.add(group);
  const contacts = new Map<number, ReturnType<typeof supportPoint>>();
  let previous: number | undefined;

  return {
    available: planes.length > 0,
    /** Use the same plane for hover and click. Measure full-resolution contact once per plane. */
    pick(ray: Raycaster | null) {
      const hit = ray?.intersectObject(shell, false)[0];
      const index = hit?.faceIndex == null ? undefined : facePlaneIndices[hit.faceIndex];
      const changed = index !== previous;
      previous = index;
      fill.visible = outline.visible = index !== undefined;
      if (index === undefined) return { candidate: null, changed };
      const plane = planes[index];
      const { normal, vertices } = plane;
      let point = contacts.get(index);
      if (!point) {
        point = supportPoint(detail.positions, normal);
        contacts.set(index, point);
      }
      const delta = dot(normal, point) - dot(normal, vertices[0]);
      if (changed) {
        const outward = new Vector3(...normal);
        const polygon = footprints[index].map((p) => p.clone().addScaledVector(outward, delta));
        const coords = new Float32BufferAttribute(polygon.flatMap((p) => p.toArray()), 3);
        fill.geometry.dispose();
        outline.geometry.dispose();
        fill.geometry = new BufferGeometry().setAttribute('position', coords);
        fill.geometry.setIndex(Array.from({ length: polygon.length - 2 }, (_, i) => [0, i + 1, i + 2]).flat());
        outline.geometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(coords.array, 3));
      }
      const label = plane.flat && Math.abs(delta) <= size * 2e-7 ? 'Flat face' : 'Envelope plane';
      return { candidate: { anchor: { id, normal, point }, label }, changed };
    },
    dispose() {
      group.removeFromParent();
      for (const object of [shell, fill, outline]) {
        object.geometry.dispose();
        object.material.dispose();
      }
    },
  };
}
