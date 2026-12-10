import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { Vector3 } from 'three';
import { checkSupportPlate, supportContacts } from './supportContacts.ts';
import { spanFrame, SUPPORT_SIDES, supportCollision } from './supportCollision.ts';
import type { SupportSpan } from './supportCollision.ts';
import { branchProfile, frustumVolume, profileSolid, profileVolume } from './supportGeometry.ts';
import type { SupportProfile } from './supportGeometry.ts';
import { mergeSupportRoots } from './supportMerge.ts';
import type { RoutedSupportTree } from './supportMerge.ts';
import { clearStem, detourStem } from './supportRoutes.ts';
import type { SupportCollision } from './supportRoutes.ts';
import { validateSupportSettings } from './supportSettings.ts';
import type { SupportSettings } from './supportSettings.ts';
import type { IndexedMesh, SupportStats, Vec3 } from './types.ts';

type SupportShape = SupportSpan | SupportProfile;
type Tree = RoutedSupportTree & { growth: number };
export type SupportTree = { spans: SupportShape[]; contacts: Vec3[] };
const OVERLAP = 0.08;
const FOOT_HEIGHT = 0.8;
const DETOUR_CHECKS = 14_000;
export class SupportGeometryError extends Error {}

/** Volume of the planning sections in mm³. Shared junction overlap is counted here.
 * The worker reports the fused mesh volume separately. */
function estimatedVolume(spans: SupportShape[]): number {
  return spans.reduce((volume, span) => volume + ('rings' in span ? profileVolume(span) :
    frustumVolume(span.start.distanceTo(span.end), span.low, span.high)), 0);
}

/** Fit plate-grounded limbs and tapered needles in world millimeters. Share paths before
 * starting new roots, then give contacts with blocked straight routes a layered detour. */
export function planSupports(mesh: IndexedMesh, obstacles: IndexedMesh[], settings: SupportSettings,
  preparedCollision?: SupportCollision) {
  validateSupportSettings(settings);
  checkSupportPlate(mesh);
  const { overhangAngle, zGap, clearance, trunkDiameter, branchDiameter, branchAngle, branchLength,
    needleBase, needleTip, needleAngle, needleLength } = settings;
  const { contacts, spacing } = supportContacts(mesh, overhangAngle, settings.spacing, zGap);
  const collision = preparedCollision ?? supportCollision([mesh, ...obstacles]);
  const roots: Tree[] = [];
  const trunkRadius = trunkDiameter / 2, branchRadius = branchDiameter / 2, needleRadius = needleBase / 2;
  const branchLean = Math.tan(branchAngle * Math.PI / 180);
  const maxNeedleLean = needleAngle * Math.PI / 180;
  const reach = branchLength * Math.sin(branchAngle * Math.PI / 180) + needleLength * Math.sin(maxNeedleLean);

  function fitBranch(start: Vector3, end: Vector3): SupportProfile | undefined {
    const rise = end.z - start.z;
    if (rise <= 0 || start.distanceTo(end) > branchLength ||
        Math.hypot(end.x - start.x, end.y - start.y) > branchLean * rise + 1e-6) return;
    for (const lean of new Set([branchLean, 0])) {
      const profile = branchProfile(start, end, branchRadius, Math.max(needleRadius, branchRadius * 0.72), lean);
      let length = 0;
      for (let i = 1; i < profile.rings.length; i++) length += profile.rings[i - 1].center.distanceTo(profile.rings[i].center);
      if (length <= branchLength && !collision.hitsProfile(profile, clearance)) return profile;
    }
  }

  const tipAt = ([x, y, z]: Vec3) => new Vector3(x, y, z - zGap);
  const footHeightAt = (tip: Vector3) => Math.min(FOOT_HEIGHT, tip.z * 0.35);

  function makeNeedle(tip: Vector3, towardX: number, towardY: number, angle: number) {
    const length = Math.min(needleLength - OVERLAP, (tip.z - footHeightAt(tip)) * 0.47);
    if (length < 0.22) return;
    const dx = towardX - tip.x, dy = towardY - tip.y;
    const distance = Math.hypot(dx, dy);
    const lean = Math.min(distance, length * Math.sin(angle));
    const ratio = distance ? lean / distance : 0;
    const elbow = new Vector3(tip.x + dx * ratio, tip.y + dy * ratio, tip.z - Math.sqrt(length ** 2 - lean ** 2));
    // The high edge of an angled cap can rise above its center. Offset both ends so that
    // the full needle keeps the requested vertical gap on a flat underside.
    const capRise = (needleTip / 2) * (lean / length);
    const end = tip.clone().setZ(tip.z - capRise);
    elbow.z -= capRise;
    const start = elbow.clone().addScaledVector(end.clone().sub(elbow).normalize(), -OVERLAP);
    if (start.z < 0) return;
    const needle = { start, end, low: needleRadius, high: needleTip / 2 };
    if (!collision.hits(needle)) return { elbow, needle };
  }

  function addRoot(point: Vec3, trunk: SupportProfile, needle: SupportSpan) {
    roots.push({ trunk, branches: [], needles: [needle], contacts: [point], growth: 0, load: 1 });
    return true;
  }

  /** Increase the lower cross-section as more contacts share its load. Check the widened
   * profile again because clearances at the original diameter may have been tight. */
  function reinforce(tree: Tree) {
    const gain = trunkRadius * (Math.min(1.75, Math.sqrt(1 + (tree.contacts.length - 1) * 0.24)) - 1);
    if (gain <= tree.growth) return;
    const top = tree.trunk.rings.at(-1)!.center.z;
    const rings = tree.trunk.rings.map(({ center, radius }) => ({
      center, radius: radius + (gain - tree.growth) * (1 - center.z / top),
    }));
    if (!collision.hitsProfile({ rings }, clearance)) {
      tree.trunk = { rings };
      tree.growth = gain;
    }
  }

  /** Look for short attachments along the whole rooted polyline, including its sloped limbs. */
  function share(point: Vec3): boolean {
    if (!roots.length) return false;
    const tip = tipAt(point);
    const trial = makeNeedle(tip, tip.x, tip.y, 0);
    const end = trial?.elbow ?? tip;
    const anchors: { start: Vector3; tree: Tree; distance: number }[] = [];
    for (const tree of roots) {
      for (const { rings } of [tree.trunk, ...tree.branches]) {
        for (let i = 1; i < rings.length; i++) {
          const low = rings[i - 1].center, high = rings[i].center;
          const maxZ = Math.min(high.z, end.z - 0.36);
          const minZ = Math.max(low.z, footHeightAt(tip), end.z - branchLength);
          if (maxZ < minZ) continue;
          const atZ = (z: number) => low.clone().lerp(high, (z - low.z) / (high.z - low.z));
          const near = atZ(maxZ);
          const horizontal = Math.hypot(near.x - end.x, near.y - end.y);
          if (horizontal > reach + Math.hypot(high.x - low.x, high.y - low.y)) continue;
          const z = Math.max(minZ, Math.min(maxZ, end.z - (horizontal ? 1.12 * horizontal / branchLean : 0)));
          const start = atZ(z).setZ(z - OVERLAP);
          const distance = start.distanceTo(end);
          if (distance <= branchLength + (trial ? 0 : needleLength)) anchors.push({ start, tree, distance });
        }
      }
    }
    anchors.sort((a, b) => a.distance - b.distance);
    for (const { start, tree } of anchors.slice(0, 20)) {
      for (const angle of [0, maxNeedleLean / 2, maxNeedleLean]) {
        const candidate = angle ? makeNeedle(tip, start.x, start.y, angle) : trial;
        if (!candidate) continue;
        const branch = fitBranch(start, candidate.elbow);
        if (!branch) continue;
        tree.branches.push(branch);
        tree.needles.push(candidate.needle);
        tree.contacts.push(point);
        reinforce(tree);
        return true;
      }
    }
    return false;
  }

  function direct(point: Vec3, tip: Vector3, x: number, y: number): boolean {
    if (collision.footInside(x, y)) return false;
    const footHeight = footHeightAt(tip);
    const distance = Math.hypot(x - tip.x, y - tip.y);
    if (distance === 0 && tip.z <= needleLength && tip.z < FOOT_HEIGHT + 1.4) {
      const start = new Vector3(x, y, footHeight - Math.min(OVERLAP, footHeight / 2));
      const needle = { start, end: tip, low: needleRadius, high: needleTip / 2 };
      const trunk = clearStem({ center: new Vector3(x, y, footHeight), radius: needleRadius }, trunkRadius, clearance, collision);
      if (trunk && !collision.hits(needle)) return addRoot(point, trunk, needle);
    }
    for (const angle of distance ? [0, maxNeedleLean / 2, maxNeedleLean] : [0]) {
      const candidate = makeNeedle(tip, x, y, angle);
      if (!candidate) continue;
      const { elbow, needle } = candidate;
      const horizontal = Math.hypot(elbow.x - x, elbow.y - y);
      const rise = horizontal > 1e-8 ? horizontal / branchLean : 0;
      for (const height of [Math.max(1.4, rise * 1.3), Math.max(0.4, rise)]) {
        const z = elbow.z - height - OVERLAP;
        if (!(z > footHeight + 0.12)) continue;
        const start = new Vector3(x, y, z);
        if (start.distanceTo(elbow) > branchLength) continue;
        const trunk = clearStem({ center: start, radius: branchRadius }, trunkRadius, clearance, collision);
        if (!trunk) continue;
        const branch = fitBranch(start, elbow);
        if (branch) return addRoot(point, { rings: [...trunk.rings, ...branch.rings.slice(1)] }, needle);
      }
    }
    return false;
  }

  function directRoots(point: Vec3): boolean {
    const tip = tipAt(point);
    if (direct(point, tip, tip.x, tip.y)) return true;
    for (const radius of new Set([Math.min(reach * 0.48, spacing), Math.min(reach * 0.82, 2 * spacing), reach * 0.96])) {
      if (radius < 0.1 || radius > tip.z * branchLean + needleLength * Math.sin(maxNeedleLean)) continue;
      for (let i = 0; i < 8; i++) {
        const angle = Math.PI * i / 4;
        if (direct(point, tip, tip.x + radius * Math.cos(angle), tip.y + radius * Math.sin(angle))) return true;
      }
    }
    return false;
  }

  const budget = { remaining: DETOUR_CHECKS };
  function detour(point: Vec3): boolean {
    if (budget.remaining <= 0) return false;
    const tip = tipAt(point);
    for (let i = 0; i <= 8 && budget.remaining > 0; i++) {
      const angle = Math.PI * i / 4;
      const candidate = makeNeedle(tip, tip.x + needleLength * Math.cos(angle), tip.y + needleLength * Math.sin(angle),
        i === 0 ? 0 : maxNeedleLean);
      if (!candidate) continue;
      const trunk = detourStem({ center: candidate.elbow, radius: branchRadius }, footHeightAt(tip), settings, collision, budget);
      if (trunk) return addRoot(point, trunk, candidate.needle);
      // Save search time for the remaining contacts. A second approach can use a shared path.
      if (i === 0) return false;
    }
    return false;
  }

  const deferred: Vec3[] = [];
  for (const point of contacts) {
    if (!share(point) && !directRoots(point)) deferred.push(point);
  }
  const missed: Vec3[] = [];
  for (const point of deferred) {
    if (!share(point) && !detour(point)) missed.push(point);
  }
  const forest = mergeSupportRoots(roots, settings, collision);
  const toTrees = (routes: RoutedSupportTree[]): SupportTree[] => routes.map(({ trunk, branches, needles, contacts }) => ({
    spans: [trunk, ...branches, ...needles], contacts,
  }));
  const trees = toTrees(forest);
  // Keep checked shapes for a single replay if the new junctions fail at export precision.
  const originalTrees = forest === roots ? undefined : toTrees(roots);
  const spans = trees.flatMap(({ spans }) => spans);
  const stats: SupportStats = { candidates: contacts.length, supported: contacts.length - missed.length,
    blocked: missed.length, roots: trees.length, spacing, volume: 0 };
  return { spans, trees, originalTrees, stats, missed, estimatedVolume: estimatedVolume(spans) };
}

export type SupportPlan = ReturnType<typeof planSupports>;

/** Every material component in the serialized support must reach the build plate.
 * Negative shells represent enclosed bores and carry no independent material. */
export function verifySupportGrounding(body: Manifold): void {
  const components = body.decompose();
  try {
    if (components.some((component) => component.volume() > 0 && component.boundingBox().min[2] > 0.001)) {
      throw new SupportGeometryError('Part of the support tree would float above the build plate.');
    }
  } finally {
    components.forEach((component) => component.delete());
  }
}

/** Prefer a complete route before comparing total material. For two partial routes, compare
 * the share of sampled contacts reached so a coarser grid doesn't win on raw counts alone. */
export function compareSupportPlans(a: SupportPlan, b: SupportPlan): number {
  const missingA = a.stats.blocked / Math.max(1, a.stats.candidates);
  const missingB = b.stats.blocked / Math.max(1, b.stats.candidates);
  return missingA - missingB || a.estimatedVolume - b.estimatedVolume || a.stats.roots - b.stats.roots;
}

/** Fuse overlapping branches in the mesh kernel. Callers own the returned WASM solid.
 * Geometry stays separate from the source model and is ready for STL or named 3MF export. */
export function buildSupportSolid(kernel: ManifoldToplevel, spans: SupportShape[]): Manifold {
  const bodies: Manifold[] = [];
  try {
    for (const span of spans) {
      if ('rings' in span) {
        bodies.push(profileSolid(kernel, span));
        continue;
      }
      const { start, end, low, high } = span;
      const { length, u, v, axis } = spanFrame(start, end);
      const cylinder = kernel.Manifold.cylinder(length, low, high, SUPPORT_SIDES);
      try {
        bodies.push(cylinder.transform([
          u.x, u.y, u.z, 0, v.x, v.y, v.z, 0, axis.x, axis.y, axis.z, 0, start.x, start.y, start.z, 1,
        ]));
      } finally {
        cylinder.delete();
      }
    }
    const joined = kernel.Manifold.union(bodies);
    try {
      // Rebuild at the exported Float32 precision so the kernel can remove facets that
      // collapse when nearby intersection vertices quantize to the same point.
      const result = kernel.Manifold.ofMesh(joined.getMesh());
      if (result.status() === 'NoError' && result.volume() > 0) return result;
      result.delete();
    } catch (error) {
      if (!(error instanceof Error) || error.name !== 'ManifoldError') throw error;
    } finally {
      joined.delete();
    }
    throw new SupportGeometryError('The support mesh could not be joined at STL precision.');
  } catch (error) {
    if (error instanceof Error && error.name === 'ManifoldError') throw new SupportGeometryError(error.message);
    throw error;
  } finally {
    bodies.forEach((body) => body.delete());
  }
}
