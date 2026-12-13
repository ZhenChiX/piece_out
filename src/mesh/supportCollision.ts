import { Box3, BufferAttribute, BufferGeometry, DoubleSide, Matrix4, Ray, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { PROFILE_SIDES } from './supportGeometry.ts';
import type { SupportProfile } from './supportGeometry.ts';
import type { IndexedMesh } from './types.ts';

export type SupportSpan = { start: Vector3; end: Vector3; low: number; high: number };
export const SUPPORT_SIDES = 12;
const CONTACT_TOLERANCE = 0.000001;

/** Match the cross-section frame used for collision and export. */
export function spanFrame(start: Vector3, end: Vector3) {
  const axis = end.clone().sub(start);
  const length = axis.length();
  axis.divideScalar(length);
  const u = (Math.abs(axis.z) > 0.8 ? new Vector3(1, 0, 0) : new Vector3(0, 0, 1)).cross(axis).normalize();
  return { length, axis, u, v: axis.clone().cross(u) };
}

type ClipPlane = { normal: Vector3; offset: number };

/** Reuse two polygons for the synchronous triangle visits of one collision index.
 * Clipping a convex polygon by one plane adds at most one vertex. */
function triangleClipper() {
  const capacity = 3 + Math.max(PROFILE_SIDES, SUPPORT_SIDES) + 2;
  const polygon = () => Array.from({ length: capacity }, () => new Vector3());
  const first = polygon(), second = polygon();
  const distances = new Float64Array(capacity);
  return (a: Vector3, b: Vector3, c: Vector3, planes: ClipPlane[], base: Vector3): boolean => {
    let input = first, output = second, count = 3;
    input[0].copy(a);
    input[1].copy(b);
    input[2].copy(c);
    for (const { normal, offset } of planes) {
      let outside = 0;
      for (let i = 0; i < count; i++) {
        const point = input[i];
        const distance = (point.x - base.x) * normal.x + (point.y - base.y) * normal.y +
          (point.z - base.z) * normal.z - offset - CONTACT_TOLERANCE;
        distances[i] = distance;
        if (distance > 0) outside++;
      }
      if (!outside) continue;
      if (outside === count) return false;
      let length = 0;
      for (let i = 0; i < count; i++) {
        const next = (i + 1) % count;
        const from = distances[i], to = distances[next];
        if (from <= 0) output[length++].copy(input[i]);
        if ((from <= 0) !== (to <= 0)) {
          output[length++].lerpVectors(input[i], input[next], from / (from - to));
        }
      }
      count = length;
      const swap = input;
      input = output;
      output = swap;
    }
    return true;
  };
}

/** Index full posed meshes without changing the winding or remapping source indices.
 * The collision envelope is conservative and allows a separate XY tree clearance. */
export function supportCollision(meshes: IndexedMesh[]) {
  return supportCollisionFromSurfaces(meshes.map((mesh) => indexSupportSurface(mesh)));
}

/** Cache a full-resolution world-space surface for the preflight and every route in the batch. */
export function indexSupportSurface({ positions, indices }: IndexedMesh, closed = false) {
  const geometry = new BufferGeometry();
  const points = new BufferAttribute(positions, 3);
  geometry.setAttribute('position', points);
  geometry.setIndex(new BufferAttribute(indices, 1));
  const bounds = new Box3().setFromBufferAttribute(points);
  geometry.boundingBox = bounds;
  let tree: MeshBVH | undefined;
  return { bounds, points, closed, get bvh() {
    if (!tree) geometry.boundsTree = tree = new MeshBVH(geometry, { indirect: true });
    return tree;
  } };
}

type Surface = ReturnType<typeof indexSupportSurface>;

/** Use posed triangle distances for inter-part spacing and check solid containment
 * separately, since disconnected shells can be fully inside without crossings. */
export function surfacesTooClose(a: Surface, b: Surface, clearance: number): boolean {
  const limit = clearance + CONTACT_TOLERANCE;
  if (!a.bounds.clone().expandByScalar(limit).intersectsBox(b.bounds)) return false;
  const matrix = new Matrix4();
  if (a.bvh.closestPointToGeometry(b.bvh.geometry, matrix, undefined, undefined, limit, limit)) return true;
  if (!a.bounds.intersectsBox(b.bounds)) return false;
  const ray = new Ray(new Vector3(), new Vector3(0.314, 0.497, 1).normalize());
  function contains(container: Surface, candidate: Surface): boolean {
    if (!container.closed) return false;
    for (let i = 0; i < candidate.points.count; i++) {
      ray.origin.fromBufferAttribute(candidate.points, i);
      if (!container.bounds.containsPoint(ray.origin)) continue;
      const hit = container.bvh.raycastFirst(ray, DoubleSide);
      if (hit?.face && hit.face.normal.dot(ray.direction) > 0) return true;
    }
    return false;
  }
  return contains(a, b) || contains(b, a);
}

/** Route against the same indexed surfaces used for the spacing check. */
export function supportCollisionFromSurfaces(surfaces: Surface[]) {
  const intersectsSpan = triangleClipper();
  function hitsEnvelope(bounds: Box3, planes: ClipPlane[], base: Vector3): boolean {
    return surfaces.some((surface) => bounds.intersectsBox(surface.bounds) && surface.bvh.shapecast({
      intersectsBounds: (node) => {
        if (!bounds.intersectsBox(node)) return false;
        // A tilted branch has a wide bounding box. Reject whole subtrees if
        // even the closest corner is outside one of its clipping planes.
        for (const { normal: n, offset } of planes) {
          const x = (n.x < 0 ? node.max.x : node.min.x) - base.x;
          const y = (n.y < 0 ? node.max.y : node.min.y) - base.y;
          const z = (n.z < 0 ? node.max.z : node.min.z) - base.z;
          if (x * n.x + y * n.y + z * n.z - offset > CONTACT_TOLERANCE) return false;
        }
        return true;
      },
      intersectsTriangle: ({ a, b, c }) => intersectsSpan(a, b, c, planes, base),
    }));
  }

  return {
    footInside(x: number, y: number): boolean {
      const ray = new Ray(new Vector3(x, y, CONTACT_TOLERANCE), new Vector3(0, 0, 1));
      return surfaces.some((surface) => {
        if (!surface.bounds.containsPoint(ray.origin)) return false;
        const first = surface.bvh.raycastFirst(ray, DoubleSide);
        return Boolean(first?.face && first.face.normal.z > 0);
      });
    },
    hits({ start, end, low, high }: SupportSpan, margin = 0): boolean {
      const { length, axis, u, v } = spanFrame(start, end);
      const bounds = new Box3().setFromPoints([start, end]);
      const radius = Math.max(low, high) + CONTACT_TOLERANCE;
      bounds.expandByVector(new Vector3(radius + margin, radius + margin, radius));
      const planes = [{ normal: axis.clone().negate(), offset: 0 }, { normal: axis, offset: length }];
      for (let i = 0; i < SUPPORT_SIDES; i++) {
        const angle = 2 * Math.PI * i / SUPPORT_SIDES;
        const normal = u.clone().multiplyScalar(Math.cos(angle)).addScaledVector(v, Math.sin(angle))
          .addScaledVector(axis, (low - high) / length);
        planes.push({ normal, offset: low });
      }
      for (const plane of planes) plane.offset += margin * Math.hypot(plane.normal.x, plane.normal.y);
      return hitsEnvelope(bounds, planes, start);
    },
    /** Check each band of a horizontal profile, including the parts that widen or curve. */
    hitsProfile({ rings }: SupportProfile, margin: number): boolean {
      for (let i = 1; i < rings.length; i++) {
        const lower = rings[i - 1], upper = rings[i];
        const { x, y, z } = upper.center.clone().sub(lower.center);
        const bounds = new Box3().setFromPoints([lower.center, upper.center]);
        const radius = Math.max(lower.radius, upper.radius) + margin + CONTACT_TOLERANCE;
        bounds.expandByVector(new Vector3(radius, radius, CONTACT_TOLERANCE));
        if (!surfaces.some((surface) => bounds.intersectsBox(surface.bounds))) continue;
        const planes = [{ normal: new Vector3(0, 0, -1), offset: 0 }, { normal: new Vector3(0, 0, 1), offset: z }];
        for (let side = 0; side < PROFILE_SIDES; side++) {
          const angle = 2 * Math.PI * side / PROFILE_SIDES;
          const nx = Math.cos(angle), ny = Math.sin(angle);
          // Shift and widen the side plane continuously between its two horizontal rings.
          const nz = (lower.radius - upper.radius - nx * x - ny * y) / z;
          planes.push({ normal: new Vector3(nx, ny, nz), offset: lower.radius + margin });
        }
        if (hitsEnvelope(bounds, planes, lower.center)) return true;
      }
      return false;
    },
  };
}
