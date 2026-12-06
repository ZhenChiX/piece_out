import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { cutFace, projectedSeam, scopeCap, sourceFaceIds } from './cutFaces.ts';
import { lostSection, matchesSection } from './cutGuide.ts';
import type { SectionMatch } from './cutGuide.ts';
import { splitSolid, verifyPartition } from './kernel.ts';
import type { Solid } from './kernel.ts';
import { noCutSeam, partialCutSeam, planeFrame, validateCutRegion } from './plane.ts';
import type { CutRegion, CutSide, Plane } from './types.ts';

type Candidate = { index: number; detached: Manifold[]; retained: Manifold[]; partial: boolean; cavity: boolean; volume: number; piece?: Manifold };

/** Split temporarily at the full plane. Detach only connected pieces whose entire new
 * cap is inside the rectangle. Keep partially covered neighbors joined to the remainder.
 * Automatic picks the smaller eligible side by volume. The caller owns both outputs. */
export function splitLocal(kernel: ManifoldToplevel, source: Solid, plane: Plane & { region: CutRegion },
  originals = sourceFaceIds(source), match?: SectionMatch): { halves: [Manifold, Manifold]; detached: CutSide; partial: boolean } {
  validateCutRegion(plane.region);
  const frame = planeFrame(plane);
  const halves = splitSolid(source, plane);
  const components: Manifold[] = [];
  const cavityPieces: Manifold[] = [];
  let result: [Manifold, Manifold] | undefined;
  try {
    const sides = plane.region.side === 'auto' ? [0, 1] : [plane.region.side === 'negative' ? 1 : 0];
    const candidates = sides.map((index): Candidate => {
      const candidate: Candidate = { index, detached: [], retained: [halves[1 - index]], partial: false, cavity: false, volume: 0 };
      const pieces = halves[index].decompose();
      components.push(...pieces);
      for (const piece of pieces) {
        const volume = piece.volume();
        const face = match && volume > 0 ? cutFace(piece, plane, originals) : null;
        const scope = match ? face && matchesSection(match, projectedSeam(face.seam, frame)) ? 'inside' : 'outside'
          : scopeCap(piece, plane, originals);
        if (volume > 0 && scope === 'inside') {
          candidate.detached.push(piece);
          candidate.volume += volume;
        } else {
          candidate.retained.push(piece);
          candidate.partial ||= scope === 'partial';
          candidate.cavity ||= volume < 0;
        }
      }
      if (match && candidate.detached.length > 1) throw new Error('Two pieces share this seam at mesh precision. Move the plane slightly or pick another seam.');
      if (candidate.cavity && candidate.detached.length) {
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
    const best = candidates.filter(({ detached }) => detached.length).sort((a, b) => a.volume - b.volume)[0];
    if (!best) throw new Error(match ? lostSection : candidates.some(({ partial }) => partial) ? partialCutSeam : noCutSeam);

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
    return { halves: result, detached: best.index === 0 ? 'positive' : 'negative', partial: best.partial };
  } catch (error) {
    result?.forEach((body) => body.delete());
    throw error;
  } finally {
    cavityPieces.forEach((body) => body.delete());
    components.forEach((body) => body.delete());
    halves.forEach((body) => body.delete());
  }
}
