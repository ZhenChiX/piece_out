import type { ReactNode } from 'react';
import { SUPPORT_NOZZLES, SUPPORT_PRESETS, SUPPORT_PROFILES, organicFields, supportFields, supportInputBounds } from '../mesh/supportSettings.ts';
import type { SupportConfiguration, SupportField, SupportNozzle, SupportPlacement, SupportProfile, SupportSettings, SupportStyle } from '../mesh/supportSettings.ts';
import type { OverhangStats, SupportStats } from '../mesh/types.ts';
import { hint } from './ControlTooltip.tsx';
import { Icon } from './Icon.tsx';
import { NumberField } from './InspectorFields.tsx';
import { previewColors } from './surfaceOverlay.ts';
import './supportTools.css';

export const supportPrototypeNote = 'Support generation is an experimental prototype. Check the resulting supports in your slicer before printing.';

type Props = {
  placement: SupportPlacement;
  nozzle: SupportNozzle;
  config: SupportConfiguration;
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
  onStyle: (style: SupportStyle) => void;
  onNozzle: (nozzle: SupportNozzle) => void;
  onChange: (config: SupportConfiguration) => void;
  onHighlight: (visible: boolean) => void;
  onMeasure: () => void;
};

const format = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const contactGroup = { label: 'Contact and clearance', fields: ['overhangAngle', 'spacing', 'zGap', 'clearance'] } as const;
const settingsGroups = [
  contactGroup,
  { label: 'Trunk and branches', fields: ['trunkDiameter', 'branchDiameter', 'branchAngle', 'branchLength'] },
  { label: 'Tapered needles', fields: ['needleBase', 'needleTip', 'needleAngle', 'needleLength'] },
] as const;

const treeGroups = [
  contactGroup,
  { label: 'Tree branching', fields: ['trunkDiameter', 'contactDiameter', 'branchAngle', 'mergeDistance'] },
] as const;
type FieldKey = keyof SupportSettings | keyof typeof organicFields;
const suggested: Record<FieldKey, readonly [number, number]> = {
  overhangAngle: [25, 55], spacing: [2, 6], zGap: [0.08, 0.4], clearance: [0.15, 0.8],
  trunkDiameter: [1.5, 6], branchDiameter: [0.8, 3.5], branchAngle: [20, 50], branchLength: [5, 22],
  contactDiameter: [0.55, 1.5], mergeDistance: [0, 14], needleBase: [0.5, 1.8], needleTip: [0.3, 1], needleAngle: [15, 40], needleLength: [1, 4],
};

function SupportRange({ field, details, value, limits, step, nozzle, disabled, onChange }: {
  field: FieldKey; details: SupportField; value: number; limits: [number, number]; step: number;
  nozzle: SupportNozzle; disabled: boolean; onChange: (value: number) => void;
}) {
  const { label, help } = details;
  const [min, max] = limits;
  const layerHeight = SUPPORT_PRESETS[nozzle].layerHeight;
  const clamp = (value: number) => Math.max(min, Math.min(max, value));
  const [low, high] = field === 'zGap' ? [layerHeight, 2 * layerHeight] : suggested[field];
  const sliderMin = clamp(low), sliderMax = clamp(high);
  const change = (entered: number) => onChange(clamp(entered));
  return <div className="support-range">
    <NumberField label={label} min={min} max={max} step={step} disabled={disabled} value={value}
      help={help + ' Slider ' + sliderMin + '–' + sliderMax + '. Number entry ' + min + '–' + max + '.'} onChange={change} />
    {sliderMin < sliderMax && <>
      <input type="range" className="range" aria-label={label + ' suggested range'} min={sliderMin} max={sliderMax}
        step={step} value={Math.max(sliderMin, Math.min(sliderMax, value))} disabled={disabled}
        {...hint(help)} onChange={(event) => change(event.target.valueAsNumber)} />
      <div className="support-range-labels"><span>{sliderMin}</span><span>{sliderMax}</span></div>
    </>}
  </div>;
}

/** Until applied, the worker result belongs to a preview and leaves scene history untouched. */
export function SupportTools({
  placement, nozzle, config, profile, customized, disabled, targetCount, hasDefects, settingsProblem, showOverhangs, measurement, draft, results, action,
  onPlacement, onStyle, onNozzle, onProfile, onChange, onHighlight, onMeasure,
}: Props) {
  const automatic = placement === 'automatic';
  const { settings, style } = config;
  const preset = SUPPORT_PRESETS[nozzle];
  const gapLayers = settings.zGap / preset.layerHeight;
  const gapNote = <p className="tool-note">Top gap spans {format.format(gapLayers)} reference {gapLayers === 1 ? 'layer' : 'layers'}.</p>;
  const actions = action && <div className="inspector-action support-action">{action}</div>;
  return <>
    <section className="tool-panel support-tools" aria-labelledby="support-heading">
      <header className="support-heading">
        <h2 id="support-heading" className="panel-title"><Icon name="support" /> Support preparation</h2>
        <span className="support-prototype" role="img" tabIndex={0} aria-label="Support prototype"
          {...hint(supportPrototypeNote)}>
          <Icon name="alert" size={18} />
        </span>
      </header>
      <div className="panel-choice">
        <span id="support-style-label" className="field-label">Style</span>
        <div className="segmented" role="group" aria-labelledby="support-style-label">
          <button type="button" disabled={disabled} aria-pressed={style === 'hybrid'}
            {...hint('Route tree trunks with separate tapered contact needles.')} onClick={() => onStyle('hybrid')}>Hybrid</button>
          <button type="button" disabled={disabled} aria-pressed={style === 'organic'}
            {...hint('Grow curved branches into shared, hollow stems with solid feet and forks.')}
            onClick={() => onStyle('organic')}>Tree</button>
        </div>
      </div>
      <div className="panel-choice">
        <span id="support-nozzle-label" className="field-label">Nozzle</span>
        <div className="segmented axis-buttons" role="group" aria-labelledby="support-nozzle-label">
          {SUPPORT_NOZZLES.map((size) => <button key={size} type="button" disabled={disabled} aria-pressed={nozzle === size}
            {...hint(size === '0.2' ? 'Use smaller tips and closer contact spacing for fine-nozzle printing.'
              : 'Use wider stems and a larger contact gap for standard-nozzle printing.')}
            onClick={() => onNozzle(size)}>{size} mm</button>)}
        </div>
      </div>
      <div className="panel-choice">
        <span id="support-placement-label" className="field-label">Placement</span>
        <div className="segmented" role="group" aria-labelledby="support-placement-label">
          <button type="button" disabled={disabled} aria-pressed={automatic}
            {...hint('Compare plate orientations for coverage and support material. Miniature starts with a one-layer top gap.')}
            onClick={() => onPlacement('automatic')}>Automatic</button>
          <button type="button" disabled={disabled} aria-pressed={!automatic}
            {...hint('Keep the current position and rotation. Miniature starts with more upright branches and a two-layer top gap.')}
            onClick={() => onPlacement('manual')}>Manual</button>
        </div>
      </div>
      <div className="panel-choice">
        <span id="support-profile-label" className="field-label">Support preset</span>
        <div className="segmented" role="group" aria-labelledby="support-profile-label">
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
      {draft && <div className="panel-review support-report" role="status" aria-label="Support preview result">
        <div className="review-title">
          <strong>{draft.candidates ? draft.supported + ' / ' + draft.candidates + ' contacts reached' : 'No contacts at this angle and gap'}</strong>
          {draft.candidates > 0 && <span>{format.format(100 * draft.supported / draft.candidates)}%</span>}
        </div>
        {draft.candidates > 0 && <dl className="support-result-counts support-preview-stats">
          <div className={draft.blocked ? 'support-missed' : undefined}><dt>Unreached</dt><dd>{draft.blocked}</dd></div>
          <div><dt>Plate stems</dt><dd>{draft.roots}</dd>{Boolean(draft.hollowRoots) && <small>{draft.hollowRoots} hollow</small>}</div>
          <div><dt>Mesh volume</dt><dd>{format.format(draft.volume)} mm³</dd></div>
        </dl>}
        {draft.spacing > settings.spacing && <p className="tool-note">Preview spacing up to {format.format(draft.spacing)} mm.</p>}
      </div>}
      {draft && actions}
      {results.length > 1 && <details className="support-breakdown" open={results.length <= 4}>
        <summary className="section-summary">Contacts by model</summary>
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
      <p className="tool-note">PLA starting points. Sliders show suggested ranges. Type a value for wider limits.</p>
      {config.style === 'hybrid' ? settingsGroups.map(({ label, fields }, i) => <fieldset className="support-settings-group" key={label}>
        <legend>{label}</legend>
        <div className="grid-fields two support-settings-grid">{fields.map((field) => <SupportRange key={nozzle + field}
          field={field} details={supportFields[field]} limits={supportInputBounds(config.settings, field)}
          step={preset.steps[field] ?? supportFields[field].step} value={config.settings[field]} nozzle={nozzle} disabled={disabled}
          onChange={(value) => onChange({ style: 'hybrid', settings: { ...config.settings, [field]: value } })} />)}</div>
        {i === 0 && gapNote}
        {i === 2 && <p className="tool-note">Tip is {format.format(config.settings.needleTip / preset.lineWidth)} reference line widths across. Check the tip paths and gap in your slicer.</p>}
      </fieldset>) : treeGroups.map(({ label, fields }, i) => <fieldset className="support-settings-group" key={label}>
        <legend>{label}</legend>
        <div className="grid-fields two support-settings-grid">{fields.map((field) => {
          const details = organicFields[field];
          const min = field === 'trunkDiameter' ? Math.max(details.min, config.settings.contactDiameter) : details.min;
          const max = field === 'contactDiameter' ? Math.min(details.max, config.settings.trunkDiameter) : details.max;
          return <SupportRange key={nozzle + field} field={field} details={details} limits={[min, max]}
            step={field === 'contactDiameter' || field === 'mergeDistance' ? details.step : preset.steps[field] ?? details.step}
            value={config.settings[field]} nozzle={nozzle} disabled={disabled}
            onChange={(value) => onChange({ style: 'organic', settings: { ...config.settings, [field]: value } })} />;
        })}</div>
        {i === 0 && gapNote}
        {i === 1 && <div className="organic-walls">
          <label className="field">Stem walls
            <select value={config.settings.wallLines} disabled={disabled}
              {...hint('Choose how many reference line widths to leave around the hollow core. Short or narrow stems may need a solid core.')}
              onChange={(event) => onChange({ style: 'organic', settings: { ...config.settings, wallLines: Number(event.target.value) } })}>
              <option value={1}>Hollow · 1 line</option>
              <option value={2}>Hollow · 2 lines</option>
              <option value={3}>Hollow · 3 lines</option>
              <option value={0}>Solid</option>
            </select>
          </label>
          {config.settings.wallLines > 0 && <p className="tool-note">Walls start at {format.format(config.settings.wallLines * preset.lineWidth)} mm. Feet and forks stay solid.</p>}
        </div>}
      </fieldset>)}
      <div className="support-reset"><button type="button" className="text-button" disabled={disabled}
        {...hint('Restore this preset for the current style, nozzle, and placement mode.')}
        onClick={() => onProfile(profile)}>Reset support settings</button></div>
    </details>
  </>;
}
