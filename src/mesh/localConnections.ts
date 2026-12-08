export type SeamConnection = { positive: number; negative: number; selected: boolean };

/** Join everything the footprint leaves intact. Then assign opposite output
 * labels across each selected seam, starting with the first selected seam. */
export function localComponents(links: SeamConnection[]): [Set<number>, Set<number>] | null {
  const parents = new Map<number, number>();
  function root(id: number): number {
    let current = id;
    while (parents.has(current)) current = parents.get(current)!;
    if (id !== current) parents.set(id, current);
    return current;
  }
  const selected = links.filter((link) => link.selected);
  if (!selected.length) return null;
  for (const { positive, negative, selected } of links) {
    if (selected) continue;
    const a = root(positive), b = root(negative);
    if (a !== b) parents.set(a, b);
  }
  const neighbors = new Map<number, number[]>();
  for (const { positive, negative } of selected) {
    const a = root(positive), b = root(negative);
    if (a === b) return null;
    if (!neighbors.has(a)) neighbors.set(a, []);
    if (!neighbors.has(b)) neighbors.set(b, []);
    neighbors.get(a)!.push(b);
    neighbors.get(b)!.push(a);
  }
  const sides = new Map<number, number>();
  for (const seed of neighbors.keys()) {
    if (sides.has(seed)) continue;
    sides.set(seed, 0);
    const queue = [seed];
    for (let i = 0; i < queue.length; i++) {
      const side = 1 - sides.get(queue[i])!;
      for (const next of neighbors.get(queue[i])!) {
        if (sides.get(next) === side) continue;
        if (sides.has(next)) return null;
        sides.set(next, side);
        queue.push(next);
      }
    }
  }
  const groups = [new Set<number>(), new Set<number>()] as [Set<number>, Set<number>];
  for (const { positive, negative } of links) for (const id of [positive, negative]) {
    const side = sides.get(root(id));
    if (side !== undefined) groups[side].add(id);
  }
  return groups;
}
