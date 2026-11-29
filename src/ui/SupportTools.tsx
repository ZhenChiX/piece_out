import type { ReactNode } from 'react';
import { SUPPORT_NOZZLES, SUPPORT_PRESETS, supportFields } from '../mesh/supportSettings.ts';
import type { SupportNozzle, SupportSettings } from '../mesh/supportSettings.ts';
import type { OverhangStats, SupportStats } from '../mesh/types.ts';
import { hint } from './ControlTooltip.tsx';
import { Icon } from './Icon.tsx';
import { NumberField } from './InspectorFields.tsx';
import { previewColors } from './surfaceOverlay.ts';

export type SupportPlacement = 'automatic' | 'manual';

type Props = {
  placement: SupportPlacement;
  nozzle: SupportNozzle;
  settings: SupportSettings;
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
  onNozzle: (nozzle: SupportNozzle) => void;
  onChange: (settings: SupportSettings) => void;
  onHighlight: (visible: boolean) => void;
  onMeasure: () => void;
};

const format = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const groups = [
  { title: 'Contact layout', fields: ['spacing', 'zGap', 'clearance'] },
  { title: 'Tree branches', fields: ['trunkDiameter', 'branchDiameter', 'branchAngle', 'branchLength'] },
  { title: 'Needle tips', fields: ['needleBase', 'needleTip', 'needleAngle', 'needleLength'] },
] as const;

/** Until applied, the worker result belongs to a preview and leaves scene history untouched. */
export function SupportTools({
  placement, nozzle, settings, disabled, targetCount, hasDefects, settingsProblem, showOverhangs, measurement, draft, results, action,
  onPlacement, onNozzle, onChange, onHighlight, onMeasure,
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
            {...hint('Find a plate face for each selected model before routing supports.')}
            onClick={() => onPlacement('automatic')}>Automatic</button>
          <button type="button" disabled={disabled} aria-pressed={!automatic}
            {...hint('Route supports using each model’s current position and rotation.')}
            onClick={() => onPlacement('manual')}>Manual</button>
        </div>
      </div>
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
        {(showOverhangs || draft?.supported) ? <p className="overlay-key">
          {showOverhangs && <span><i style={{ background: previewColors.overhang }} /> Overhang candidate</span>}
          {Boolean(draft?.supported) && <span><i className="support-swatch" /> Support preview</span>}
        </p> : null}
        {measurement && <dl className="support-stats" aria-label="Overhang measurement">
          <div><dt>Candidate area</dt><dd>{format.format(measurement.area)} mm²</dd></div>
          <div><dt>Share of surface</dt><dd>{format.format(measurement.surfaceArea ? 100 * measurement.area / measurement.surfaceArea : 0)}%</dd></div>
        </dl>}
      </div>
      {draft && <div className="support-report" role="status" aria-label="Support preview result">
        <strong>{draft.candidates ? draft.supported + ' / ' + draft.candidates + ' contacts reached' : 'No contacts at this angle and gap'}</strong>
        {draft.roots > 0 && <span>{draft.roots} plate {draft.roots === 1 ? 'root' : 'roots'}</span>}
        {draft.blocked > 0 && <p className="tool-note geometry-warning">
          {draft.blocked} unreachable. Review orientation, clearances and lengths. Move nearby models apart or add supports in your slicer.
        </p>}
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
      <p className="tool-note">Preset reference uses {preset.lineWidth} mm lines and {preset.layerHeight} mm layers. Set the print profile in your slicer.</p>
      <label className="field support-angle">Overhang angle from plate <output>{settings.overhangAngle}°</output>
        <input className="range" type="range" min={0} max={90} value={settings.overhangAngle} disabled={disabled}
          aria-label="Overhang angle" {...hint(supportFields.overhangAngle.help)}
          onChange={(event) => onChange({ ...settings, overhangAngle: event.target.valueAsNumber })} />
      </label>
      {groups.map(({ title, fields }) => <details key={title} name="support-settings" className="support-settings-group">
        <summary className="panel-title">{title}</summary>
        <div className="grid-fields two">{fields.map((key) => <NumberField key={nozzle + key} {...supportFields[key]}
          step={preset.steps[key] ?? supportFields[key].step}
          disabled={disabled} value={settings[key]} onChange={(value) => onChange({ ...settings, [key]: value })} />)}</div>
      </details>)}
      <div className="support-reset"><button type="button" className="text-button" disabled={disabled}
        {...hint('Restore the geometry defaults for the selected nozzle.')}
        onClick={() => onChange(preset.settings)}>Reset support settings</button></div>
    </details>
  </>;
}
