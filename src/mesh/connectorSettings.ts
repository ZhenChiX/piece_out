import type { ConnectorSettings } from './types.ts';

export const connectorFields = {
  diameter: { label: 'Peg diameter (mm)', min: 1, max: 40, step: 0.1 },
  depth: { label: 'Insertion depth (mm)', min: 0.5, max: 40, step: 0.1 },
  clearance: { label: 'Clearance per side (mm)', min: 0.05, max: 1, step: 0.05 },
  u: { label: 'Offset U (mm)', min: -1000, max: 1000, step: 0.1 },
  v: { label: 'Offset V (mm)', min: -1000, max: 1000, step: 0.1 },
};
export const connectorShapes = [
  { id: 'round', label: 'Round peg', help: 'Circular profile with straight sides.' },
  { id: 'square', label: 'Square key', help: 'Square profile that keys the parts against rotation.' },
  { id: 'tapered', label: 'Tapered peg', help: 'Narrower tip to guide insertion into the socket.' },
] as const;
export const defaultConnector: ConnectorSettings = { shape: 'round', diameter: 3, depth: 3, clearance: 0.2, u: 0, v: 0, pegSide: 'positive' };
export const taperedTipRatio = 0.7;

/** A conservative FDM starting point of three nozzle diameters at the narrowest tip. */
export function minimumPegWidth({ nozzle, shape }: ConnectorSettings): number {
  const width = nozzle === '0.2' ? 0.6 : nozzle === '0.4' ? 1.2 : 0;
  return Math.max(connectorFields.diameter.min, width / (shape === 'tapered' ? taperedTipRatio : 1));
}

export function connectorProblem(settings: ConnectorSettings): string | undefined {
  for (const key of Object.keys(connectorFields) as (keyof typeof connectorFields)[]) {
    const { label, min, max } = connectorFields[key];
    if (!Number.isFinite(settings[key]) || settings[key] < min || settings[key] > max) {
      return label + ' must be between ' + min + ' and ' + max + '.';
    }
  }
  if (!connectorShapes.some(({ id }) => id === settings.shape)) return 'Choose a connector shape.';
  if (settings.pegSide !== 'positive' && settings.pegSide !== 'negative') return 'Choose the part that receives the peg.';
  if (settings.nozzle && settings.nozzle !== '0.2' && settings.nozzle !== '0.4') return 'Choose a connector nozzle reference.';
  if (settings.diameter < minimumPegWidth(settings) - 1e-9) {
    return 'Use at least ' + (Math.ceil(minimumPegWidth(settings) * 10) / 10) + ' mm for this peg and nozzle.';
  }
}
