import { Vector3 } from 'three';
import { stemProfile } from './supportGeometry.ts';
import type { SupportProfile, SupportRing } from './supportGeometry.ts';
import type { supportCollisionFromSurfaces } from './supportCollision.ts';
import type { SupportSettings } from './supportSettings.ts';

export type SupportCollision = ReturnType<typeof supportCollisionFromSurfaces>;
type Step = { ring: SupportRing; upper?: Step; travel: number };
type RouteBudget = { remaining: number };
const directions = Array.from({ length: 8 }, (_, i) => [Math.cos(i * Math.PI / 4), Math.sin(i * Math.PI / 4)]);

/** Try progressively narrower plate flares before ruling out a vertical foot. */
export function clearStem(base: SupportRing, trunkRadius: number, clearance: number, collision: SupportCollision) {
  const { x, y, z } = base.center;
  if (collision.footInside(x, y)) return;
  for (const flare of [1, 0.5, 0]) {
    const profile = stemProfile(x, y, z, trunkRadius, base.radius, flare);
    if (!collision.hitsProfile(profile, clearance)) return profile;
  }
}

/** Walk down in layers when a straight stem is obstructed. Keep alternatives on different
 * sides of the model so a shelf can be cleared before its height is reached. The search idea
 * comes from Organic tree routing. Every retained band is checked in PieceOut's posed BVH.
 * https://github.com/prusa3d/PrusaSlicer/blob/f1776c0a6347bb84986d10eac8db1021f5bd8548/src/libslic3r/Support/OrganicSupport.cpp
 */
export function detourStem(top: SupportRing, footHeight: number, settings: Pick<SupportSettings, 'branchAngle' | 'trunkDiameter' | 'clearance'>,
  collision: SupportCollision, budget: RouteBudget): SupportProfile | undefined {
  const drop = top.center.z - footHeight;
  if (drop <= 0.5 || !settings.branchAngle || budget.remaining <= 0) return;
  const floor = Math.max(0, budget.remaining - 4200);
  const layers = Math.min(28, Math.max(2, Math.ceil(drop / 3)));
  const dropPerLayer = drop / layers;
  const stride = dropPerLayer * Math.tan(settings.branchAngle * Math.PI / 180) * 0.94;
  const moves = [[0, 0], ...directions.map(([x, y]) => [x * stride, y * stride])];
  const cellSize = Math.max(0.05, stride * 0.67);
  const trunkRadius = settings.trunkDiameter / 2;
  let frontier: Step[] = [{ ring: top, travel: 0 }];

  for (let layer = 1; layer <= layers && budget.remaining > floor; layer++) {
    const z = top.center.z - dropPerLayer * layer;
    const radius = top.radius + (trunkRadius - top.radius) * (layer / layers);
    const cells = new Map<string, Step>();
    for (const upper of frontier) {
      for (const [dx, dy] of moves) {
        if (budget.remaining <= floor) break;
        const x = upper.ring.center.x + dx, y = upper.ring.center.y + dy;
        const key = Math.round((x - top.center.x) / cellSize) + ',' + Math.round((y - top.center.y) / cellSize);
        const travel = upper.travel + Math.hypot(dx, dy);
        if ((cells.get(key)?.travel ?? Infinity) <= travel) continue;
        const ring = { center: new Vector3(x, y, z), radius };
        budget.remaining--;
        if (!collision.hitsProfile({ rings: [ring, upper.ring] }, settings.clearance)) {
          cells.set(key, { ring, upper, travel });
        }
      }
    }
    if (!cells.size) break;

    // Retain short paths plus the widest detour in each direction. A purely greedy beam
    // can stay under the contact until there is too little height to leave a wide shelf.
    const shortest = [...cells.values()].sort((a, b) => a.travel - b.travel);
    const sectors = new Map<number, { step: Step; distance: number }>();
    for (const step of shortest) {
      const dx = step.ring.center.x - top.center.x, dy = step.ring.center.y - top.center.y;
      const distance = Math.hypot(dx, dy);
      const sector = (Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8;
      if (distance > (sectors.get(sector)?.distance ?? 0)) sectors.set(sector, { step, distance });
    }
    frontier = [...new Set([...shortest.slice(0, 8), ...[...sectors.values()].map(({ step }) => step)])];
    for (const step of frontier) {
      if (budget.remaining <= floor) break;
      budget.remaining--;
      const base = clearStem(step.ring, trunkRadius, settings.clearance, collision);
      if (!base) continue;
      const path: SupportRing[] = [];
      for (let next = step.upper; next; next = next.upper) path.push(next.ring);
      const rings = [...base.rings, ...path];
      // Smooth only the new bends and keep the tested path as a fallback near tight walls.
      const smooth = rings.map((ring, i) => i < base.rings.length || i >= rings.length - 1 ? ring : {
        radius: ring.radius,
        center: ring.center.clone().multiplyScalar(0.6).addScaledVector(rings[i - 1].center, 0.2)
          .addScaledVector(rings[i + 1].center, 0.2),
      });
      return collision.hitsProfile({ rings: smooth }, settings.clearance) ? { rings } : { rings: smooth };
    }
  }
}
