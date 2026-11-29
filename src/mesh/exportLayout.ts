import type { Target, ThreeMfLayout } from './types.ts';

/** Keep separate mesh resources while deciding which build items travel together. */
export function exportAssemblies<T extends Pick<Target, 'id' | 'name' | 'supportFor'>>(parts: T[], layout: ThreeMfLayout) {
  const byId = new Map(parts.map((part) => [part.id, part]));
  const paired = new Set(parts.flatMap(({ supportFor }) => supportFor && byId.has(supportFor) ? [supportFor] : []));
  const groups = new Map<string, { id: string; name: string; assembly: boolean; parts: T[] }>();
  for (const part of parts) {
    const owner = byId.get(part.supportFor ?? part.id) ?? part;
    const together = layout === 'assembly' && parts.length > 1;
    const id = together ? 'pieceout-assembly' : owner.id;
    let group = groups.get(id);
    if (!group) {
      group = { id, name: together ? 'PieceOut assembly' : owner.name, assembly: together || paired.has(owner.id), parts: [] };
      groups.set(id, group);
    }
    group.parts.push(part);
  }
  return [...groups.values()];
}
