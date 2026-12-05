import { connectorFields, connectorShapes } from '../mesh/connectorSettings.ts';
import type { ConnectorSettings, CutSide } from '../mesh/types.ts';
import { hint } from './ControlTooltip.tsx';
import { NumberField } from './InspectorFields.tsx';

const fields = ['diameter', 'depth', 'clearance', 'u', 'v'] as const;

/** Configure the joint on the same draft that produces the highlighted cut pieces. */
export function ConnectorTools({ blocked, disabled, enabled, settings, detached, onToggle, onChange }: {
  blocked?: string; disabled: boolean; enabled: boolean; settings: ConnectorSettings; detached?: CutSide;
  onToggle: (enabled: boolean) => void; onChange: (settings: ConnectorSettings) => void;
}) {
  const sideLabel = (side: CutSide) => (side === 'positive' ? 'Positive' : 'Negative') +
    (detached ? detached === side ? ' · detached' : ' · remainder' : '');
  return <section className="cut-connectors" aria-label="Cut connector">
    <label className="plane-visibility">
      <input type="checkbox" checked={enabled} disabled={disabled || Boolean(blocked)}
        onChange={(event) => onToggle(event.target.checked)}
        {...hint('Preview a protrusion and matching socket before splitting.')} /> Add connector
    </label>
    {blocked && <p className="tool-note">{blocked}</p>}
    {enabled && <div className="grid-fields two connector-settings">
      <label className="field">Connector shape
        <select aria-label="Connector shape" disabled={disabled} value={settings.shape} onChange={(event) =>
          onChange({ ...settings, shape: event.currentTarget.value as ConnectorSettings['shape'] })}
          {...hint(connectorShapes.find(({ id }) => id === settings.shape)?.help)}>
          {connectorShapes.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      <label className="field">Protruding side
        <select aria-label="Protruding side" disabled={disabled} value={settings.pegSide} {...hint('The other piece receives the socket.')}
          onChange={(event) => onChange({ ...settings, pegSide: event.currentTarget.value as CutSide })}>
          <option value="positive">{sideLabel('positive')}</option><option value="negative">{sideLabel('negative')}</option>
        </select>
      </label>
      {fields.map((field) => <NumberField key={field} {...connectorFields[field]}
        label={field === 'diameter' && settings.shape === 'square' ? 'Key width (mm)' : connectorFields[field].label}
        disabled={disabled} value={settings[field]}
        help={field === 'u' || field === 'v' ? 'Move along the cut face from its center.' : undefined}
        onChange={(value) => onChange({ ...settings, [field]: value })} />)}
    </div>}
  </section>;
}
