import { DEFAULT_SUPPORT_SETTINGS, supportFields } from '../mesh/supportSettings.ts';
import type { SupportSettings } from '../mesh/supportSettings.ts';
import type { OverhangStats, SupportStats } from '../mesh/types.ts';
import { Icon } from './Icon.tsx';
import { NumberField } from './InspectorFields.tsx';
import { previewColors } from './surfaceOverlay.ts';

export type SupportProfile = 'automatic' | 'manual';

type Props = {
  profile: SupportProfile;
  settings: SupportSettings;
  targetCount: number;
  hasDefects: boolean;
  disabled: boolean;
  settingsProblem: string | null;
  showOverhangs: boolean;
  measurement: OverhangStats | null;
  draft: SupportStats | null;
  results: { name: string; stats: SupportStats }[];
  onProfile: (profile: SupportProfile) => void;
  onChange: (settings: SupportSettings) => void;
  onHighlight: (visible: boolean) => void;
  onMeasure: () => void;
};

const format = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const groups = [
  { title: 'Contact layout', fields: ['spacing', 'zGap', 'clearance'], note: 'Top Z gap is measured at the needle tip center.' },
  { title: 'Tree branches', fields: ['trunkDiameter', 'branchDiameter', 'branchAngle', 'branchLength'],
    note: 'Feet widen at the plate when clearance allows. Angles are measured from vertical.' },
  { title: 'Needle tips', fields: ['needleBase', 'needleTip', 'needleAngle', 'needleLength'],
    note: 'Short tapered tips meet the overhang from below. Angles are measured from vertical.' },
] as const;

/** Until applied, the worker result belongs to a preview and leaves scene history untouched. */
export function SupportTools({
  profile, settings, disabled, targetCount, hasDefects, settingsProblem, showOverhangs, measurement, draft, results,
  onProfile, onChange, onHighlight, onMeasure,
}: Props) {
  const automatic = profile === 'automatic';
  return <>
    <section className="tool-panel support-tools" aria-labelledby="support-heading">
      <h2 id="support-heading"><Icon name="support" /> Support preparation</h2>
      <div className="segmented axis-buttons" role="group" aria-label="Support setup">
        <button type="button" disabled={disabled} aria-pressed={automatic} onClick={() => onProfile('automatic')}>Automatic</button>
        <button type="button" disabled={disabled} aria-pressed={!automatic} onClick={() => onProfile('manual')}>Manual</button>
      </div>
      <p className="tool-note">{!targetCount ? 'Select models to prepare supports. Shift+click to select several.' : automatic
        ? 'Finds a plate face and routes supports for each selected model.'
        : 'Use the current pose. Place face (F) or Drop to plate (P) to adjust it.'}</p>
      {hasDefects && <p className="tool-note geometry-warning">Check mesh winding and openings before printing. They can affect contact detection.</p>}
      <div className="support-overhang" aria-label="Overhang inspection">
        <div className="support-row">
          <label className="plane-visibility"><input type="checkbox" checked={showOverhangs}
            onChange={(event) => onHighlight(event.target.checked)} /> Show overhangs</label>
          <button type="button" className="text-button" title="Measure overhangs (A)" disabled={disabled || targetCount !== 1}
            onClick={onMeasure}>Measure overhangs</button>
        </div>
        <label className="field support-angle">Overhang angle from plate <output>{settings.overhangAngle}°</output>
          {!automatic && <input className="range" type="range" min={0} max={90} value={settings.overhangAngle} disabled={disabled}
            aria-label="Overhang angle" onChange={(event) => onChange({ ...settings, overhangAngle: event.target.valueAsNumber })} />}
        </label>
        {(showOverhangs || draft?.supported) ? <p className="overlay-key">
          {showOverhangs && <span><i style={{ background: previewColors.overhang }} /> Overhang candidate</span>}
          {Boolean(draft?.supported) && <span><i className="support-swatch" /> Support preview</span>}
        </p> : null}
        {measurement && <dl className="support-stats" aria-label="Overhang measurement">
          <div><dt>Candidate area</dt><dd>{format.format(measurement.area)} mm²</dd></div>
          <div><dt>Share of surface</dt><dd>{format.format(measurement.surfaceArea ? 100 * measurement.area / measurement.surfaceArea : 0)}%</dd></div>
        </dl>}
      </div>
      {settingsProblem && <p role="status" className="tool-note geometry-warning">{settingsProblem}</p>}
      {draft && <div className="support-report" role="status" aria-label="Support preview result">
        <strong>{draft.candidates ? draft.supported + ' / ' + draft.candidates + ' contacts reached' : 'No contacts at this angle and gap'}</strong>
        {draft.roots > 0 && <span>{draft.roots} plate {draft.roots === 1 ? 'root' : 'roots'}</span>}
        {draft.blocked > 0 && <p className="tool-note geometry-warning">
          {draft.blocked} unreachable. Review orientation, clearances and lengths. Move nearby models apart or add supports in your slicer.
        </p>}
      </div>}
      {results.length > 1 && <details className="support-breakdown">
        <summary>Contacts by model</summary>
        <ul>{results.map(({ name, stats }, i) => <li key={i}>
          <span title={name}>{name}</span><strong>{stats.supported} / {stats.candidates}</strong>
        </li>)}</ul>
      </details>}
    </section>
    {!automatic && <>
      {groups.map(({ title, fields, note }) => <details key={title} name="support-settings" className="tool-panel collapsible-panel">
        <summary className="panel-title">{title}</summary>
        <div className="grid-fields two">{fields.map((key) => <NumberField key={key} {...supportFields[key]}
          disabled={disabled} value={settings[key]} onChange={(value) => onChange({ ...settings, [key]: value })} />)}</div>
        <p className="tool-note">{note}</p>
      </details>)}
      <div className="support-reset"><button type="button" className="text-button" disabled={disabled}
        onClick={() => onChange(DEFAULT_SUPPORT_SETTINGS)}>Reset support settings</button></div>
    </>}
  </>;
}
