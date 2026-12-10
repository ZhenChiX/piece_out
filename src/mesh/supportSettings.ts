/** Distances and diameters are millimeters. Tree and needle angles are from build vertical. */
export const DEFAULT_SUPPORT_SETTINGS = {
  overhangAngle: 45,
  spacing: 3.5,
  zGap: 0.2,
  clearance: 0.35,
  trunkDiameter: 3.2,
  branchDiameter: 2,
  branchAngle: 38,
  branchLength: 14,
  needleBase: 1.15,
  needleTip: 0.6,
  needleAngle: 28,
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
      overhangAngle: 42, branchAngle: 35, needleAngle: 26, spacing: 2.6, zGap: 0.08, clearance: 0.25, trunkDiameter: 2.4,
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
  spacing: { label: 'Contact spacing (mm)', min: 1, max: 30, step: 0.1, help: 'Set the preferred spacing between contacts. Wide overhangs may use a coarser preview grid.' },
  zGap: { label: 'Top Z gap (mm)', min: 0.05, max: 3, step: 0.05, help: 'Set the vertical gap between the support and the sampled surface.' },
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

export const SUPPORT_PROFILES = [
  { id: 'light', label: 'Light', help: 'Use fewer contacts and slimmer supports for easier cleanup.' },
  { id: 'balanced', label: 'Balanced', help: 'Start here for a mix of detail, coverage and stem size.' },
  { id: 'strong', label: 'Strong', help: 'Sample more overhangs and give the trunk and tips more material.' },
] as const;
export type SupportProfile = typeof SUPPORT_PROFILES[number]['id'];

const profileOverrides: Record<SupportNozzle, Record<'light' | 'strong', Partial<SupportSettings>>> = {
  '0.2': {
    light: { overhangAngle: 36, spacing: 3.4, trunkDiameter: 2, branchDiameter: 1.25, needleBase: 0.75 },
    strong: { overhangAngle: 48, spacing: 2.1, trunkDiameter: 3.2, branchDiameter: 1.85, needleBase: 1.05, needleTip: 0.55 },
  },
  '0.4': {
    light: { overhangAngle: 38, spacing: 4.5, trunkDiameter: 2.6, branchDiameter: 1.6, needleBase: 0.95 },
    strong: { overhangAngle: 50, spacing: 2.8, trunkDiameter: 4.2, branchDiameter: 2.45, needleBase: 1.4, needleTip: 0.8 },
  },
};

/** Geometry starting points. Preserve each nozzle's reference Z gap and lean limits. */
export function supportProfileSettings(nozzle: SupportNozzle, profile: SupportProfile): SupportSettings {
  const settings = SUPPORT_PRESETS[nozzle].settings;
  return profile === 'balanced' ? settings : { ...settings, ...profileOverrides[nozzle][profile] };
}

const diameterOrder = ['trunkDiameter', 'branchDiameter', 'needleBase', 'needleTip'] as const;

/** Bound editor inputs by worker limits and neighboring diameters so a taper stays valid. */
export function supportInputBounds(settings: SupportSettings, field: keyof SupportSettings): [number, number] {
  const { min, max } = supportFields[field];
  const index = diameterOrder.findIndex((key) => key === field);
  const narrower = index < 0 ? undefined : diameterOrder[index + 1];
  const wider = index > 0 ? diameterOrder[index - 1] : undefined;
  return [narrower ? Math.max(min, settings[narrower]) : min, wider ? Math.min(max, settings[wider]) : max];
}


export type SupportStyle = 'hybrid' | 'organic';
export type OrganicSettings = Pick<SupportSettings,
  'overhangAngle' | 'spacing' | 'zGap' | 'clearance' | 'trunkDiameter' | 'branchAngle'> & {
    contactDiameter: number;
    mergeDistance: number;
    wallLines: number;
    lineWidth: number;
    layerHeight: number;
  };
export type SupportConfiguration = { style: 'hybrid'; settings: SupportSettings } | { style: 'organic'; settings: OrganicSettings };
export type SupportField = { label: string; min: number; max: number; step: number; help: string };

export const organicFields: Record<Exclude<keyof OrganicSettings, 'wallLines' | 'lineWidth' | 'layerHeight'>, SupportField> = {
  overhangAngle: supportFields.overhangAngle,
  spacing: supportFields.spacing,
  zGap: supportFields.zGap,
  clearance: supportFields.clearance,
  trunkDiameter: supportFields.trunkDiameter,
  branchAngle: supportFields.branchAngle,
  contactDiameter: { label: 'Contact diameter (mm)', min: 0.35, max: 6, step: 0.05,
    help: 'Set the width of the branch end just below the model.' },
  mergeDistance: { label: 'Merge reach (mm)', min: 0, max: 25, step: 0.1,
    help: 'Set how far apart branches can be before they need separate roots. Zero uses individual stems.' },
};

export function organicProfileSettings(nozzle: SupportNozzle, profile: SupportProfile): OrganicSettings {
  const { overhangAngle, spacing, zGap, clearance, trunkDiameter, branchAngle } = supportProfileSettings(nozzle, profile);
  const { lineWidth, layerHeight } = SUPPORT_PRESETS[nozzle];
  const fine = nozzle === '0.2';
  const contactDiameter = profile === 'strong' ? (fine ? 1.1 : 1.6) : profile === 'light' ? (fine ? 0.7 : 1) : fine ? 0.85 : 1.25;
  return { overhangAngle, spacing, zGap, clearance, trunkDiameter, branchAngle, contactDiameter,
    mergeDistance: fine ? 6 : 8, wallLines: profile === 'light' ? 1 : profile === 'strong' ? 3 : 2, lineWidth, layerHeight };
}

export function validateOrganicSettings(settings: OrganicSettings): void {
  for (const [key, { label, min, max }] of Object.entries(organicFields)) {
    const value = settings[key as keyof OrganicSettings];
    if (!Number.isFinite(value) || value < min || value > max) {
      throw new Error(label + ' must be between ' + min + ' and ' + max + '.');
    }
  }
  if (settings.contactDiameter > settings.trunkDiameter) throw new Error('Contact diameter must fit within the trunk diameter.');
  if (![0, 1, 2, 3].includes(settings.wallLines)) throw new Error('Choose solid stems or one to three wall lines.');
  if (!Object.values(SUPPORT_PRESETS).some(({ lineWidth, layerHeight }) =>
    settings.lineWidth === lineWidth && settings.layerHeight === layerHeight)) throw new Error('Choose a supported Organic nozzle profile.');
}

export function validateSupportConfiguration(config: SupportConfiguration): void {
  if (config.style === 'organic') validateOrganicSettings(config.settings);
  else validateSupportSettings(config.settings);
}
