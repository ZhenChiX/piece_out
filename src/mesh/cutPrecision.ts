import type { ManifoldToplevel } from 'manifold-3d';
import { createSolid, MeshTopologyError } from './kernel.ts';
import { meshHealth } from './repair.ts';
import { facetNormal, weldStlOutput } from './stl.ts';
import type { Bounds, IndexedMesh, Plane, ShapeCut } from './types.ts';

export class CutPrecisionError extends Error {}
type StlWeld = ReturnType<typeof weldStlOutput>;
const precisionFailure = 'The cut produced a defect at STL precision. Move the cutter slightly to try again.';
const MAX_COLLAPSED_FACETS = 1024;

/** Check the exact float32 vertex welding that an exported STL will receive. */
export function verifyCutStl(kernel: ManifoldToplevel, mesh: IndexedMesh, stride: number): void {
  validateWeld(kernel, weldStlOutput(mesh, stride));
}

function validateWeld(kernel: ManifoldToplevel, { mesh, mergedVertices, volume }: StlWeld, changedFaces = false): void {
  if (mesh.degenerate || !Number.isFinite(volume) || volume <= 0) throw new CutPrecisionError(precisionFailure);
  // An injective encoding preserves the kernel's verified directed edge
  // incidence. Rewritten faces or actual welds need a fresh topology check.
  if (!mergedVertices && !changedFaces) return;
  const { health } = meshHealth(mesh);
  if (health.boundary || health.nonManifold) throw new CutPrecisionError(precisionFailure);
  try {
    createSolid(kernel, mesh).body.delete();
  } catch (error) {
    if (!(error instanceof MeshTopologyError)) throw error;
    throw new CutPrecisionError(precisionFailure);
  }
}

/** Resolve exactly collapsed facets in the STL's own coordinates. Every
 * surviving vertex stays in place and every nonzero surface stays intact. */
function retriangulateCollapsed({ positions, indices }: IndexedMesh): IndexedMesh | undefined {
  const vertices = positions.length / 3;
  const removed = new Set<number>();
  const oppositeEdges = new Map<number, number>();
  for (let tri = 0; tri < indices.length; tri += 3) {
    const a = indices[tri], b = indices[tri + 1], c = indices[tri + 2];
    const [nx, ny, nz] = facetNormal(positions, a * 3, b * 3, c * 3);
    if (nx || ny || nz) continue;
    removed.add(tri);
    if (a === b || b === c || c === a) continue;
    // For three distinct collinear points, the longest edge contains the
    // middle vertex. Insert that vertex on the adjacent face's opposing edge.
    let longest = 0;
    let edge = 0;
    for (let j = 0; j < 3; j++) {
      const from = indices[tri + j] * 3, to = indices[tri + (j + 1) % 3] * 3;
      const length = (positions[from] - positions[to]) ** 2 + (positions[from + 1] - positions[to + 1]) ** 2 +
        (positions[from + 2] - positions[to + 2]) ** 2;
      if (length > longest) { longest = length; edge = j; }
    }
    const from = indices[tri + edge], to = indices[tri + (edge + 1) % 3];
    const key = to * vertices + from;
    if (oppositeEdges.has(key)) return;
    oppositeEdges.set(key, indices[tri + (edge + 2) % 3]);
  }

  const repaired = new Uint32Array(indices.length + (oppositeEdges.size - removed.size) * 3);
  let cursor = 0;
  // Inserting a point can expose another collapsed edge in a chain. Consume
  // each directed edge once, then verify that the resulting surface is closed.
  function emit(a: number, b: number, c: number): void {
    if (oppositeEdges.size) for (let edge = 0; edge < 3; edge++) {
      const key = a * vertices + b;
      const middle = oppositeEdges.get(key);
      if (middle !== undefined) {
        oppositeEdges.delete(key);
        emit(a, middle, c);
        emit(middle, b, c);
        return;
      }
      [a, b, c] = [b, c, a];
    }
    repaired[cursor++] = a;
    repaired[cursor++] = b;
    repaired[cursor++] = c;
  }
  for (let tri = 0; tri < indices.length; tri += 3) {
    if (!removed.has(tri)) emit(indices[tri], indices[tri + 1], indices[tri + 2]);
  }
  if (oppositeEdges.size) return;
  return { positions, indices: repaired };
}

/** Use the same verified indexed facets for preview and export. Rebuild a
 * collapsed facet's neighborhood only when the original encoding fails. */
export function prepareCutStl(kernel: ManifoldToplevel, mesh: IndexedMesh, stride: number, stitched = false):
  { mesh: IndexedMesh; stride: number; bounds: Bounds; volume: number } {
  const original = weldStlOutput(mesh, stride);
  if (!original.mesh.degenerate) {
    validateWeld(kernel, original, stitched);
    if (stitched) return { mesh: original.mesh, stride: 3, bounds: original.mesh.bounds, volume: original.volume };
    return { mesh, stride, bounds: original.mesh.bounds, volume: original.volume };
  }
  if ((original.mesh.zeroArea ?? 0) > MAX_COLLAPSED_FACETS) throw new CutPrecisionError(precisionFailure);
  const repaired = retriangulateCollapsed(original.mesh);
  if (!repaired?.indices.length) throw new CutPrecisionError(precisionFailure);
  const result = weldStlOutput(repaired, 3);
  validateWeld(kernel, result, true);
  if (!Number.isFinite(original.volume) || original.volume <= 0 ||
      Math.abs(result.volume - original.volume) > original.volume * 1e-7) throw new CutPrecisionError(precisionFailure);
  return { mesh: result.mesh, stride: 3, bounds: result.mesh.bounds, volume: result.volume };
}

/** The retries stay within 0.005 mm and grow enough to clear several float32
 * rounding boundaries without repeatedly solving nearly identical drafts. */
function precisionDeltas(scale: number): number[] {
  const step = Math.max(0.00001, scale * 1e-6);
  const distances = [1, 8, 64].map((factor) => Math.min(0.005, step * factor));
  return [...new Set([...distances, 0.005])].flatMap((shift) => [shift, -shift]);
}

/** Keep the same footprint and landmarks while resolving a quantized plane collision. */
export function precisionCutPlanes(plane: Plane, scale: number): Plane[] {
  return precisionDeltas(scale).map((delta) => ({ ...plane, offset: plane.offset + delta }));
}

/** Move only the depth interval. The outline stays locked to its surface anchors. */
export function precisionCutOutlines(shape: ShapeCut, scale: number): ShapeCut[] {
  return precisionDeltas(scale).map((delta) => ({ ...shape, near: shape.near + delta, far: shape.far + delta }));
}
