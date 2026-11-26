import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { splitSolid, verifyPartition } from './kernel.ts';
import type { Solid } from './kernel.ts';
import { planeFrame } from './plane.ts';
import type { CutRegion, Plane, Vec3 } from './types.ts';

/** Find a connected half's on-plane cap footprint in model millimeters. */
function capFootprint(body: Manifold, plane: Plane): [number, number, number, number] | null {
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

/** Reject footprints that overlap the region but would need an extra sidewall cut. */
function containsCap(footprint: [number, number, number, number], region: CutRegion): boolean {
  const [left, bottom, right, top] = footprint;
  const minU = region.u - region.width / 2, maxU = region.u + region.width / 2;
  const minV = region.v - region.height / 2, maxV = region.v + region.height / 2;
  if (left > maxU || right < minU || bottom > maxV || top < minV) return false;
  if (left < minU || right > maxU || bottom < minV || top > maxV) {
    throw new Error('The local region crosses part of a cut seam. Enlarge or move the rectangle to enclose a complete seam.');
  }
  return true;
}

/**
 * Split on the full plane temporarily. Keep connected caps inside the rectangle
 * and join the excluded components back across their seams. This deliberately
 * avoids cutting along the sides of the rectangle or leaving an open patch.
 */
export function splitLocal(kernel: ManifoldToplevel, source: Solid, plane: Plane & { region: CutRegion }): [Manifold, Manifold] {
  const { region } = plane;
  if (![region.u, region.v, region.width, region.height].every(Number.isFinite) || region.width <= 0 || region.height <= 0) {
    throw new Error('Set a valid center and positive width and height for the local region.');
  }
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
      (cap && containsCap(cap, region) ? detached : retained).push(component);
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
