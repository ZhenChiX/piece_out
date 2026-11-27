import { overhangThreshold } from './overhang.ts';
import { placementPlanes, supportPoint } from './placementPlanes.ts';
import { platePose } from './placement.ts';
import { dot } from './plane.ts';
import { facetNormal } from './stl.ts';
import type { ParsedStl } from './stl.ts';
import { rotationMatrix } from './transform.ts';
import type { PartPose, Vec3 } from './types.ts';

/** Estimate supported area and plate contact for a bounded set of outside faces. The
 * winning placement and plate height use the full mesh. XY translation stays intact. */
export function chooseSupportPose(mesh: ParsedStl, pose: PartPose, angle: number): PartPose {
  const { bounds, positions, indices } = mesh;
  const matrix = rotationMatrix(bounds, pose.rotation, pose.translation);
  const currentDown: Vec3 = [-matrix[2], -matrix[6], -matrix[10]];
  const candidates = [currentDown];
  const faces = placementPlanes(mesh, bounds);
  const flat = faces.filter((face) => face.flat);
  const envelope = faces.filter((face) => !face.flat);
  for (const group of [flat, envelope]) {
    const count = Math.min(group.length, 8);
    for (let i = 0; i < count; i++) {
      const direction = group[Math.floor(i * group.length / count)].normal;
      if (candidates.every((other) => dot(other, direction) < 0.999)) candidates.push(direction);
    }
  }
  const count = Math.min(indices.length / 3, 12_288);
  const samples = [];
  for (let i = 0; i < count; i++) {
    const offset = Math.floor(i * indices.length / 3 / count) * 3;
    const a = indices[offset] * 3, b = indices[offset + 1] * 3, c = indices[offset + 2] * 3;
    const normal = facetNormal(positions, a, b, c);
    const area = Math.hypot(...normal) / 2;
    if (!area) continue;
    const vertex = (start: number): Vec3 => [positions[start], positions[start + 1], positions[start + 2]];
    samples.push({ normal, area, vertices: [vertex(a), vertex(b), vertex(c)] });
  }
  const cutoff = -overhangThreshold(angle);
  let bestScore = Infinity, bestDirection = currentDown;
  let bestPoint = supportPoint(positions, currentDown);
  for (const direction of candidates) {
    const anchor = supportPoint(positions, direction);
    const level = dot(anchor, direction);
    let overhang = 0, plate = 0;
    for (const { normal, area, vertices } of samples) {
      const alignment = dot(normal, direction) / (2 * area);
      const distance = Math.max(...vertices.map((point) => level - dot(point, direction)));
      if (distance < 0.01 && alignment > 0.99) plate += area;
      else if (alignment > cutoff) overhang += area * (1 + Math.min(1, distance / 50));
    }
    // Favor low support demand and broad contact over balancing on an isolated point.
    const score = overhang - 0.7 * plate;
    if (score < bestScore) {
      bestScore = score;
      bestDirection = direction;
      bestPoint = anchor;
    }
  }
  const placed = platePose(mesh, pose, bestDirection === currentDown ? undefined :
    { id: pose.id, normal: bestDirection, point: bestPoint });
  return { ...placed.pose, translation: [pose.translation[0], pose.translation[1], pose.translation[2] - placed.minZ] };
}
