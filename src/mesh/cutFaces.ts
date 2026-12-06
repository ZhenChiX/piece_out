import type { Manifold, Mesh } from 'manifold-3d';
import type { Solid } from './kernel.ts';
import { cutFootprintScope, dot, planeFrame } from './plane.ts';
import type { CutFootprint } from './plane.ts';
import type { CutRegion, Plane, Vec2, Vec3 } from './types.ts';

type Point = [number, number];

/** Reuse the world-space perimeter for section matching and connector clearance. */
export function* projectedSeam(seam: Float32Array, frame: ReturnType<typeof planeFrame>): Generator<[Vec2, Vec2]> {
  const { u, v } = frame;
  const at = (i: number): Vec2 => {
    const p: Vec3 = [seam[i], seam[i + 1], seam[i + 2]];
    return [dot(p, u), dot(p, v)];
  };
  for (let i = 0; i < seam.length; i += 6) yield [at(i), at(i + 3)];
}

/** Keep provenance through a pose, split and union. A face on the plane can predate the cut. */
export function sourceFaceIds({ body, originalId = body.originalID() }: Solid): Set<number> {
  return new Set(originalId >= 0 ? [originalId] : body.getMesh().runOriginalID);
}

function* capTriangles(mesh: Mesh, originals: Set<number>): Generator<[number, number, number]> {
  for (let run = 0; run < mesh.runOriginalID.length; run++) {
    if (originals.has(mesh.runOriginalID[run])) continue;
    for (let i = mesh.runIndex[run]; i < mesh.runIndex[run + 1]; i += 3) {
      yield [mesh.triVerts[i], mesh.triVerts[i + 1], mesh.triVerts[i + 2]];
    }
  }
}

/** The XY bounds rule out two separating axes. Test the three triangle edges as well. */
function touchesRectangle([a, b, c]: Point[], region: CutRegion, slack: number): boolean {
  if (cutFootprintScope([Math.min(a[0], b[0], c[0]), Math.min(a[1], b[1], c[1]),
    Math.max(a[0], b[0], c[0]), Math.max(a[1], b[1], c[1])], region, slack) === 'outside') return false;
  const points = [a, b, c];
  return points.every(([x, y], i) => {
    const [nx, ny] = points[(i + 1) % 3];
    const u = y - ny, v = nx - x;
    const distances = points.map(([px, py]) => u * (px - region.u) + v * (py - region.v));
    const reach = (region.width / 2 + slack) * Math.abs(u) + (region.height / 2 + slack) * Math.abs(v);
    return Math.min(...distances) <= reach && Math.max(...distances) >= -reach;
  });
}

/** Scope all new cap faces together. One connected component can have several seams. */
export function scopeCap(body: Manifold, plane: Plane & { region: CutRegion }, originals: Set<number>): 'inside' | 'outside' | 'partial' {
  const { u, v } = planeFrame(plane);
  const mesh = body.getMesh();
  const coords = mesh.vertProperties;
  const bounds = body.boundingBox();
  const slack = Math.max(0.001, ...bounds.min.map(Math.abs), ...bounds.max.map(Math.abs)) * 4e-7 + 1e-7;
  let found = false, contained = true, touches = false;
  for (const face of capTriangles(mesh, originals)) {
    found = true;
    const points = face.map((id): Point => {
      const i = id * mesh.numProp;
      return [coords[i] * u[0] + coords[i + 1] * u[1] + coords[i + 2] * u[2],
        coords[i] * v[0] + coords[i + 1] * v[1] + coords[i + 2] * v[2]];
    });
    const inside = points.every(([x, y]) => Math.abs(x - plane.region.u) <= plane.region.width / 2 + slack &&
      Math.abs(y - plane.region.v) <= plane.region.height / 2 + slack);
    contained &&= inside;
    touches ||= inside || touchesRectangle(points, plane.region, slack);
    if (!contained && touches) return 'partial';
  }
  return found && contained ? 'inside' : 'outside';
}

/** Return a cutter-frame footprint and the actual perimeter, without triangulation diagonals. */
export function cutFace(body: Manifold, plane: Plane, originals: Set<number>): { footprint: CutFootprint; seam: Float32Array } | null {
  const mesh = body.getMesh();
  const { u, v } = planeFrame(plane);
  const coords = mesh.vertProperties;
  const bounds: CutFootprint = [Infinity, Infinity, -Infinity, -Infinity];
  const edges = new Map<string, [number, number]>();
  for (const face of capTriangles(mesh, originals)) {
    for (let j = 0; j < 3; j++) {
      const id = face[j], next = face[(j + 1) % 3];
      const key = id < next ? id + '/' + next : next + '/' + id;
      if (!edges.delete(key)) edges.set(key, [id, next]);
      const i = id * mesh.numProp;
      const x = coords[i] * u[0] + coords[i + 1] * u[1] + coords[i + 2] * u[2];
      const y = coords[i] * v[0] + coords[i + 1] * v[1] + coords[i + 2] * v[2];
      bounds[0] = Math.min(bounds[0], x); bounds[1] = Math.min(bounds[1], y);
      bounds[2] = Math.max(bounds[2], x); bounds[3] = Math.max(bounds[3], y);
    }
  }
  if (!edges.size) return null;
  const seam = new Float32Array(edges.size * 6);
  let cursor = 0;
  for (const edge of edges.values()) for (const id of edge) {
    const i = id * mesh.numProp;
    seam.set(coords.subarray(i, i + 3), cursor);
    cursor += 3;
  }
  return { footprint: bounds, seam };
}
