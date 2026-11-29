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

export const SUPPORT_NOZZLES = ['0.2', '0.4'] as const;
export type SupportNozzle = typeof SUPPORT_NOZZLES[number];

/** Reference process dimensions seed the geometry controls. The slicer still
 * determines the printed extrusion width and layer height for each part. */
export const SUPPORT_PRESETS: Record<SupportNozzle, {
  lineWidth: number;
  layerHeight: number;
  settings: SupportSettings;
  steps: Partial<Record<keyof SupportSettings, number>>;
}> = {
  '0.2': {
    lineWidth: 0.22,
    layerHeight: 0.08,
    settings: {
      ...DEFAULT_SUPPORT_SETTINGS,
      spacing: 2.6, zGap: 0.08, clearance: 0.25, trunkDiameter: 2.4,
      branchDiameter: 1.6, branchLength: 12, needleBase: 0.9, needleTip: 0.44, needleLength: 2,
    },
    steps: {
      spacing: 0.05, zGap: 0.01, clearance: 0.025, trunkDiameter: 0.05,
      branchDiameter: 0.05, branchLength: 0.05, needleBase: 0.01, needleTip: 0.01, needleLength: 0.05,
    },
  },
  '0.4': { lineWidth: 0.42, layerHeight: 0.2, settings: DEFAULT_SUPPORT_SETTINGS, steps: {} },
};

/** The editor and worker share limits. Geometry jobs reject invalid or inverted tapers. */
export const supportFields = {
  overhangAngle: { label: 'Overhang angle (°)', min: 0, max: 90, step: 1, help: 'Raise the threshold to include steeper downward-facing surfaces.' },
  spacing: { label: 'Contact spacing (mm)', min: 1, max: 30, step: 0.1, help: 'Set the preferred spacing between needles. Wide overhangs may use a coarser preview grid.' },
  zGap: { label: 'Top Z gap (mm)', min: 0.05, max: 3, step: 0.05, help: 'Set the vertical gap from the top of the needle to the sampled contact.' },
  clearance: { label: 'Tree XY clearance (mm)', min: 0, max: 5, step: 0.05, help: 'Leave space around tree walls and between nearby parts.' },
  trunkDiameter: { label: 'Trunk diameter (mm)', min: 0.8, max: 16, step: 0.1, help: 'Set the starting stem width. Shared stems can thicken where clearance allows.' },
  branchDiameter: { label: 'Branch diameter (mm)', min: 0.6, max: 12, step: 0.1, help: 'Set the width of the limb that carries the contact tips.' },
  branchAngle: { label: 'Max branch angle (°)', min: 0, max: 65, step: 1, help: 'Limit how far a branch can lean away from vertical.' },
  branchLength: { label: 'Max branch length (mm)', min: 1, max: 60, step: 0.1, help: 'Limit the length of a branch between the trunk and a needle.' },
  needleBase: { label: 'Needle base diameter (mm)', min: 0.3, max: 6, step: 0.05, help: 'Set the thicker end of the needle that joins the branch.' },
  needleTip: { label: 'Needle tip diameter (mm)', min: 0.15, max: 4, step: 0.05, help: 'Set the width of the small end closest to the model.' },
  needleAngle: { label: 'Max needle angle (°)', min: 0, max: 60, step: 1, help: 'Limit how far a needle can lean away from vertical.' },
  needleLength: { label: 'Max needle length (mm)', min: 0.5, max: 12, step: 0.1, help: 'Limit the reach of the tapered tip from its branch.' },
} satisfies Record<keyof SupportSettings, { label: string; min: number; max: number; step: number; help: string }>;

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
