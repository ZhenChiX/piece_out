import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { splitSolid, verifyPartition } from './kernel.ts';
import type { Solid } from './kernel.ts';
import { containsCutSeam, planeFrame, validateCutRegion } from './plane.ts';
import type { CutFootprint } from './plane.ts';
import type { CutRegion, Plane, Vec3 } from './types.ts';

/** Find a connected half's on-plane cap footprint in model millimeters. */
function capFootprint(body: Manifold, plane: Plane): CutFootprint | null {
  const mesh = body.getMesh();
  const { n, u, v } = planeFrame(plane);
  const coords = mesh.vertProperties;
  const bounds = body.boundingBox();
  // The kernel returns float32 vertices. Account for cancellation at large world coordinates.
  const epsilon = Math.max(1e-7, ...bounds.min.map(Math.abs), ...bounds.max.map(Math.abs)) * 3e-7 + 1e-7;
  function coordinate(index: number, direction: Vec3): number {
    return coords[index] * direction[0] + coords[index + 1] * direction[1] + coords[index + 2] * direction[2];
  }
  let left = Infinity, bottom = Infinity, right = -Infinity, top = -Infinity;
  for (let i = 0; i < mesh.triVerts.length; i += 3) {
    const a = mesh.triVerts[i] * mesh.numProp, b = mesh.triVerts[i + 1] * mesh.numProp, c = mesh.triVerts[i + 2] * mesh.numProp;
    if (Math.abs(coordinate(a, n) - plane.offset) > epsilon ||
        Math.abs(coordinate(b, n) - plane.offset) > epsilon ||
        Math.abs(coordinate(c, n) - plane.offset) > epsilon) continue;
    for (const index of [a, b, c]) {
      const x = coordinate(index, u), y = coordinate(index, v);
      left = Math.min(left, x); right = Math.max(right, x);
      bottom = Math.min(bottom, y); top = Math.max(top, y);
    }
  }
  return left < right && bottom < top ? [left, bottom, right, top] : null;
}

/**
 * Split on the full plane temporarily. Keep connected caps inside the rectangle
 * and join the excluded components back across their seams. This deliberately
 * avoids cutting along the sides of the rectangle or leaving an open patch.
 */
export function splitLocal(kernel: ManifoldToplevel, source: Solid, plane: Plane & { region: CutRegion }): [Manifold, Manifold] {
  const { region } = plane;
  validateCutRegion(region);
  const halves = splitSolid(source, plane);
  const detach = region.side === 'negative' ? 1 : 0;
  const components: Manifold[] = [];
  const detached: Manifold[] = [];
  const retained: Manifold[] = [halves[1 - detach]];
  let result: [Manifold, Manifold] | undefined;
  try {
    components.push(...halves[detach].decompose());
    for (const component of components) {
      const cap = capFootprint(component, plane);
      (cap && containsCutSeam(cap, region) ? detached : retained).push(component);
    }
    if (!detached.length) {
      throw new Error('The local region contains no complete cut seam on that side. Move or enlarge it, or switch sides.');
    }
    const first = kernel.Manifold.union(detached);
    try {
      const second = kernel.Manifold.union(retained);
      result = detach === 0 ? [first, second] : [second, first];
    } catch (error) {
      first.delete();
      throw error;
    }
    verifyPartition(source, result);
    return result;
  } catch (error) {
    result?.forEach((body) => body.delete());
    throw error;
  } finally {
    components.forEach((body) => body.delete());
    halves.forEach((body) => body.delete());
  }
}
