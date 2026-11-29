import type { ReactNode } from 'react';
import { SUPPORT_NOZZLES, SUPPORT_PRESETS, SUPPORT_PROFILES, supportFields, supportInputBounds } from '../mesh/supportSettings.ts';
import type { SupportNozzle, SupportProfile, SupportSettings } from '../mesh/supportSettings.ts';
import type { OverhangStats, SupportStats } from '../mesh/types.ts';
import { hint } from './ControlTooltip.tsx';
import { Icon } from './Icon.tsx';
import { NumberField } from './InspectorFields.tsx';
import { previewColors } from './surfaceOverlay.ts';
import './supportTools.css';

export type SupportPlacement = 'automatic' | 'manual';

type Props = {
  placement: SupportPlacement;
  nozzle: SupportNozzle;
  settings: SupportSettings;
  profile: SupportProfile;
  customized: boolean;
  targetCount: number;
  hasDefects: boolean;
  disabled: boolean;
  settingsProblem: string | null;
  showOverhangs: boolean;
  measurement: OverhangStats | null;
  draft: SupportStats | null;
  results: { name: string; stats: SupportStats }[];
  action: ReactNode;
  onPlacement: (placement: SupportPlacement) => void;
  onProfile: (profile: SupportProfile) => void;
  onNozzle: (nozzle: SupportNozzle) => void;
  onChange: (settings: SupportSettings) => void;
  onHighlight: (visible: boolean) => void;
  onMeasure: () => void;
};

const format = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const settingsGroups = [
  { label: 'Contact and clearance', fields: ['overhangAngle', 'spacing', 'zGap', 'clearance'] },
  { label: 'Trunk and branches', fields: ['trunkDiameter', 'branchDiameter', 'branchAngle', 'branchLength'] },
  { label: 'Tapered needles', fields: ['needleBase', 'needleTip', 'needleAngle', 'needleLength'] },
] as const;

const suggested: Record<keyof SupportSettings, readonly [number, number]> = {
  overhangAngle: [30, 60], spacing: [2, 6], zGap: [0.08, 0.4], clearance: [0.15, 0.8],
  trunkDiameter: [1.5, 6], branchDiameter: [0.8, 3.5], branchAngle: [20, 50], branchLength: [5, 22],
  needleBase: [0.5, 1.8], needleTip: [0.3, 1], needleAngle: [15, 40], needleLength: [1, 4],
};

function SupportRange({ field, nozzle, settings, disabled, onChange }: {
  field: keyof SupportSettings; nozzle: SupportNozzle; settings: SupportSettings; disabled: boolean;
  onChange: (settings: SupportSettings) => void;
}) {
  const { label, help, step } = supportFields[field];
  const preset = SUPPORT_PRESETS[nozzle];
  const [min, max] = supportInputBounds(settings, field);
  const clamp = (value: number) => Math.max(min, Math.min(max, value));
  const [low, high] = field === 'zGap' ? [preset.layerHeight, 2 * preset.layerHeight] : suggested[field];
  const sliderMin = clamp(low), sliderMax = clamp(high);
  const value = settings[field];
  const change = (entered: number) => onChange({ ...settings, [field]: clamp(entered) });
  return <div className="support-range">
    <NumberField label={label} min={min} max={max} step={preset.steps[field] ?? step} disabled={disabled} value={value}
      help={help + ' Slider ' + sliderMin + '–' + sliderMax + '. Number entry ' + min + '–' + max + '.'} onChange={change} />
    {sliderMin < sliderMax && <>
      <input type="range" className="range" aria-label={label + ' suggested range'} min={sliderMin} max={sliderMax}
        step={preset.steps[field] ?? step} value={Math.max(sliderMin, Math.min(sliderMax, value))} disabled={disabled}
        {...hint(help)} onChange={(event) => change(event.target.valueAsNumber)} />
      <div className="support-range-labels"><span>{sliderMin}</span><span>{sliderMax}</span></div>
    </>}
  </div>;
}

/** Until applied, the worker result belongs to a preview and leaves scene history untouched. */
export function SupportTools({
  placement, nozzle, settings, profile, customized, disabled, targetCount, hasDefects, settingsProblem, showOverhangs, measurement, draft, results, action,
  onPlacement, onNozzle, onProfile, onChange, onHighlight, onMeasure,
}: Props) {
  const automatic = placement === 'automatic';
  const preset = SUPPORT_PRESETS[nozzle];
  const actions = action && <div className="inspector-action support-action">{action}</div>;
  return <>
    <section className="tool-panel support-tools" aria-labelledby="support-heading">
      <h2 id="support-heading"><Icon name="support" /> Support preparation</h2>
      <div className="support-choice">
        <span id="support-nozzle-label" className="field-label">Nozzle</span>
        <div className="segmented axis-buttons" role="group" aria-labelledby="support-nozzle-label">
          {SUPPORT_NOZZLES.map((size) => <button key={size} type="button" disabled={disabled} aria-pressed={nozzle === size}
            {...hint(size === '0.2' ? 'Use smaller tips and closer contact spacing for fine-nozzle printing.'
              : 'Use wider stems and a larger contact gap for standard-nozzle printing.')}
            onClick={() => onNozzle(size)}>{size} mm</button>)}
        </div>
      </div>
      <div className="support-choice">
        <span id="support-placement-label" className="field-label">Placement</span>
        <div className="segmented axis-buttons" role="group" aria-labelledby="support-placement-label">
          <button type="button" disabled={disabled} aria-pressed={automatic}
            {...hint('Compare plate orientations for coverage and support material.')}
            onClick={() => onPlacement('automatic')}>Automatic</button>
          <button type="button" disabled={disabled} aria-pressed={!automatic}
            {...hint('Route supports using each model’s current position and rotation.')}
            onClick={() => onPlacement('manual')}>Manual</button>
        </div>
      </div>
      <div className="support-choice">
        <span id="support-profile-label" className="field-label">Support preset</span>
        <div className="segmented axis-buttons" role="group" aria-labelledby="support-profile-label">
          {SUPPORT_PROFILES.map(({ id, label, help }) => <button key={id} type="button" disabled={disabled}
            aria-pressed={profile === id && !customized} {...hint(help)} onClick={() => onProfile(id)}>{label}</button>)}
        </div>
      </div>
      {customized && <p className="tool-note">Custom settings · {SUPPORT_PROFILES.find(({ id }) => id === profile)?.label} preset</p>}
      {!targetCount && <p className="tool-note">Select models to prepare supports. Shift+click to select several.</p>}
      {targetCount > 0 && !automatic && <p className="tool-note">Place face (F) or Drop to plate (P) to adjust the current pose.</p>}
      {hasDefects && <p className="tool-note geometry-warning">Check mesh winding and openings before printing. They can affect contact detection.</p>}
      {settingsProblem && <p role="status" className="tool-note geometry-warning">{settingsProblem}</p>}
      {!draft && actions}
      <div className="support-overhang" aria-label="Overhang inspection">
        <div className="support-row">
          <label className="plane-visibility"><input type="checkbox" checked={showOverhangs}
            {...hint('Color downward-facing surfaces that meet the overhang angle threshold.')}
            onChange={(event) => onHighlight(event.target.checked)} /> Show overhangs</label>
          <button type="button" className="text-button" disabled={disabled || targetCount !== 1}
            {...hint('Measure candidate surface area on one selected model. Shortcut A.')}
            onClick={onMeasure}>Measure overhangs</button>
        </div>
        {(showOverhangs || draft?.candidates) ? <p className="overlay-key">
          {showOverhangs && <span><i style={{ background: previewColors.overhang }} /> Overhang candidate</span>}
          {Boolean(draft?.supported) && <span><i className="support-swatch" /> Support preview</span>}
          {Boolean(draft?.blocked) && <span><i style={{ background: previewColors.missed }} /> Unreached contact</span>}
        </p> : null}
        {measurement && <dl className="support-stats" aria-label="Overhang measurement">
          <div><dt>Candidate area</dt><dd>{format.format(measurement.area)} mm²</dd></div>
          <div><dt>Share of surface</dt><dd>{format.format(measurement.surfaceArea ? 100 * measurement.area / measurement.surfaceArea : 0)}%</dd></div>
        </dl>}
      </div>
      {draft && <div className="support-report" role="status" aria-label="Support preview result">
        <div className="support-result-title">
          <strong>{draft.candidates ? draft.supported + ' / ' + draft.candidates + ' contacts reached' : 'No contacts at this angle and gap'}</strong>
          {draft.candidates > 0 && <span>{format.format(100 * draft.supported / draft.candidates)}%</span>}
        </div>
        {draft.candidates > 0 && <dl className="support-result-counts support-preview-stats">
          <div className={draft.blocked ? 'support-missed' : undefined}><dt>Unreached</dt><dd>{draft.blocked}</dd></div>
          <div><dt>Plate stems</dt><dd>{draft.roots}</dd></div>
          <div><dt>Mesh volume</dt><dd>{format.format(draft.volume)} mm³</dd></div>
        </dl>}
        {draft.spacing > settings.spacing && <p className="tool-note">Preview spacing up to {format.format(draft.spacing)} mm.</p>}
      </div>}
      {draft && actions}
      {results.length > 1 && <details className="support-breakdown" open={results.length <= 4}>
        <summary>Contacts by model</summary>
        <ul>{results.map(({ name, stats }, i) => <li key={i}>
          <span title={name}>{name}</span><strong>{stats.supported} / {stats.candidates}</strong>
        </li>)}</ul>
      </details>}
    </section>
    <details className="tool-panel collapsible-panel support-advanced">
      <summary className="panel-title">Advanced settings</summary>
      <dl className="support-reference" aria-label="Nozzle preset reference">
        <div><dt>Reference line width</dt><dd>{preset.lineWidth} mm</dd></div>
        <div><dt>Reference layer height</dt><dd>{preset.layerHeight} mm</dd></div>
      </dl>
      <p className="tool-note">Sliders show suggested ranges. Type a value for wider limits.</p>
      {settingsGroups.map(({ label, fields }, i) => <fieldset className="support-settings-group" key={label}>
        <legend>{label}</legend>
        <div className="grid-fields two support-settings-grid">{fields.map((key) => <SupportRange key={nozzle + key}
          field={key} nozzle={nozzle} disabled={disabled} settings={settings} onChange={onChange} />)}</div>
        {i === 0 && <p className="tool-note">Top gap is {format.format(settings.zGap / preset.layerHeight)} reference layers.</p>}
        {i === 2 && <p className="tool-note">Tip is {format.format(settings.needleTip / preset.lineWidth)} reference line widths across. Check the tip paths and gap in your slicer.</p>}
      </fieldset>)}
      <div className="support-reset"><button type="button" className="text-button" disabled={disabled}
        {...hint('Restore the selected support preset for this nozzle.')}
        onClick={() => onProfile(profile)}>Reset support settings</button></div>
    </details>
  </>;
}
