import type { ManifoldToplevel } from 'manifold-3d';
import { createSolid, MeshTopologyError } from './kernel.ts';
import { meshHealth } from './repair.ts';
import { weldStlOutput } from './stl.ts';
import type { IndexedMesh, Plane } from './types.ts';

export class CutPrecisionError extends Error {}

/** Check the exact float32 vertex welding that an exported STL will receive. */
export function verifyCutStl(kernel: ManifoldToplevel, mesh: IndexedMesh, stride: number): void {
  const message = 'The cut produced a defect at STL precision. Move the plane slightly and preview it again.';
  const { mesh: welded, mergedVertices, volume } = weldStlOutput(mesh, stride);
  if (welded.degenerate || !Number.isFinite(volume) || volume <= 0) throw new CutPrecisionError(message);
  // An injective encoding preserves the kernel's verified directed edge
  // incidence. Only actual welds can create new boundaries or shared edges.
  if (!mergedVertices) return;
  const { health } = meshHealth(welded);
  if (health.boundary || health.nonManifold) throw new CutPrecisionError(message);
  try {
    createSolid(kernel, welded).body.delete();
  } catch (error) {
    if (!(error instanceof MeshTopologyError)) throw error;
    throw new CutPrecisionError(message);
  }
}

/** Keep the same footprint and landmarks while resolving a quantized plane collision. */
export function precisionCutPlanes(plane: Plane, scale: number): Plane[] {
  const step = Math.min(0.005, Math.max(0.00001, scale * 1e-6));
  return [step, -step].map((delta) => ({ ...plane, offset: plane.offset + delta }));
}
