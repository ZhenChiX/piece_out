import { useState } from 'react';
import type { Axis, Vec3 } from '../mesh/types.ts';
import { hint } from './ControlTooltip.tsx';
import { cleanNumber } from './scene.ts';

const axes: Axis[] = ['X', 'Y', 'Z'];

/** Show live gizmo values but let the user finish typing a signed decimal before committing one edit. */
export function NumberField({ label, compactLabel, hideLabel = false, help, value, disabled, onChange, min, max, step = 'any' }: {
  label: string; compactLabel?: string; hideLabel?: boolean; value: number; disabled: boolean; onChange: (value: number) => void;
  help?: string; min?: number; max?: number; step?: number | 'any';
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return <label className={compactLabel ? 'field axis-field' : 'field'}>{!hideLabel && (compactLabel ?? label)}
    <input type="number" aria-label={compactLabel || hideLabel ? label : undefined} step={step} min={min} max={max}
      disabled={disabled} value={draft ?? String(cleanNumber(value))} {...hint(help)}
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
export function VectorFields({ label, help, unit, value, disabled, onChange }: {
  label: string; help?: string; unit: '°' | 'mm'; value: Vec3; disabled: boolean; onChange: (value: Vec3) => void;
}) {
  return <fieldset className="numeric-group"><legend>{label} <small aria-hidden="true">{unit}</small></legend>
    <div className="grid-fields">{axes.map((axis, i) => <NumberField key={axis} compactLabel={axis} label={axis + ' (' + unit + ')'}
      help={help} value={value[i]} disabled={disabled} onChange={(entered) => {
        const next: Vec3 = [...value];
        next[i] = entered;
        onChange(next);
      }} />)}</div>
  </fieldset>;
}
