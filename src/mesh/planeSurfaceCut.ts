import type { ManifoldToplevel } from 'manifold-3d';
import { ContourAttachmentError } from './contourSelection.ts';
import { lostSection } from './cutGuide.ts';
import { CutPrecisionError, precisionCutPlanes } from './cutPrecision.ts';
import { createSolid, MeshTopologyError, verifyPartitionVolume } from './kernel.ts';
import type { Solid } from './kernel.ts';
import { CrossedCutSeamError, splitOpenSurface, SurfaceCutError } from './openCut.ts';
import { planeFrame, projectedRange } from './plane.ts';
import { weldStlOutput } from './stl.ts';
import type { ParsedStl } from './stl.ts';
import type { IndexedMesh, Plane } from './types.ts';

export function canFallbackPlaneCut(error: unknown): boolean {
  return error instanceof SurfaceCutError || error instanceof CutPrecisionError ||
    error instanceof Error && error.message === lostSection;
}

/** Use the authored triangles to clip a flat plane. Verify the welded STL
 * geometry of both pieces before handing any geometry to the preview. */
export function splitClosedSurface(kernel: ManifoldToplevel, mesh: ParsedStl, source: Pick<Solid, 'bounds' | 'volume'>,
  plane: Plane, retry: boolean, onRetry?: (index: number, count: number) => void) {
  function attempt(candidate: Plane, reuseRoundedEndpoints = false, checkPickedRims = false) {
    const cut = splitOpenSurface(kernel, mesh, candidate, { closed: true, reuseRoundedEndpoints, checkPickedRims });
    if (!cut) return null;
    function check(half: IndexedMesh) {
      const { mesh: welded, volume } = weldStlOutput(half, 3);
      try { createSolid(kernel, welded).body.delete(); }
      catch (error) {
        if (!(error instanceof MeshTopologyError)) throw error;
        throw new CutPrecisionError('The cut seam needs a precision adjustment to produce two closed pieces.');
      }
      return { mesh: welded, bounds: welded.bounds, volume, stride: 3 };
    }
    const halves = [check(cut.halves[0]), check(cut.halves[1])] as const;
    try { verifyPartitionVolume(source, halves.map(({ volume }) => volume)); }
    catch (error) { throw new SurfaceCutError(error instanceof Error ? error.message : String(error)); }
    const smaller = halves[1].volume < halves[0].volume ? 'negative' : 'positive';
    const detached = candidate.region?.side === 'auto' ? smaller : cut.detached;
    return { ...cut, halves, detached, plane: candidate };
  }
  try {
    return attempt(plane);
  } catch (error) {
    if (!(error instanceof CutPrecisionError) && !(error instanceof CrossedCutSeamError)) throw error;
    if (error instanceof CutPrecisionError) {
      try {
        const result = attempt(plane, true);
        if (result) return result;
      } catch (collision) {
        if (!skippableCandidate(collision)) throw collision;
      }
    }
    if (!retry) throw error;
    const [min, max] = projectedRange(source.bounds, planeFrame(plane).n);
    const scale = Math.max(Math.abs(plane.offset), ...source.bounds.min.map(Math.abs), ...source.bounds.max.map(Math.abs));
    // Crossed rims need room to move past actual surface intersections, while
    // the tracked Local landmarks continue to govern which sections may cut.
    const width = plane.region ? Math.min(plane.region.width, plane.region.height) : max - min;
    const span = Math.min(0.25, width * 0.04);
    const crossed = error instanceof CrossedCutSeamError;
    const candidates = crossed
      ? [...new Set([Math.min(0.005, span / 5), span / 5, span])].flatMap((distance) => [distance, -distance])
        .map((shift) => ({ ...plane, offset: plane.offset + shift }))
      : precisionCutPlanes(plane, scale);
    for (const [index, candidate] of candidates.entries()) {
      if (candidate.offset <= min || candidate.offset >= max) continue;
      onRetry?.(index, candidates.length);
      try {
        const result = attempt(candidate, true, crossed);
        if (result) return result;
      } catch (next) {
        if (!skippableCandidate(next)) throw next;
      }
    }
    throw error;
  }
}

function skippableCandidate(error: unknown): boolean {
  return canFallbackPlaneCut(error) || error instanceof ContourAttachmentError ||
    error instanceof Error && error.message.startsWith('Picked seams meet at this plane.');
}
