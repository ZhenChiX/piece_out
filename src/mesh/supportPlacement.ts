import { overhangThreshold } from './overhang.ts';
import { placementPlanes, supportPoint } from './placementPlanes.ts';
import { platePose } from './placement.ts';
import { dot } from './plane.ts';
import { facetNormal } from './stl.ts';
import type { ParsedStl } from './stl.ts';
import type { SupportSettings } from './supportSettings.ts';
import { rotationMatrix } from './transform.ts';
import type { PartPose, Vec3 } from './types.ts';

/** Shortlist poses by estimated unsupported area and height. The worker then compares actual
 * collision-checked routes. Keep the current orientation in the list, dropped to the plate. */
export function supportPoseCandidates(mesh: ParsedStl, pose: PartPose, { overhangAngle, zGap }: Pick<SupportSettings, 'overhangAngle' | 'zGap'>): PartPose[] {
  const { bounds, positions, indices } = mesh;
  const matrix = rotationMatrix(bounds, pose.rotation, pose.translation);
  const currentDown: Vec3 = [-matrix[2], -matrix[6], -matrix[10]];
  const candidates = [currentDown];
  const faces = placementPlanes(mesh, bounds);
  const flat = faces.filter((face) => face.flat);
  const envelope = faces.filter((face) => !face.flat);
  const addDirection = (direction: Vec3) => {
    if (candidates.every((other) => dot(other, direction) < 0.999)) candidates.push(direction);
  };
  for (const group of [flat, envelope]) {
    const count = Math.min(group.length, 8);
    for (let i = 0; i < count; i++) {
      const direction = group[Math.floor(i * group.length / count)].normal;
      addDirection(direction);
    }
  }
  const axes: Vec3[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  axes.forEach(addDirection);
  const count = Math.min(indices.length / 3, 12_288);
  const samples: { normal: Vec3; area: number; vertices: Vec3[] }[] = [];
  for (let i = 0; i < count; i++) {
    const offset = Math.floor(i * indices.length / 3 / count) * 3;
    const a = indices[offset] * 3, b = indices[offset + 1] * 3, c = indices[offset + 2] * 3;
    const normal = facetNormal(positions, a, b, c);
    const area = Math.hypot(...normal) / 2;
    if (!area) continue;
    const vertex = (start: number): Vec3 => [positions[start], positions[start + 1], positions[start + 2]];
    samples.push({ normal, area, vertices: [vertex(a), vertex(b), vertex(c)] });
  }
  const cutoff = -overhangThreshold(overhangAngle);
  const ranked = candidates.map((direction) => {
    const anchor = supportPoint(positions, direction);
    const level = dot(anchor, direction);
    let overhang = 0, plate = 0;
    for (const { normal, area, vertices } of samples) {
      const alignment = dot(normal, direction) / (2 * area);
      const distance = Math.max(...vertices.map((point) => level - dot(point, direction)));
      if (distance < 0.01 && alignment > 0.99) plate += area;
      else if (alignment > cutoff && distance > zGap + 0.001) overhang += area * (1 + Math.min(2, distance / 30));
    }
    return { direction, anchor, overhang, plate };
  });
  const current = ranked[0];
  ranked.sort((a, b) => a.overhang - b.overhang || b.plate - a.plate);
  const shortlist: typeof ranked = [];
  for (const candidate of ranked) {
    if (shortlist.every((other) => dot(other.direction, candidate.direction) < 0.966)) shortlist.push(candidate);
    if (shortlist.length === 3) break;
  }
  return [...new Set([...shortlist, current])].map(({ direction, anchor }) => {
    const placed = platePose(mesh, pose, direction === currentDown ? undefined : { id: pose.id, normal: direction, point: anchor });
    return { ...placed.pose, translation: [pose.translation[0], pose.translation[1], pose.translation[2] - placed.minZ] };
  });
}
