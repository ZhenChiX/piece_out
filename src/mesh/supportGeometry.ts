import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { Vector3 } from 'three';

/** Circular sections parallel to the build plate. Centers and radii use world millimeters. */
export type SupportRing = { center: Vector3; radius: number };
/** An optional enclosed bore has the same section orientation and lies strictly inside the outer loft. */
export type SupportProfile = { rings: SupportRing[]; bore?: SupportRing[] };
export const PROFILE_SIDES = 16;

/** A round loft's swept volume in mm³, before subtracting overlap at junctions. */
export function frustumVolume(height: number, a: number, b: number): number {
  return Math.PI * height * (a * a + a * b + b * b) / 3;
}

function ringVolume(rings: SupportRing[]): number {
  let volume = 0;
  for (let i = 1; i < rings.length; i++) {
    const a = rings[i - 1], b = rings[i];
    volume += frustumVolume(b.center.z - a.center.z, a.radius, b.radius);
  }
  return volume;
}

export function profileVolume({ rings, bore }: SupportProfile): number {
  return ringVolume(rings) - (bore ? ringVolume(bore) : 0);
}

/** Interpolate a cross-section at a Z within the profile. */
export function sectionAtZ({ rings }: SupportProfile, z: number): SupportRing {
  const index = rings.findIndex(({ center }) => center.z >= z);
  if (index <= 0) return index === 0 ? rings[0] : rings.at(-1)!;
  const a = rings[index - 1], b = rings[index];
  const t = (z - a.center.z) / (b.center.z - a.center.z);
  return { center: a.center.clone().lerp(b.center, t).setZ(z), radius: a.radius + (b.radius - a.radius) * t };
}

/** Blend the plate flare into a tapered stem. Short stems receive proportionately smaller feet.
 * Reference for a gradual plate flare: Bambu Studio's Organic support foot sections.
 * https://github.com/bambulab/BambuStudio/blob/23a33758933e712c6041e1f8f135f7d6b50004aa/src/libslic3r/Support/TreeSupport3D.cpp#L5151-L5167
 */
export function stemProfile(x: number, y: number, height: number, radius: number, neck: number, flare: number): SupportProfile {
  const blendHeight = Math.min(height, radius * 2.5);
  const spread = Math.min(radius * 0.55, blendHeight * 0.3) * flare;
  const levels = [0, 0.2, 0.4, 0.6, 0.8, 1].map((fraction) => fraction * blendHeight);
  if (height > blendHeight + 1e-6) levels.push(height);
  const rings = levels.map((z) => ({
    center: new Vector3(x, y, z),
    radius: radius + (neck - radius) * (z / height) + spread * (1 - Math.min(1, z / blendHeight)) ** 3,
  }));
  return { rings };
}

/** Ease away from the stem and straighten before the tip. The peak XY slope stays within the
 * caller's lean limit. PrusaSlicer Organic is the reference for clearance-constrained smoothing.
 * https://github.com/prusa3d/PrusaSlicer/blob/f1776c0a6347bb84986d10eac8db1021f5bd8548/src/libslic3r/Support/OrganicSupport.cpp#L340-L357
 */
export function branchProfile(start: Vector3, end: Vector3, low: number, high: number, maxLean: number): SupportProfile {
  const travel = end.clone().sub(start);
  const horizontal = Math.hypot(travel.x, travel.y);
  const easing = horizontal > 1e-8 ? Math.min(0.36, Math.max(0, maxLean * travel.z / horizontal - 1)) : 0;
  const rings = Array.from({ length: 9 }, (_, i) => {
    const fraction = i / 8;
    const drift = fraction - easing * Math.sin(2 * Math.PI * fraction) / (2 * Math.PI);
    const taper = fraction ** 2 * (3 - 2 * fraction);
    return {
      center: new Vector3(start.x + drift * travel.x, start.y + drift * travel.y, start.z + fraction * travel.z),
      radius: low + (high - low) * taper,
    };
  });
  return { rings };
}

/** Connect the same horizontal sections checked by the collision test. Caps close the loft
 * before the kernel joins it to neighboring stems, branches, and contact needles. */
export function profileSolid(kernel: ManifoldToplevel, { rings, bore }: SupportProfile): Manifold {
  const positions: number[] = [];
  const indices: number[] = [];
  function loft(sections: SupportRing[], inner: boolean): void {
    const base = positions.length / 3;
    const first = indices.length;
    for (const { center, radius } of sections) {
      for (let side = 0; side < PROFILE_SIDES; side++) {
        const angle = 2 * Math.PI * side / PROFILE_SIDES;
        positions.push(center.x + radius * Math.cos(angle), center.y + radius * Math.sin(angle), center.z);
      }
    }
    for (let band = 0; band < sections.length - 1; band++) {
      const lower = base + band * PROFILE_SIDES;
      const upper = lower + PROFILE_SIDES;
      for (let side = 0; side < PROFILE_SIDES; side++) {
        const next = (side + 1) % PROFILE_SIDES;
        indices.push(lower + side, lower + next, upper + next, lower + side, upper + next, upper + side);
      }
    }
    const top = base + (sections.length - 1) * PROFILE_SIDES;
    for (let side = 1; side < PROFILE_SIDES - 1; side++) {
      indices.push(base, base + side + 1, base + side, top, top + side, top + side + 1);
    }
    if (inner) for (let i = first; i < indices.length; i += 3) [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];
  }
  loft(rings, false);
  if (bore) loft(bore, true);
  return kernel.Manifold.ofMesh(new kernel.Mesh({
    numProp: 3, vertProperties: Float32Array.from(positions), triVerts: Uint32Array.from(indices),
  }));
}
