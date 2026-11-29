import type { SupportSpan } from './supportCollision.ts';
import { branchProfile, profileVolume } from './supportGeometry.ts';
import type { SupportProfile, SupportRing } from './supportGeometry.ts';
import { clearStem } from './supportRoutes.ts';
import type { SupportCollision } from './supportRoutes.ts';
import type { SupportSettings } from './supportSettings.ts';
import type { Vec3 } from './types.ts';

export type RoutedSupportTree = {
  trunk: SupportProfile;
  branches: SupportProfile[];
  needles: SupportSpan[];
  contacts: Vec3[];
  /** Number of independent plate stems carried by this root before consolidation. */
  load: number;
};

const JOIN_OVERLAP = 0.12;
const MAX_PAIRS = 320;

/** Cut the original stem below every attachment, then reuse its exact route above the cut. */
function handoff(tree: RoutedSupportTree, z: number): { neck: SupportRing; upper: SupportRing[] } {
  const { rings } = tree.trunk;
  const i = rings.findIndex(({ center }) => center.z > z);
  const low = rings[i - 1], high = rings[i];
  const t = (z - low.center.z) / (high.center.z - low.center.z);
  return {
    neck: { center: low.center.clone().lerp(high.center, t).setZ(z), radius: low.radius + (high.radius - low.radius) * t },
    upper: rings.slice(i),
  };
}

function firstAttachment({ trunk, branches, needles }: RoutedSupportTree): number {
  return Math.min(trunk.rings.at(-1)!.center.z, ...branches.map(({ rings }) => rings[0].center.z),
    ...needles.map(({ start }) => start.z));
}

/** Replace lower shafts with an area-scaled, flared trunk where both new fork branches fit.
 * The original contact geometry stays fixed. Material estimates count overlap conservatively. */
function joinPair(a: RoutedSupportTree, b: RoutedSupportTree, attachmentZ: number, settings: SupportSettings,
  collision: SupportCollision, lean: number): RoutedSupportTree | undefined {
  const diameter = settings.trunkDiameter;
  const base = (tree: RoutedSupportTree) => tree.trunk.rings[0];
  const bodyRadius = (tree: RoutedSupportTree) => tree.trunk.rings.at(-1)!.radius;
  const radiusA = bodyRadius(a), radiusB = bodyRadius(b);
  // The model uses solid loft geometry. Load sharing sets a lower radius bound and
  // avoids replacing two slender shafts with a thin shared column.
  const load = a.load + b.load;
  const trunkRadius = Math.max(diameter / 2 * Math.sqrt(load), Math.hypot(radiusA, radiusB));
  if (trunkRadius > diameter * 1.15) return;
  const originalVolume = profileVolume(a.trunk) + profileVolume(b.trunk);
  const topZ = attachmentZ - Math.max(0.5, settings.branchDiameter * 0.4);

  for (const height of [topZ, topZ * 0.8, topZ * 0.62]) {
    const [left, right] = [handoff(a, height), handoff(b, height)];
    for (const offset of [0.5, 0.32, 0.68]) {
      const center = base(a).center.clone().lerp(base(b).center, offset);
      const drift = Math.max(...[left.neck, right.neck].map(({ center: neck }) => Math.hypot(neck.x - center.x, neck.y - center.y)));
      const rise = Math.max(1.1, drift / lean * 1.08);
      const forkZ = height - rise;
      if (forkZ < Math.max(diameter * 2.5, height * 0.32) || Math.hypot(rise, drift) + JOIN_OVERLAP > settings.branchLength) continue;
      center.z = forkZ;
      const neckRadius = Math.min(trunkRadius, Math.hypot(left.neck.radius, right.neck.radius));
      const trunk = clearStem({ center, radius: neckRadius }, trunkRadius, settings.clearance, collision);
      if (!trunk) continue;
      const main = branchProfile(center, left.neck.center, neckRadius, left.neck.radius, lean);
      const secondStart = center.clone().setZ(forkZ - JOIN_OVERLAP);
      const side = branchProfile(secondStart, right.neck.center, Math.min(neckRadius * 0.72, right.neck.radius), right.neck.radius, lean);
      const length = ({ rings }: SupportProfile) => rings.slice(1).reduce((sum, ring, i) => sum + ring.center.distanceTo(rings[i].center), 0);
      const sideProfile = { rings: [...side.rings, ...right.upper] };
      if (length(main) > settings.branchLength || length(sideProfile) > settings.branchLength) continue;
      if (collision.hitsProfile(main, settings.clearance) || collision.hitsProfile(side, settings.clearance)) continue;
      const merged = { rings: [...trunk.rings, ...main.rings.slice(1), ...left.upper] };
      if (profileVolume(merged) + profileVolume(sideProfile) >= originalVolume) continue;
      return {
        trunk: merged, branches: [...a.branches, sideProfile, ...b.branches],
        needles: [...a.needles, ...b.needles], contacts: [...a.contacts, ...b.contacts], load,
      };
    }
  }
}

/** Compact neighboring routes after contact coverage is settled. Bound the pair checks
 * and keep each original tree whenever a merge is too short, wide, or obstructed. */
export function mergeSupportRoots(roots: RoutedSupportTree[], settings: SupportSettings, collision: SupportCollision): RoutedSupportTree[] {
  if (roots.length < 2 || !settings.branchAngle) return roots;
  const angle = settings.branchAngle * Math.PI / 180;
  const distanceLimit = 2 * settings.branchLength * Math.sin(angle);
  const minimumHeight = settings.trunkDiameter * 3;
  let forest = roots;
  let remaining = MAX_PAIRS;
  for (let pass = 0; pass < 3 && remaining; pass++) {
    const stems = forest.map((tree) => ({ tree, z: firstAttachment(tree), base: tree.trunk.rings[0].center }));
    const pairs: { a: RoutedSupportTree; b: RoutedSupportTree; z: number; distance: number }[] = [];
    for (let i = 0; i < stems.length; i++) {
      const a = stems[i];
      if (a.z <= minimumHeight) continue;
      for (let j = i + 1; j < stems.length; j++) {
        const b = stems[j];
        const z = Math.min(a.z, b.z);
        const distance = a.base.distanceTo(b.base);
        if (z > minimumHeight && distance <= distanceLimit) pairs.push({ a: a.tree, b: b.tree, z, distance });
      }
    }
    pairs.sort((a, b) => a.distance - b.distance || b.z - a.z);
    const consumed = new Set<RoutedSupportTree>();
    const merged: RoutedSupportTree[] = [];
    for (const { a, b, z } of pairs) {
      if (!remaining) break;
      if (consumed.has(a) || consumed.has(b)) continue;
      remaining--;
      const joined = joinPair(a, b, z, settings, collision, Math.tan(angle));
      if (!joined) continue;
      consumed.add(a);
      consumed.add(b);
      merged.push(joined);
    }
    if (!merged.length) break;
    forest = [...forest.filter((tree) => !consumed.has(tree)), ...merged];
  }
  return forest;
}
