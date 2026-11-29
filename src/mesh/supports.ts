import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { Vector3 } from 'three';
import { supportContacts } from './supportContacts.ts';
import { spanFrame, SUPPORT_SIDES, supportCollision } from './supportCollision.ts';
import type { SupportSpan } from './supportCollision.ts';
import { branchProfile, profileSolid, stemProfile } from './supportGeometry.ts';
import type { SupportProfile } from './supportGeometry.ts';
import { validateSupportSettings } from './supportSettings.ts';
import type { SupportSettings } from './supportSettings.ts';
import type { IndexedMesh, SupportStats, Vec3 } from './types.ts';

type Stem = { height: number; profile: SupportProfile };
/** The main limb continues directly above the vertical section of the shared stem. */
type Root = Stem & { x: number; y: number; mainLimb: SupportProfile };
type SupportShape = SupportSpan | SupportProfile;
const OVERLAP = 0.08;
const FOOT_HEIGHT = 0.8;

/** Fit plate-grounded tapered branches and short needle contacts in world millimeters.
 * Reuse nearby roots first. Every new span must clear the source and neighboring parts. */
export function planSupports(mesh: IndexedMesh, obstacles: IndexedMesh[], settings: SupportSettings,
  preparedCollision?: ReturnType<typeof supportCollision>) {
  validateSupportSettings(settings);
  for (let i = 2; i < mesh.positions.length; i += 3) {
    if (mesh.positions[i] < -0.001) throw new Error('Drop the part to the plate before generating supports.');
  }
  const {
    overhangAngle, spacing, zGap, clearance, trunkDiameter, branchDiameter, branchAngle,
    branchLength, needleBase, needleTip, needleAngle, needleLength,
  } = settings;
  const contacts = supportContacts(mesh, overhangAngle, spacing, zGap);
  const spans: SupportShape[] = [];
  const stats: SupportStats = { candidates: contacts.length, supported: 0, blocked: contacts.length, roots: 0 };
  if (!contacts.length) return { spans, stats };
  const collision = preparedCollision ?? supportCollision([mesh, ...obstacles]);
  const roots: Root[] = [];
  const trunkRadius = trunkDiameter / 2, branchRadius = branchDiameter / 2, needleRadius = needleBase / 2;
  const branchLean = Math.tan(branchAngle * Math.PI / 180);
  const maxNeedleLean = needleAngle * Math.PI / 180;
  const reach = branchLength * Math.sin(branchAngle * Math.PI / 180) + needleLength * Math.sin(maxNeedleLean);

  function fitStem(x: number, y: number, height: number, neck: number): Stem | undefined {
    for (const flare of [1, 0.5, 0]) {
      const profile = stemProfile(x, y, height, trunkRadius, neck, flare);
      if (!collision.hitsProfile(profile, clearance)) return { height, profile };
    }
  }

  /** Give a limb room to curve where possible. If it hits the mesh, try the direct route. */
  function fitBranch(start: Vector3, end: Vector3): SupportProfile | undefined {
    if (start.distanceTo(end) > branchLength) return;
    for (const lean of new Set([branchLean, 0])) {
      const profile = branchProfile(start, end, branchRadius, Math.max(needleRadius, branchRadius * 0.72), lean);
      let length = 0;
      for (let i = 1; i < profile.rings.length; i++) {
        length += profile.rings[i - 1].center.distanceTo(profile.rings[i].center);
      }
      if (length <= branchLength && !collision.hitsProfile(profile, clearance)) return profile;
    }
  }

  function route(point: Vec3, x: number, y: number, root?: Root): boolean {
    const tip = new Vector3(point[0], point[1], point[2] - zGap);
    const dx = x - tip.x, dy = y - tip.y;
    const distance = Math.hypot(dx, dy);
    if (distance > reach + 1e-6 || (!root && collision.footInside(x, y))) return false;
    const footHeight = Math.min(FOOT_HEIGHT, tip.z * 0.35);
    // A shallow reachable overhang gets a short vertical needle anchored directly to its foot.
    if (!root && distance === 0 && tip.z <= needleLength && tip.z < FOOT_HEIGHT + 1.4) {
      const needle = {
        start: new Vector3(x, y, footHeight - Math.min(OVERLAP, footHeight / 2)),
        end: tip, low: needleRadius, high: needleTip / 2,
      };
      const stem = fitStem(x, y, footHeight, needleRadius);
      if (!stem || collision.hits(needle)) return false;
      spans.push(stem.profile, needle);
      stats.roots++;
      return true;
    }
    for (const angle of distance && maxNeedleLean ? [0, maxNeedleLean / 2, maxNeedleLean] : [0]) {
      const length = Math.min(needleLength - OVERLAP, (tip.z - footHeight) * 0.47);
      if (length < 0.3) continue;
      const lean = Math.min(distance, length * Math.sin(angle));
      const elbow = tip.clone().addScaledVector(new Vector3(dx, dy, 0).normalize(), lean);
      elbow.z -= Math.sqrt(length ** 2 - lean ** 2);
      const needleStart = elbow.clone().addScaledVector(tip.clone().sub(elbow).normalize(), -OVERLAP);
      const needle: SupportSpan = { start: needleStart, end: tip, low: needleRadius, high: needleTip / 2 };
      if (collision.hits(needle)) continue;
      const horizontal = Math.hypot(elbow.x - x, elbow.y - y);
      const minimumRise = horizontal > 1e-8 ? horizontal / branchLean : 0;
      for (const rise of [Math.max(1.4, minimumRise * 1.3), Math.max(0.4, minimumRise)]) {
        const junction = new Vector3(x, y, elbow.z - rise);
        if (junction.z <= footHeight + branchRadius + OVERLAP) continue;
        const start = junction.clone().setZ(junction.z - OVERLAP);
        const branch = fitBranch(start, elbow);
        if (!branch) continue;
        if (root && start.z <= root.height) {
          spans.push(branch, needle);
          return true;
        }
        const stem = fitStem(x, y, start.z, branchRadius);
        if (!stem) continue;
        const profile = { rings: [...stem.profile.rings, ...branch.rings.slice(1)] };
        if (root) {
          // A taller route becomes the main limb. Reuse the old limb at its existing fork.
          spans.push(root.mainLimb);
          Object.assign(root, { ...stem, profile, mainLimb: branch });
        } else {
          roots.push({ x, y, ...stem, profile, mainLimb: branch });
          stats.roots++;
        }
        spans.push(needle);
        return true;
      }
    }
    return false;
  }

  for (const point of contacts) {
    const distance = (root: Root) => Math.hypot(root.x - point[0], root.y - point[1]);
    const neighbors = roots.filter((root) => distance(root) <= reach).sort((a, b) => distance(a) - distance(b));
    let placed = neighbors.some((root) => route(point, root.x, root.y, root));
    if (!placed) placed = route(point, point[0], point[1]);
    // Try lateral plate access around a blocked straight route, within the two angle limits.
    for (const radius of new Set([Math.min(reach * 0.48, spacing), Math.min(reach * 0.82, 2 * spacing), reach * 0.96])) {
      if (radius < 0.1) continue;
      for (let i = 0; !placed && i < 8; i++) {
        const angle = Math.PI * i / 4;
        placed = route(point, point[0] + radius * Math.cos(angle), point[1] + radius * Math.sin(angle));
      }
      if (placed) break;
    }
    if (placed) stats.supported++;
  }
  for (const { profile } of roots) spans.push(profile);
  stats.blocked = stats.candidates - stats.supported;
  return { spans, stats };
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
    throw new Error('The support mesh could not be joined. Try wider spacing or thicker branches.');
  } finally {
    bodies.forEach((body) => body.delete());
  }
}
