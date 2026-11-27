import { useState } from 'react';
import type { Axis, CutRegion, Vec3 } from '../mesh/types.ts';
import { planeAxes } from '../mesh/types.ts';
import { cleanNumber } from './scene.ts';

const axes: Axis[] = ['X', 'Y', 'Z'];

/** Show live gizmo values but let the user finish typing a signed decimal before committing one edit. */
export function NumberField({ label, value, disabled, onChange, min, max, step = 'any' }: {
  label: string; value: number; disabled: boolean; onChange: (value: number) => void;
  min?: number; max?: number; step?: number | 'any';
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return <label className="field">{label}
    <input type="number" step={step} min={min} max={max} disabled={disabled} value={draft ?? String(cleanNumber(value))}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={(event) => {
        const entered = event.currentTarget.valueAsNumber;
        if (draft !== null && Number.isFinite(entered) && entered !== value) onChange(entered);
        setDraft(null);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') event.currentTarget.value = String(value);
        if (event.key === 'Escape' || event.key === 'Enter') event.currentTarget.blur();
      }} />
  </label>;
}

/** Edit absolute XYZ offsets in mm or angles in degrees through the same pose path as a mouse drag. */
export function VectorFields({ label, unit, value, disabled, onChange }: {
  label: string; unit: '°' | 'mm'; value: Vec3; disabled: boolean; onChange: (value: Vec3) => void;
}) {
  return <fieldset className="numeric-group"><legend>{label}</legend>
    <div className="grid-fields">{axes.map((axis, i) => <NumberField key={axis} label={axis + ' (' + unit + ')'}
      value={value[i]} disabled={disabled} onChange={(entered) => {
        const next: Vec3 = [...value];
        next[i] = entered;
        onChange(next);
      }} />)}</div>
  </fieldset>;
}

/** Use preset world-axis labels while aligned, then the cutter's U/V axes after a free rotation. */
export function RegionFields({ region, axis, tilted, disabled, onChange, onFit }: {
  region: CutRegion; axis: Axis; tilted: boolean; disabled: boolean;
  onChange: (region: CutRegion) => void; onFit: () => void;
}) {
  const [i, j] = planeAxes[axis];
  const u = tilted ? 'U' : axes[i], v = tilted ? 'V' : axes[j];
  const fields = [['u', 'Center ' + u], ['v', 'Center ' + v], ['width', 'Width ' + u], ['height', 'Height ' + v]] as const;
  return <div className="local-fields">
    <div className="grid-fields two">{fields.map(([key, label]) => <NumberField key={key}
      label={label + ' (mm)'} value={region[key]} disabled={disabled}
      onChange={(value) => onChange({ ...region, [key]: value })} />)}</div>
    <div className="region-actions"><label className="field">Detach side
      <select value={region.side} disabled={disabled} onChange={(event) =>
        onChange({ ...region, side: event.target.value as CutRegion['side'] })}>
        <option value="positive">Positive</option><option value="negative">Negative</option>
      </select>
    </label><button type="button" className="text-button" onClick={onFit} disabled={disabled}>Fit region to selection</button></div>
  </div>;
}
