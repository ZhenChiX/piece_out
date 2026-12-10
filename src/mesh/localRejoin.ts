import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { capSections, sectionEdges } from './contourSelection.ts';
import { cutFace, projectedSeam } from './cutFaces.ts';
import { matchesSection, sectionMatch } from './cutGuide.ts';
import type { SectionMatch } from './cutGuide.ts';
import { sectionBounds } from './cutSections.ts';
import type { Solid } from './kernel.ts';
import { localComponents } from './localConnections.ts';
import type { SeamConnection } from './localConnections.ts';
import { cutFootprintScope, planeFrame } from './plane.ts';
import type { CutRegion, CutSide, Plane } from './types.ts';

/** A localized split can leave both outputs crossing the original plane. Match
 * the two copies of each cap, then rejoin every crossing outside the footprint. */
export function rejoinLocalCut(kernel: ManifoldToplevel, source: Solid, plane: Plane & { region: CutRegion },
  originals: Set<number>, halves: [Manifold[], Manifold[]], matches?: SectionMatch[]):
  { halves: [Manifold, Manifold]; detached: CutSide; partial: boolean } | null {
  const pieces = halves.flat();
  const volumes = pieces.map((piece) => piece.volume());
  const frame = planeFrame(plane);
  const slack = Math.max(0.0003, Math.max(...source.bounds.min.map(Math.abs), ...source.bounds.max.map(Math.abs)) * 1.2e-6);
  const caps = pieces.flatMap((piece, id) => {
    const face = volumes[id] > 0 && cutFace(piece, plane, originals);
    return face ? capSections([...projectedSeam(face.seam, frame)]).map((section) => ({
      id, outline: section[0], bounds: sectionBounds(section[0]), edges: sectionEdges(section),
    })) : [];
  });
  const negatives = caps.filter(({ id }) => id >= halves[0].length);
  const paired = new Set<(typeof negatives)[number]>();
  const picked = new Set<number>();
  const links: (SeamConnection & { order: number })[] = [];
  let partial = false;
  for (const cap of caps) {
    if (cap.id >= halves[0].length) break;
    const opposite = sectionMatch(cap.outline, slack);
    const other = negatives.filter((negative) =>
      negative.bounds.every((bound, axis) => Math.abs(bound - cap.bounds[axis]) <= slack) &&
      matchesSection(opposite, negative.edges));
    if (other.length !== 1 || paired.has(other[0])) return null;
    paired.add(other[0]);
    let order = -1;
    if (matches) {
      const approvals = matches.flatMap((match, index) => matchesSection(match, cap.edges) ? [index] : []);
      if (approvals.length > 1 || approvals.some((index) => picked.has(index))) return null;
      if (approvals.length) { order = approvals[0]; picked.add(order); }
    } else {
      const scope = cutFootprintScope(cap.bounds, plane.region, slack);
      if (scope === 'inside') order = 0;
      partial ||= scope === 'partial';
    }
    links.push({ positive: cap.id, negative: other[0].id, selected: order >= 0, order });
  }
  if (paired.size !== negatives.length || matches && picked.size !== matches.length) return null;
  const groups = localComponents(links.sort((a, b) => a.order - b.order));
  if (!groups) return null;
  const cavity = volumes.some((volume) => volume < 0);
  const drafts: Manifold[] = [];
  try {
    function build(ids: Set<number>): Manifold {
      const union = kernel.Manifold.union(pieces.filter((_, id) => ids.has(id)));
      if (!cavity) return union;
      try { return source.body.intersect(union); }
      finally { union.delete(); }
    }
    const groupVolumes = groups.map((ids) => {
      if (cavity) {
        const draft = build(ids);
        drafts.push(draft);
        return draft.volume();
      }
      return volumes.reduce((sum, volume, id) => sum + (ids.has(id) ? volume : 0), 0);
    });
    const side = plane.region.side === 'auto' ? Number(groupVolumes[1] < groupVolumes[0]) : Number(plane.region.side === 'negative');
    const first = drafts[side] ?? build(groups[side]);
    try {
      const remainder = cavity ? source.body.subtract(first)
        : kernel.Manifold.union(pieces.filter((_, id) => !groups[side].has(id)));
      if (cavity) drafts.splice(side, 1);
      return { halves: side === 0 ? [first, remainder] : [remainder, first],
        detached: side === 0 ? 'positive' : 'negative', partial };
    } catch (error) {
      if (!cavity) first.delete();
      throw error;
    }
  } finally {
    drafts.forEach((draft) => draft.delete());
  }
}
