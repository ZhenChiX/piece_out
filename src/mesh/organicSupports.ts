import { Vector3 } from 'three';
import { supportCollision } from './supportCollision.ts';
import { checkSupportPlate, supportContacts } from './supportContacts.ts';
import { branchProfile, profileVolume, PROFILE_SIDES, sectionAtZ } from './supportGeometry.ts';
import type { SupportProfile, SupportRing } from './supportGeometry.ts';
import { clearStem, detourStem } from './supportRoutes.ts';
import type { SupportCollision } from './supportRoutes.ts';
import { validateOrganicSettings } from './supportSettings.ts';
import type { OrganicSettings } from './supportSettings.ts';
import type { SupportPlan } from './supports.ts';
import type { IndexedMesh, Vec3 } from './types.ts';

type Branch = { head: SupportRing; contacts: Vec3[]; limbs: SupportProfile[]; stem?: SupportProfile };
type RootedBranch = Branch & { stem: SupportProfile };

const MIN_RISE = 0.55;
const MAX_FORK_TRIALS = 2_400;
const DETOUR_CHECKS = 14_000;
const directions = Array.from({ length: 8 }, (_, i) => [Math.cos(i * Math.PI / 4), Math.sin(i * Math.PI / 4)] as const);

function distanceXY(a: Vector3, b: Vector3): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Start the bore above a solid foot and taper it closed below the first junction.
 * Include shifted and widening walls when allowing overlap at the reference layer height. */
function hollowStem({ stem, limbs }: RootedBranch, { wallLines, lineWidth, layerHeight }: OrganicSettings): SupportProfile {
  if (!wallLines) return stem;
  const { rings } = stem;
  const floor = Math.max(0.4, 3 * layerHeight);
  const collar = Math.max(lineWidth * 2, 4 * layerHeight);
  let roof = Math.min(rings.at(-1)!.center.z, ...limbs.map(({ rings }) => rings[0].center.z)) - collar;
  if (roof - floor < 1.2) return stem;

  let wall = wallLines * lineWidth;
  const sections = [sectionAtZ(stem, floor), ...rings.filter(({ center }) => center.z > floor && center.z < roof), sectionAtZ(stem, roof)];
  for (let i = 1; i < sections.length; i++) {
    const a = sections[i - 1], b = sections[i];
    const edgeTravel = distanceXY(a.center, b.center) + Math.abs(a.radius - b.radius);
    wall = Math.max(wall, layerHeight * edgeTravel / (b.center.z - a.center.z) + lineWidth * 0.45);
  }
  // The inscribed polygon is slightly narrower than the nominal radius.
  wall /= Math.cos(Math.PI / PROFILE_SIDES);
  const minBore = lineWidth * 0.45;
  if (sections[0].radius - wall < minBore) return stem;
  for (let i = 1; i < sections.length; i++) {
    if (sections[i].radius - wall >= minBore) continue;
    const a = sections[i - 1], b = sections[i];
    const fraction = (a.radius - wall - minBore) / (a.radius - b.radius);
    roof = a.center.z + (b.center.z - a.center.z) * fraction;
    break;
  }
  if (roof - floor < 1.2) return stem;

  const closeRate = 0.75;
  const levels = new Set([floor, roof, ...rings.filter(({ center }) => center.z > floor && center.z < roof).map(({ center }) => center.z)]);
  // Resolve the intersection of the tapered roof and each outer profile band.
  const layers = [...levels].sort((a, b) => a - b);
  const taper = (z: number) => minBore + (roof - z) * closeRate;
  for (let i = 1; i < layers.length; i++) {
    const a = layers[i - 1], b = layers[i];
    const low = sectionAtZ(stem, a).radius - wall - taper(a);
    const high = sectionAtZ(stem, b).radius - wall - taper(b);
    if (low * high < 0) levels.add(a + (b - a) * low / (low - high));
  }
  const bore = [...levels].sort((a, b) => a - b).map((z) => {
    const { center, radius } = sectionAtZ(stem, z);
    return { center, radius: Math.min(radius - wall, taper(z)) };
  });
  return { rings, bore };
}

/** Grow a forest from the top down in world millimeters. A branch can join an
 * earlier fork when both layer reach disks overlap and a wider stem clears the plate route.
 * OrcaSlicer's descending influence areas are the reference for the merge order.
 * https://github.com/OrcaSlicer/OrcaSlicer/blob/6dae9c26cf7fcf42e13280d2b297e98860c5ea04/src/libslic3r/Support/TreeSupport3D.cpp#L2140-L2241
 */
export function planOrganicSupports(mesh: IndexedMesh, obstacles: IndexedMesh[], settings: OrganicSettings,
  preparedCollision?: SupportCollision): SupportPlan {
  validateOrganicSettings(settings);
  checkSupportPlate(mesh);
  const { overhangAngle, zGap, clearance, trunkDiameter, contactDiameter, branchAngle, mergeDistance, layerHeight } = settings;
  const { contacts, spacing } = supportContacts(mesh, overhangAngle, settings.spacing, zGap);
  const collision = preparedCollision ?? supportCollision([mesh, ...obstacles]);
  const trunkRadius = trunkDiameter / 2;
  const tipRadius = contactDiameter / 2;
  const lean = Math.tan(branchAngle * Math.PI / 180);
  const preferredLean = Math.tan(Math.min(25, branchAngle * 0.85) * Math.PI / 180);
  const layerStep = Math.ceil(0.6 / layerHeight) * layerHeight;
  const overlap = Math.max(0.09, layerHeight * 0.7);
  const canMerge = lean > 0 && mergeDistance > 0;
  const rooted: RootedBranch[] = [];
  const waiting: Branch[] = [];
  let trials = MAX_FORK_TRIALS;

  /** Lower the cap until its whole footprint clears a sloping underside. */
  function contactHead([x, y, sampleZ]: Vec3): SupportRing {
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
    return ring(surface - zGap);
  }

  function routeStem(head: SupportRing): SupportProfile | undefined {
    if (head.center.z <= 0.001) return;
    return clearStem(head, Math.max(trunkRadius, head.radius), clearance, collision);
  }

  function routeLimb(anchor: SupportRing, head: SupportRing): SupportProfile | undefined {
    const rise = head.center.z - anchor.center.z;
    const run = distanceXY(anchor.center, head.center);
    if (rise < MIN_RISE || run > rise * lean + 1e-8) return;
    const curve = branchProfile(anchor.center, head.center, anchor.radius, head.radius, lean);
    if (!collision.hitsProfile(curve, clearance)) return curve;
    if (run > 1e-8) {
      const straight = { rings: [anchor, head] };
      if (!collision.hitsProfile(straight, clearance)) return straight;
    }
  }

  /** Try a tilted stem on a nearby patch of plate before the multi-layer detour search. */
  function tiltedStem(head: SupportRing, foot: number): SupportProfile | undefined {
    const reach = Math.min(10, (head.center.z - foot) * lean * 0.94);
    if (reach <= 0.05) return;
    for (const distance of new Set([Math.min(reach, tipRadius + clearance), reach * 0.55, reach])) {
      for (const [x, y] of directions) {
        const center = new Vector3(head.center.x + x * distance, head.center.y + y * distance, foot);
        const anchor = { center, radius: Math.max(head.radius, trunkRadius * 0.86) };
        const branch = routeLimb(anchor, head);
        if (!branch) continue;
        const base = routeStem(anchor);
        if (base) return { rings: [...base.rings, ...branch.rings.slice(1)] };
      }
    }
  }

  function firstMeeting(a: Vector3, b: Vector3, move: number): number {
    const reachZ = (a.z + b.z - distanceXY(a, b) / move) / 2;
    return Math.min(a.z - MIN_RISE, b.z - MIN_RISE, reachZ);
  }

  /** At a candidate layer, any center in both reach disks can make a fork.
   * Probe the load-weighted center and two off-axis positions around nearby obstructions. */
  function join(a: Branch, b: Branch): RootedBranch | undefined {
    const leftCenter = a.head.center, rightCenter = b.head.center;
    const dx = rightCenter.x - leftCenter.x, dy = rightCenter.y - leftCenter.y;
    const separation = Math.hypot(dx, dy);
    const radius = Math.min(trunkRadius * 1.65, Math.hypot(a.head.radius, b.head.radius));
    const slower = firstMeeting(leftCenter, rightCenter, preferredLean);
    const faster = firstMeeting(leftCenter, rightCenter, lean * 0.96);
    const levels = [...new Set([slower, slower - layerStep, slower - 3 * layerStep, faster, faster - 2 * layerStep]
      .map((height) => Math.floor(height / layerHeight) * layerHeight))];
    const load = a.contacts.length + b.contacts.length;
    const saved = a.stem && b.stem ? profileVolume(a.stem) + profileVolume(b.stem) : Infinity;
    for (const z of levels) {
      if (z <= overlap + layerHeight) continue;
      const reachA = (leftCenter.z - z) * lean * 0.96, reachB = (rightCenter.z - z) * lean * 0.96;
      if (reachA < 0 || reachB < 0 || reachA + reachB < separation) continue;
      const t = separation ? Math.max(1 - reachB / separation, Math.min(reachA / separation, b.contacts.length / load)) : 0;
      const aside = Math.sqrt(Math.max(0, Math.min(reachA ** 2 - (t * separation) ** 2, reachB ** 2 - ((1 - t) * separation) ** 2)));
      const center = leftCenter.clone().lerp(rightCenter, t).setZ(z);
      const side = separation ? Math.min(aside * 0.65, radius + clearance) / separation : 0;
      for (const direction of side ? [0, 1, -1] : [0]) {
        if (--trials < 0) return;
        const head = { center: center.clone().add(new Vector3(-dy * side * direction, dx * side * direction, 0)), radius };
        const start = head.center.clone().setZ(z - overlap);
        const right = routeLimb({ center: start, radius: Math.min(radius * 0.94, b.head.radius * 1.18) }, b.head);
        if (!right) continue;
        const stem = routeStem(head);
        if (!stem) continue;
        // Continue the full trunk rim into one child so the fork has a smooth
        // outer wall. The collar starts inside the trunk to join the lofts.
        const continuation = routeLimb(head, a.head);
        const left = continuation ? { rings: [sectionAtZ(stem, start.z), ...continuation.rings] }
          : routeLimb({ center: start, radius: Math.min(radius * 0.94, a.head.radius * 1.18) }, a.head);
        if (!left || profileVolume(stem) + profileVolume(left) + profileVolume(right) > saved * 1.12) continue;
        return { head, stem, contacts: [...a.contacts, ...b.contacts], limbs: [left, right, ...a.limbs, ...b.limbs] };
      }
    }
  }

  const frontier: Branch[] = [];
  for (const contact of contacts) {
    const head = contactHead(contact);
    frontier.push({ head, stem: routeStem(head), contacts: [contact], limbs: [] });
  }

  while (frontier.length) {
    frontier.sort((a, b) => a.head.center.z - b.head.center.z);
    const branch = frontier.pop()!;
    const candidates = canMerge && trials > 0 ? frontier.flatMap((other) => {
      const separation = distanceXY(branch.head.center, other.head.center);
      if (separation > mergeDistance) return [];
      return [{ other, separation, layer: firstMeeting(branch.head.center, other.head.center, preferredLean) }];
    }).sort((a, b) => b.layer - a.layer || a.separation - b.separation).slice(0, 8) : [];
    let merged = false;
    for (const { other } of candidates) {
      const combined = join(branch, other);
      if (!combined) continue;
      frontier.splice(frontier.indexOf(other), 1);
      frontier.push(combined);
      merged = true;
      break;
    }
    if (merged) continue;
    if (branch.stem) rooted.push({ ...branch, stem: branch.stem });
    else waiting.push(branch);
  }

  /** Reuse a clear band of a rooted branch in place of another shaft. */
  function attach(branch: Branch, elbow?: SupportRing): boolean {
    let head = elbow ?? branch.head;
    let upper: SupportProfile | undefined;
    if (branch.stem && branch.limbs.length) {
      // Some limbs join lower down the stem. Retain that section and overlap it
      // with the new branch so every existing junction survives the move.
      const junction = Math.min(...branch.limbs.map(({ rings }) => rings[0].center.z)) - overlap;
      const bottom = junction - overlap;
      if (bottom <= overlap) return false;
      const rim = sectionAtZ(branch.stem, junction);
      // Bury the graft cap inside the retained stem for a clean STL weld.
      head = { center: rim.center, radius: rim.radius * 0.85 };
      upper = { rings: [sectionAtZ(branch.stem, bottom), ...branch.stem.rings.filter(({ center }) => center.z > bottom)] };
    }
    const { center, radius } = head;
    const candidates: { tree: RootedBranch; anchor: SupportRing; cost: number }[] = [];
    for (const tree of rooted) {
      if (tree === branch) continue;
      for (const profile of [tree.stem, ...tree.limbs]) {
        for (let i = 1; i < profile.rings.length; i++) {
          const low = profile.rings[i - 1], high = profile.rings[i];
          // No point in this band can reach the tip, even at maximum spread.
          if (Math.min(low.center.x, high.center.x) > center.x + mergeDistance ||
              Math.max(low.center.x, high.center.x) < center.x - mergeDistance ||
              Math.min(low.center.y, high.center.y) > center.y + mergeDistance ||
              Math.max(low.center.y, high.center.y) < center.y - mergeDistance) continue;
          const bottom = Math.max(low.center.z + 0.001, overlap);
          const top = Math.min(high.center.z - 0.001, center.z - MIN_RISE);
          if (top < bottom) continue;
          const near = sectionAtZ(profile, top);
          const z = Math.min(top, center.z - distanceXY(near.center, center) / lean * 1.12);
          if (z < bottom) continue;
          const anchor = sectionAtZ(profile, z);
          if (distanceXY(anchor.center, center) > mergeDistance) continue;
          if (elbow && distanceXY(anchor.center, branch.head.center) > mergeDistance) continue;
          candidates.push({ tree, anchor, cost: anchor.center.distanceToSquared(center) });
        }
      }
    }
    candidates.sort((a, b) => a.cost - b.cost);
    const sourceVolume = branch.stem ? profileVolume(branch.stem) - (upper ? profileVolume(upper) : 0) : Infinity;
    for (const { tree, anchor } of candidates.slice(0, 16)) {
      const limb = routeLimb({ ...anchor, radius: Math.min(anchor.radius, radius * 1.22) }, head);
      if (!limb || profileVolume(limb) > sourceVolume) continue;
      // A rescued tip and its elbow share one loft, with no free end at the bend.
      tree.limbs.push(elbow ? { rings: [...limb.rings, branch.head] } : limb);
      if (upper) tree.limbs.push(upper);
      tree.limbs.push(...branch.limbs);
      tree.contacts.push(...branch.contacts);
      return true;
    }
    return false;
  }

  if (canMerge) {
    // Remove redundant stems after the forest is known, with the upper routes intact.
    const compact = [...rooted].sort((a, b) => a.contacts.length - b.contacts.length || b.head.center.z - a.head.center.z);
    for (const branch of compact) if (attach(branch)) rooted.splice(rooted.indexOf(branch), 1);
  }

  const budget = { remaining: DETOUR_CHECKS };
  const missed: Vec3[] = [];
  const blocked: Branch[] = [];
  for (const branch of waiting.reverse()) {
    if (canMerge && attach(branch)) continue;
    const { head } = branch;
    const footHeight = Math.min(0.8, head.center.z * 0.35);
    const stem = tiltedStem(head, footHeight) ?? detourStem(head, footHeight, settings, collision, budget);
    if (stem) rooted.push({ ...branch, stem });
    else blocked.push(branch);
  }

  // Only retry stranded tips once all possible plate routes exist. A short,
  // narrow bend can get around a lip that stops a thicker, straight graft.
  function rescue(branch: Branch): boolean {
    const { head } = branch;
    if (!canMerge || !rooted.length || head.center.z < 2 * MIN_RISE + overlap) return false;
    if (attach(branch)) return true;
    const available = head.center.z - MIN_RISE - overlap;
    for (const steps of [2, 6]) {
      const drop = Math.min(available, steps * layerStep);
      const reach = Math.min(drop * lean * 0.96, mergeDistance);
      for (const [x, y] of directions) {
        const center = head.center.clone().add(new Vector3(x * reach, y * reach, -drop));
        const elbow = { center, radius: head.radius };
        if (collision.hitsProfile({ rings: [elbow, head] }, clearance)) continue;
        if (attach(branch, elbow)) return true;
      }
      if (drop === available) break;
    }
    return false;
  }
  for (const branch of blocked) if (!rescue(branch)) missed.push(...branch.contacts);

  for (const tree of rooted) {
    const added = tree.contacts.length * tipRadius ** 2 - tree.head.radius ** 2;
    const gain = Math.min(trunkRadius * 0.4, Math.sqrt(Math.max(0, added)) * 0.23);
    if (!gain) continue;
    const top = tree.head.center.z;
    const rings = tree.stem.rings.map(({ center, radius }) => ({ center, radius: radius + gain * (1 - center.z / top) ** 2 }));
    if (!collision.hitsProfile({ rings }, clearance)) tree.stem = { rings };
  }
  const trees = rooted.map((tree) => ({ spans: [hollowStem(tree, settings), ...tree.limbs], contacts: tree.contacts }));
  const spans = trees.flatMap(({ spans }) => spans);
  const originalTrees = spans.some(({ bore }) => bore) ? rooted.map(({ stem, limbs, contacts }) => ({ spans: [stem, ...limbs], contacts })) : undefined;
  return { spans, trees, originalTrees, missed,
    stats: { candidates: contacts.length, supported: contacts.length - missed.length, blocked: missed.length,
      roots: trees.length, spacing, volume: 0 },
    estimatedVolume: spans.reduce((volume, profile) => volume + profileVolume(profile), 0),
  };
}
