import { Vector3 } from 'three';
import { supportCollision } from './supportCollision.ts';
import { checkSupportPlate, supportContacts } from './supportContacts.ts';
import { branchProfile, profileVolume } from './supportGeometry.ts';
import type { SupportProfile, SupportRing } from './supportGeometry.ts';
import { clearStem, detourStem } from './supportRoutes.ts';
import type { SupportCollision } from './supportRoutes.ts';
import { validateOrganicSettings } from './supportSettings.ts';
import type { OrganicSettings } from './supportSettings.ts';
import type { SupportPlan } from './supports.ts';
import type { IndexedMesh, Vec3 } from './types.ts';

type Tip = { point: Vec3; center: Vector3 };
type Tree = { trunk: SupportProfile; limbs: SupportProfile[]; contacts: Vec3[]; growth: number };

const FORK_OVERLAP = 0.12;
const MIN_RISE = 0.55;
const BED_JOIN_HEIGHT = 0.25;

/** Route plate-rooted organic trees in world mm. Nearby contact nodes descend to a
 * shared fork where both paths and its trunk fit. Further contacts can join a rooted
 * limb. Prusa Organic's downward propagation and merge windows inform the approach.
 * Each accepted route becomes horizontal lofts, including the branch ends at contacts.
 */
export function planOrganicSupports(mesh: IndexedMesh, obstacles: IndexedMesh[], settings: OrganicSettings,
  preparedCollision?: SupportCollision): SupportPlan {
  validateOrganicSettings(settings);
  checkSupportPlate(mesh);
  const { overhangAngle, zGap, clearance, trunkDiameter, contactDiameter, branchAngle, mergeDistance } = settings;
  const { contacts, spacing } = supportContacts(mesh, overhangAngle, settings.spacing, zGap);
  const collision = preparedCollision ?? supportCollision([mesh, ...obstacles]);
  const trunkRadius = trunkDiameter / 2;
  const tipRadius = contactDiameter / 2;
  const lean = Math.tan(branchAngle * Math.PI / 180);
  const canMerge = lean > 0 && mergeDistance > 0;
  const tips = contacts.map(contactTip);
  const trees: Tree[] = [];
  const remaining = new Set(tips);
  const budget = { remaining: 14_000 };
  const distanceXY = (a: Vector3, b: Vector3) => Math.hypot(a.x - b.x, a.y - b.y);

  /** A flat branch cap under a slope must clear the lowest surface across its disk.
   * Search a small neighborhood under the sample and keep the vertical air gap.
   * A route reaching farther down still has to pass the full BVH envelope test. */
  function contactTip(point: Vec3): Tip {
    const [x, y, sampleZ] = point;
    const top = sampleZ - 0.0001;
    const bottom = Math.max(zGap, top - Math.min(3, 1.6 * (tipRadius + clearance)));
    const ring = (z: number): SupportRing => ({ center: new Vector3(x, y, z), radius: tipRadius });
    const lower = ring(bottom);
    let surface = sampleZ;
    if (top > bottom && collision.hitsProfile({ rings: [lower, ring(top)] }, clearance)) {
      let lo = bottom, hi = top;
      for (let i = 0; i < 8; i++) {
        const z = (lo + hi) / 2;
        if (collision.hitsProfile({ rings: [lower, ring(z)] }, clearance)) hi = z;
        else lo = z;
      }
      surface = lo;
    }
    return { point, center: new Vector3(x, y, surface - zGap) };
  }

  function routeLimb(anchor: SupportRing, tip: Tip): SupportProfile | undefined {
    const rise = tip.center.z - anchor.center.z;
    if (rise < MIN_RISE || distanceXY(anchor.center, tip.center) > rise * lean) return;
    const profile = branchProfile(anchor.center, tip.center, anchor.radius, tipRadius, lean);
    if (!collision.hitsProfile(profile, clearance)) return profile;
  }

  function rooted(trunk: SupportProfile, limbs: SupportProfile[], connected: Tip[]): void {
    trees.push({ trunk, limbs, contacts: connected.map(({ point }) => point), growth: 0 });
    connected.forEach((tip) => remaining.delete(tip));
  }

  /** Test intersections over full-width limb bands and verify a route below the fork. */
  function fork(a: Tip): boolean {
    const neighbors = [...remaining].filter((b) => b !== a && distanceXY(a.center, b.center) <= mergeDistance &&
      Math.abs(a.center.z - b.center.z) <= mergeDistance);
    neighbors.sort((b, c) => a.center.distanceToSquared(b.center) - a.center.distanceToSquared(c.center));
    for (const b of neighbors.slice(0, 8)) {
      const center = a.center.clone().lerp(b.center, 0.5);
      const run = distanceXY(a.center, center);
      const z = Math.min(a.center.z, b.center.z) - Math.max(1, run / lean * 1.25);
      if (z <= BED_JOIN_HEIGHT + FORK_OVERLAP) continue;
      center.z = z;
      const radius = Math.min(trunkRadius, Math.SQRT2 * tipRadius);
      const anchor = { center: center.clone().setZ(z - FORK_OVERLAP), radius };
      const left = routeLimb(anchor, a), right = routeLimb(anchor, b);
      if (!left || !right) continue;
      const trunk = clearStem({ center, radius }, trunkRadius, clearance, collision);
      if (!trunk) continue;
      rooted(trunk, [left, right], [a, b]);
      return true;
    }
    return false;
  }

  /** A merge is optional. Widening the stem is accepted only within verified clearance. */
  function reinforce(tree: Tree): void {
    const growth = trunkRadius * (Math.min(1.6, Math.sqrt(1 + (tree.contacts.length - 1) * 0.18)) - 1);
    const top = tree.trunk.rings.at(-1)!.center.z;
    const rings = tree.trunk.rings.map(({ center, radius }) => ({
      center, radius: radius + (growth - tree.growth) * (1 - center.z / top),
    }));
    if (!collision.hitsProfile({ rings }, clearance)) {
      tree.trunk = { rings };
      tree.growth = growth;
    }
  }

  function attach(tip: Tip): boolean {
    const candidates: { tree: Tree; anchor: SupportRing; cost: number }[] = [];
    for (const tree of trees) {
      for (const { rings } of [tree.trunk, ...tree.limbs]) {
        for (let i = 1; i < rings.length; i++) {
          const low = rings[i - 1], high = rings[i];
          // Start inside an existing band so the two lofts share material at the join.
          const min = Math.max(low.center.z + 0.001, BED_JOIN_HEIGHT);
          const max = Math.min(high.center.z - 0.001, tip.center.z - MIN_RISE);
          if (max < min) continue;
          const atZ = (z: number) => (z - low.center.z) / (high.center.z - low.center.z);
          const near = low.center.clone().lerp(high.center, atZ(max));
          const z = Math.min(max, tip.center.z - distanceXY(near, tip.center) / lean * 1.18);
          if (z < min) continue;
          const t = atZ(z);
          const center = low.center.clone().lerp(high.center, t);
          if (distanceXY(center, tip.center) > mergeDistance) continue;
          const radius = low.radius + t * (high.radius - low.radius);
          candidates.push({ tree, anchor: { center, radius }, cost: center.distanceToSquared(tip.center) });
        }
      }
    }
    candidates.sort((a, b) => a.cost - b.cost);
    for (const { tree, anchor } of candidates.slice(0, 12)) {
      const branch = routeLimb(anchor, tip);
      if (!branch) continue;
      tree.limbs.push(branch);
      tree.contacts.push(tip.point);
      reinforce(tree);
      remaining.delete(tip);
      return true;
    }
    return false;
  }

  for (const tip of tips) {
    if (!remaining.has(tip) || (canMerge && (attach(tip) || fork(tip)))) continue;
    if (tip.center.z <= 0.001) continue;
    const ring = { center: tip.center, radius: tipRadius };
    const trunk = clearStem(ring, trunkRadius, clearance, collision);
    if (trunk) rooted(trunk, [], [tip]);
  }
  // Retry blocked tips against the completed forest before spending the detour budget.
  for (const tip of remaining) {
    if (canMerge && attach(tip)) continue;
    if (tip.center.z <= 0.001) continue;
    const ring = { center: tip.center, radius: tipRadius };
    const trunk = detourStem(ring, Math.min(0.8, tip.center.z * 0.35), settings, collision, budget);
    if (trunk) rooted(trunk, [], [tip]);
  }

  const forest = trees.map(({ trunk, limbs, contacts: connected }) => ({ spans: [trunk, ...limbs], contacts: connected }));
  const spans = forest.flatMap(({ spans }) => spans);
  const missed = [...remaining].map(({ point }) => point);
  return { spans, trees: forest, originalTrees: undefined, missed,
    stats: { candidates: contacts.length, supported: contacts.length - missed.length, blocked: missed.length,
      roots: forest.length, spacing, volume: 0 },
    estimatedVolume: spans.reduce((volume, profile) => volume + profileVolume(profile), 0),
  };
}
