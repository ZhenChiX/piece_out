/** Distances and diameters are millimeters. Tree and needle angles are from build vertical. */
export const DEFAULT_SUPPORT_SETTINGS = {
  overhangAngle: 45,
  spacing: 3.5,
  zGap: 0.2,
  clearance: 0.35,
  trunkDiameter: 3.2,
  branchDiameter: 2,
  branchAngle: 40,
  branchLength: 14,
  needleBase: 1.15,
  needleTip: 0.6,
  needleAngle: 30,
  needleLength: 2.6,
};

export type SupportSettings = typeof DEFAULT_SUPPORT_SETTINGS;

/** The editor and worker share limits. Geometry jobs reject invalid or inverted tapers. */
export const supportFields = {
  overhangAngle: { label: 'Overhang angle (°)', min: 0, max: 90, step: 1 },
  spacing: { label: 'Contact spacing (mm)', min: 1, max: 30, step: 0.1 },
  zGap: { label: 'Top Z gap (mm)', min: 0.05, max: 3, step: 0.05 },
  clearance: { label: 'Tree XY clearance (mm)', min: 0, max: 5, step: 0.05 },
  trunkDiameter: { label: 'Trunk diameter (mm)', min: 0.8, max: 16, step: 0.1 },
  branchDiameter: { label: 'Branch diameter (mm)', min: 0.6, max: 12, step: 0.1 },
  branchAngle: { label: 'Max branch angle (°)', min: 0, max: 65, step: 1 },
  branchLength: { label: 'Max branch length (mm)', min: 1, max: 60, step: 0.1 },
  needleBase: { label: 'Needle base diameter (mm)', min: 0.3, max: 6, step: 0.05 },
  needleTip: { label: 'Needle tip diameter (mm)', min: 0.15, max: 4, step: 0.05 },
  needleAngle: { label: 'Max needle angle (°)', min: 0, max: 60, step: 1 },
  needleLength: { label: 'Max needle length (mm)', min: 0.5, max: 12, step: 0.1 },
} satisfies Record<keyof SupportSettings, { label: string; min: number; max: number; step: number }>;

export function validateSupportSettings(settings: SupportSettings): void {
  for (const [key, { label, min, max }] of Object.entries(supportFields)) {
    const value = settings[key as keyof SupportSettings];
    if (!Number.isFinite(value) || value < min || value > max) {
      throw new Error(label + ' must be between ' + min + ' and ' + max + '.');
    }
  }
  if (settings.needleTip > settings.needleBase || settings.needleBase > settings.branchDiameter ||
      settings.branchDiameter > settings.trunkDiameter) {
    throw new Error('Diameters must taper from trunk to branch to needle base to tip.');
  }
}
