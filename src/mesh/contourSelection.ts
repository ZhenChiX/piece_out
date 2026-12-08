import { matchesSection } from './cutGuide.ts';
import type { SectionMatch } from './cutGuide.ts';
import { loopsFromEdges, outlineSegments } from './cutOutline.ts';
import { materialSections, sectionAnchor } from './cutSections.ts';
import type { MaterialSection } from './cutSections.ts';
import type { Plane, SuggestedSeam, Vec2 } from './types.ts';

export const ambiguousSeam = 'Two pieces share this seam at mesh precision. Move the plane slightly or pick another seam.';

export class ContourAttachmentError extends Error {
  readonly suggestions: SuggestedSeam[];

  constructor(plane: Plane, sections: MaterialSection[]) {
    super('This piece is still attached.');
    this.suggestions = sections.map((section) => ({ snap: sectionAnchor(plane, section), seam: outlineSegments(plane, section) }));
  }
}

export function sectionEdges(section: MaterialSection): [Vec2, Vec2][] {
  return section.flatMap((loop) => loop.map((point, index): [Vec2, Vec2] => [point, loop[(index + 1) % loop.length]]));
}

/** Return only complete material sections from a cap perimeter. */
export function capSections(edges: [Vec2, Vec2][]): MaterialSection[] {
  const loops = loopsFromEdges(edges);
  if (loops.reduce((count, loop) => count + loop.length, 0) !== edges.length) {
    throw new Error('The picked component has an incomplete cut seam. Move the plane or repair the mesh.');
  }
  return materialSections(loops);
}

/** Picked seams must account for every material section of a detached component.
 * Test its actual cap perimeter so a second rim of a bore belongs to the same seam. */
export function inspectContourCap(edges: [Vec2, Vec2][], matches: SectionMatch[]): {
  matched: number[]; additional: MaterialSection[];
} | null {
  const possible = matches.flatMap((match, index) => matchesSection(match, edges) ? [index] : []);
  if (!possible.length) return null;
  const matched: number[] = [];
  const additional: MaterialSection[] = [];
  for (const section of capSections(edges)) {
    const boundary = sectionEdges(section);
    const approvals = possible.filter((index) => matchesSection(matches[index], boundary));
    if (approvals.length > 1 || approvals.some((index) => matched.includes(index))) throw new Error(ambiguousSeam);
    if (approvals.length) matched.push(approvals[0]);
    else additional.push(section);
  }
  if (matched.length !== possible.length) throw new Error(ambiguousSeam);
  return { matched, additional };
}
