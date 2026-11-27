import { Vector3 } from 'three';
import { ConvexHull } from 'three/addons/math/ConvexHull.js';
import { dot } from './plane.ts';
import { centerOf } from './transform.ts';
import type { Bounds, IndexedMesh, Vec3 } from './types.ts';

/** The padded polygon and outward unit normal are in source coordinates. */
export type PlacementPlane = { vertices: Vec3[]; normal: Vec3; flat: boolean };

const SAMPLE_VERTICES = 12_000;
const SAMPLE_FACES = 4_096;
const directions: Vector3[] = [];
for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) {
  if (x || y || z) directions.push(new Vector3(x, y, z).normalize());
}
// Additional directions distribute the selectable planes across curved silhouettes.
for (let i = 0; i < 56; i++) {
  const z = 1 - (i + 0.5) / 28, r = Math.sqrt(1 - z * z);
  const angle = i * Math.PI * (3 - Math.sqrt(5));
  directions.push(new Vector3(r * Math.cos(angle), r * Math.sin(angle), z));
}

/** Select a bounded set of extremal points for a responsive orientation overlay. */
function sampleExtremes(positions: Float32Array, center: Vec3): Vector3[] {
  const count = positions.length / 3;
  const sample = Math.min(count, SAMPLE_VERTICES);
  const origin = new Vector3(...center);
  const points = Array.from({ length: sample }, (_, i) =>
    new Vector3().fromArray(positions, Math.floor(i * count / sample) * 3).sub(origin));
  const extremes = new Set<Vector3>();
  for (const direction of directions) {
    let best = -Infinity;
    let vertex: Vector3 | undefined;
    for (const point of points) {
      const projected = direction.dot(point);
      if (projected > best) { best = projected; vertex = point; }
    }
    if (vertex) extremes.add(vertex);
  }
  return [...extremes];
}

/** Reduce a coplanar group to one consistently wound convex polygon. */
function footprint(points: Vector3[], normal: Vector3): Vector3[] {
  const reference = Math.abs(normal.z) > 0.8 ? new Vector3(1, 0, 0) : new Vector3(0, 0, 1);
  const u = reference.cross(normal).normalize(), v = normal.clone().cross(u);
  const projected = [...new Set(points)].map((point) => ({ point, x: u.dot(point), y: v.dot(point) }))
    .sort((a, b) => a.x - b.x || a.y - b.y);
  function chain(inputs: typeof projected) {
    const output: typeof projected = [];
    for (const point of inputs) {
      while (output.length >= 2) {
        const a = output[output.length - 2], b = output[output.length - 1];
        if ((b.x - a.x) * (point.y - a.y) > (b.y - a.y) * (point.x - a.x)) break;
        output.pop();
      }
      output.push(point);
    }
    return output.slice(0, -1);
  }
  return [...chain(projected), ...chain(projected.reverse())].map(({ point }) => point);
}

/** Estimate how much of a supporting polygon coincides with actual source facets. */
function hasFlatContact(mesh: IndexedMesh, normal: Vec3, offset: number, area: number, tolerance: number): boolean {
  const { positions, indices } = mesh;
  const count = indices.length / 3;
  const samples = Math.min(count, SAMPLE_FACES);
  const minimumArea = 0.55 * area * samples / count;
  const distance = (i: number) => positions[i] * normal[0] + positions[i + 1] * normal[1] + positions[i + 2] * normal[2] - offset;
  let covered = 0;
  for (let i = 0; i < samples; i++) {
    const offset = Math.floor(i * count / samples) * 3;
    const a = indices[offset] * 3, b = indices[offset + 1] * 3, c = indices[offset + 2] * 3;
    if (Math.abs(distance(a)) > tolerance || Math.abs(distance(b)) > tolerance || Math.abs(distance(c)) > tolerance) continue;
    const abx = positions[b] - positions[a], aby = positions[b + 1] - positions[a + 1], abz = positions[b + 2] - positions[a + 2];
    const acx = positions[c] - positions[a], acy = positions[c + 1] - positions[a + 1], acz = positions[c + 2] - positions[a + 2];
    covered += Math.abs(dot([aby * acz - abz * acy, abz * acx - abx * acz, abx * acy - aby * acx], normal)) / 2;
    if (covered >= minimumArea) return true;
  }
  return false;
}

/** Build a coarse convex envelope of the selected part, merging broad flat support faces.
 * Rendering and ray tests use this bounded sample. Placement measures the entire mesh. */
export function placementPlanes(mesh: IndexedMesh, bounds: Bounds): PlacementPlane[] {
  const center = centerOf(bounds);
  const points = sampleExtremes(mesh.positions, center);
  if (points.length < 3) return [];
  const tolerance = Math.max(1e-9, Math.max(...bounds.max.map((value, i) => value - bounds.min[i])) * 2e-7);
  const groups: { normal: Vector3; offset: number; points: Vector3[] }[] = [];
  const start = points[0];
  const end = points.reduce((far, point) => point.distanceToSquared(start) > far.distanceToSquared(start) ? point : far);
  const axis = end.clone().sub(start);
  const cross = new Vector3();
  const normal = new Vector3();
  for (const point of points) {
    cross.subVectors(point, start).cross(axis);
    if (cross.lengthSq() > normal.lengthSq()) normal.copy(cross);
  }
  if (normal.lengthSq() === 0) return [];
  normal.normalize();
  const offset = normal.dot(start);
  if (points.every((point) => Math.abs(normal.dot(point) - offset) <= tolerance)) {
    groups.push({ normal, offset, points }, { normal: normal.clone().negate(), offset: -offset, points });
  } else {
    for (const face of new ConvexHull().setFromPoints(points).faces) {
      const vertices = [face.edge, face.edge.next, face.edge.prev].map((edge) => edge.head().point);
      const group = groups.find(({ normal, offset }) =>
        normal.dot(face.normal) > 1 - 1e-9 && Math.abs(offset - face.constant) <= tolerance);
      if (group) group.points.push(...vertices);
      else groups.push({ normal: face.normal, offset: face.constant, points: vertices });
    }
  }
  return groups.flatMap(({ normal, offset, points }) => {
    const region = footprint(points, normal);
    if (region.length < 3) return [];
    const centroid = region.reduce((sum, point) => sum.add(point), new Vector3()).multiplyScalar(1 / region.length);
    let area = 0;
    for (let i = 1; i + 1 < region.length; i++) {
      area += region[i].clone().sub(region[0]).cross(region[i + 1].clone().sub(region[0])).dot(normal) / 2;
    }
    if (!(area > 0)) return [];
    const direction = normal.toArray();
    return [{
      normal: direction,
      flat: hasFlatContact(mesh, direction, offset + dot(direction, center), area, tolerance),
      vertices: region.map((point) => {
        // Align merged points to the reference plane and extend the pick area by seven percent.
        const grown = point.clone().sub(centroid).multiplyScalar(1.07).add(centroid);
        grown.addScaledVector(normal, offset - normal.dot(grown));
        return grown.add(new Vector3(...center)).toArray();
      }),
    }];
  });
}

/** Anchor a candidate plane to the outside of the full-detail mesh. No geometry is changed. */
export function supportPoint(positions: Float32Array, [x, y, z]: Vec3): Vec3 {
  let best = -Infinity, offset = 0;
  for (let i = 0; i < positions.length; i += 3) {
    const projected = x * positions[i] + y * positions[i + 1] + z * positions[i + 2];
    if (projected > best) { best = projected; offset = i; }
  }
  return [positions[offset], positions[offset + 1], positions[offset + 2]];
}
