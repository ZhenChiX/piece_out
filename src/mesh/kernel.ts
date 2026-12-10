import Module from 'manifold-3d';
import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import type { Bounds, Plane, Vec3 } from './types.ts';
import { planeFrame, projectedRange } from './plane.ts';
import type { ParsedStl } from './stl.ts';

export type Solid = { body: Manifold; bounds: Bounds; volume: number; originalId?: number };

/** A decoded mesh cannot be used for solid operations. Runtime failures propagate separately. */
export class MeshTopologyError extends Error {}

/** Initialize the same kernel for the browser adapter and Node geometry tests. */
export async function loadKernel(wasmUrl?: string): Promise<ManifoldToplevel> {
  const kernel = await Module(wasmUrl ? { locateFile: () => wasmUrl } : undefined);
  kernel.setup();
  return kernel;
}

/** Upload the full indexed mesh. The returned WASM object belongs to the caller. */
export function createSolid(kernel: ManifoldToplevel, mesh: ParsedStl, trackOriginal = false): Solid {
  if (mesh.degenerate) throw new MeshTopologyError('Zero-area triangles must be repaired before cutting.');
  let body: Manifold;
  // Remember which faces predate the cut, even after a rigid pose and a boolean split.
  const originalId = trackOriginal ? kernel.Manifold.reserveIDs(1) : undefined;
  try {
    body = kernel.Manifold.ofMesh(new kernel.Mesh({
      numProp: 3,
      vertProperties: mesh.positions,
      triVerts: mesh.indices,
      runOriginalID: originalId === undefined ? undefined : Uint32Array.of(originalId),
      runIndex: originalId === undefined ? undefined : Uint32Array.of(0, mesh.indices.length),
    }));
  } catch (error) {
    if (error instanceof Error && error.name === 'ManifoldError') {
      throw new MeshTopologyError(`Mesh must be closed with consistent winding. Kernel reported ${error.message}.`);
    }
    throw error;
  }
  const volume = body.volume();
  if (!Number.isFinite(volume) || volume <= 0) {
    body.delete();
    throw new MeshTopologyError('Mesh must enclose a positive volume. Check its winding and scale.');
  }
  return { body, bounds: mesh.bounds, volume, originalId };
}

/** Reject a plane at or outside the input bounds before entering the kernel. */
export function planeNormal(bounds: Bounds, plane: Plane): Vec3 {
  const { n: normal } = planeFrame(plane);
  const [low, high] = projectedRange(bounds, normal);
  if (!(plane.offset > low && plane.offset < high)) {
    throw new Error('Choose a plane inside the model along its current normal.');
  }
  return normal;
}

/** Split the original solid, evaluate both halves, and return two caller-owned handles. */
export function splitSolid(source: Solid, plane: Plane): [Manifold, Manifold] {
  const pieces = splitIntersected(source, plane);
  if (!pieces) throw new Error('The plane did not leave solid geometry on both sides.');
  return pieces;
}

/** A rotated plane can cross a bounding box while missing its solid. Keep such batch targets intact. */
export function splitIntersected(source: Solid, plane: Plane): [Manifold, Manifold] | null {
  const normal = planeNormal(source.bounds, plane);
  const halves = source.body.splitByPlane(normal, plane.offset);
  try {
    if (halves.every((half) => half.status() === 'NoError') && halves.some((half) => half.isEmpty())) {
      halves.forEach((half) => half.delete());
      return null;
    }
    verifyPartition(source, halves);
    return halves;
  } catch (error) {
    halves.forEach((half) => half.delete());
    throw error;
  }
}

/** Verify kernel status, positive volumes, and conservation for either cut mode. */
export function verifyPartition(source: Solid, halves: [Manifold, Manifold]): void {
  const volumes = halves.map((half) => {
    const status = half.status();
    if (status !== 'NoError') throw new Error(`The kernel could not complete the split (${status}).`);
    return half.volume();
  });
  verifyPartitionVolume(source, volumes);
}

/** Apply the same conservation bound to boolean and indexed plane cuts. */
export function verifyPartitionVolume(source: Pick<Solid, 'bounds' | 'volume'>, volumes: number[]): void {
  if (volumes.some((volume) => !Number.isFinite(volume) || volume <= 0)) {
    throw new Error('The plane did not leave solid geometry on both sides.');
  }
  const boxVolume = source.bounds.max.reduce((volume, max, axis) => volume * (max - source.bounds.min[axis]), 1);
  const tolerance = Math.max(source.volume * 1e-4, boxVolume * 1e-8);
  if (Math.abs(volumes[0] + volumes[1] - source.volume) > tolerance) {
    throw new Error('The split exceeded the prototype volume tolerance. Try a different plane.');
  }
}
