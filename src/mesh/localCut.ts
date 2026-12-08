import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { cutFace, projectedSeam, scopeCap, sourceFaceIds } from './cutFaces.ts';
import { lostSection } from './cutGuide.ts';
import type { SectionMatch } from './cutGuide.ts';
import { ambiguousSeam, capSections, ContourAttachmentError, inspectContourCap } from './contourSelection.ts';
import { sectionBounds } from './cutSections.ts';
import type { MaterialSection } from './cutSections.ts';
import { splitSolid, verifyPartition } from './kernel.ts';
import type { Solid } from './kernel.ts';
import { rejoinLocalCut } from './localRejoin.ts';
import { cutFootprintScope, noCutSeam, partialCutSeam, planeFrame, validateCutRegion } from './plane.ts';
import type { CutRegion, CutSide, Plane } from './types.ts';

type Candidate = { index: number; detached: Manifold[]; retained: Manifold[]; partial: Manifold[]; cavity: boolean;
  volume: number; piece?: Manifold; picked: Set<number>; additional: MaterialSection[] };

/** Verify all picked sections before allowing the exact piece to leave the remainder. */
function contourScope(piece: Manifold, plane: Plane, originals: Set<number>, matches: SectionMatch[], candidate: Candidate) {
  const face = cutFace(piece, plane, originals);
  const cap = face && inspectContourCap([...projectedSeam(face.seam, planeFrame(plane))], matches);
  if (!cap) return 'outside';
  for (const index of cap.matched) {
    if (candidate.picked.has(index)) throw new Error(ambiguousSeam);
    candidate.picked.add(index);
  }
  candidate.additional.push(...cap.additional);
  return 'inside';
}

/** Split temporarily at the full plane. Detach only connected pieces whose entire new
 * cap is inside the rectangle. Keep partially covered neighbors joined to the remainder.
 * Automatic picks the smaller eligible side by volume. The caller owns both outputs. */
export function splitLocal(kernel: ManifoldToplevel, source: Solid, plane: Plane & { region: CutRegion },
  originals = sourceFaceIds(source), matches?: SectionMatch[]): { halves: [Manifold, Manifold]; detached: CutSide; partial: boolean } {
  validateCutRegion(plane.region);
  const halves = splitSolid(source, plane);
  const components: Manifold[] = [];
  const bySide = new Map<number, Manifold[]>();
  const cavityPieces: Manifold[] = [];
  let result: [Manifold, Manifold] | undefined;
  function decompose(index: number): Manifold[] {
    const existing = bySide.get(index);
    if (existing) return existing;
    const pieces = halves[index].decompose();
    components.push(...pieces);
    bySide.set(index, pieces);
    return pieces;
  }
  try {
    const sides = plane.region.side === 'auto' ? [0, 1] : [plane.region.side === 'negative' ? 1 : 0];
    const candidates = sides.map((index): Candidate => {
      const candidate: Candidate = { index, detached: [], retained: [halves[1 - index]], partial: [],
        cavity: false, volume: 0, picked: new Set(), additional: [] };
      for (const piece of decompose(index)) {
        const volume = piece.volume();
        const scope = matches ? volume > 0 ? contourScope(piece, plane, originals, matches, candidate) : 'outside'
          : scopeCap(piece, plane, originals);
        if (volume > 0 && scope === 'inside') {
          candidate.detached.push(piece);
          candidate.volume += volume;
        } else {
          candidate.retained.push(piece);
          if (scope === 'partial') candidate.partial.push(piece);
          candidate.cavity ||= volume < 0;
        }
      }
      if (candidate.cavity && candidate.detached.length && !candidate.additional.length) {
        // A fully enclosed void decomposes as a negative shell with no cap. Recover
        // the material inside the selected mask before comparing candidate volumes.
        const mask = kernel.Manifold.union(candidate.detached);
        try {
          candidate.piece = halves[index].intersect(mask);
          cavityPieces.push(candidate.piece);
          candidate.volume = candidate.piece.volume();
        } finally {
          mask.delete();
        }
      }
      return candidate;
    });
    const best = candidates.filter(({ detached, picked }) => detached.length && (!matches || picked.size === matches.length))
      .sort((a, b) => a.additional.length - b.additional.length || a.volume - b.volume)[0];
    // A retained component can connect an enclosed tip seam to a crossing
    // outside the rectangle. Account for those seams before accepting one side.
    const missedSeam = !matches && best?.partial.some((piece) => {
      const face = cutFace(piece, plane, originals);
      return face && capSections([...projectedSeam(face.seam, planeFrame(plane))]).some(([outer]) =>
        cutFootprintScope(sectionBounds(outer), plane.region) === 'inside');
    });
    if ((!best || best.additional.length || missedSeam) && (matches || candidates.some(({ partial }) => partial.length))) {
      const scoped = rejoinLocalCut(kernel, source, plane, originals, [decompose(0), decompose(1)], matches);
      if (scoped) {
        result = scoped.halves;
        verifyPartition(source, result);
        return scoped;
      }
    }
    if (!best) throw new Error(matches ? matches.length > 1 ? 'The picked seams do not bound a piece on this side. Choose a detach side or move the plane.'
      : lostSection : candidates.some(({ partial }) => partial.length) ? partialCutSeam : noCutSeam);
    if (best.additional.length) throw new ContourAttachmentError(plane, best.additional);
    if (missedSeam) throw new Error('The enclosed seams cannot split the model into two pieces. Resize the rectangle or pick a seam in Contour.');

    const first = best.piece ?? kernel.Manifold.union(best.detached);
    if (best.piece) cavityPieces.splice(cavityPieces.indexOf(best.piece), 1);
    try {
      const second = best.cavity ? source.body.subtract(first) : kernel.Manifold.union(best.retained);
      result = best.index === 0 ? [first, second] : [second, first];
    } catch (error) {
      first.delete();
      throw error;
    }
    verifyPartition(source, result);
    return { halves: result, detached: best.index === 0 ? 'positive' : 'negative', partial: best.partial.length > 0 };
  } catch (error) {
    result?.forEach((body) => body.delete());
    throw error;
  } finally {
    cavityPieces.forEach((body) => body.delete());
    components.forEach((body) => body.delete());
    halves.forEach((body) => body.delete());
  }
}
