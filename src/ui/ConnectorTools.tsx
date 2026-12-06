import { connectorFields, connectorShapes } from '../mesh/connectorSettings.ts';
import type { ConnectorFit, ConnectorSettings, CutSide } from '../mesh/types.ts';
import { hint } from './ControlTooltip.tsx';
import { Icon } from './Icon.tsx';
import { NumberField } from './InspectorFields.tsx';

const fields = ['diameter', 'depth', 'clearance', 'u', 'v'] as const;

/** Configure the joint on the same draft that produces the highlighted cut pieces. */
export function ConnectorTools({ blocked, disabled, enabled, settings, detached, fit, picking, canPick,
  onToggle, onChange, onPlacement, onPick }: {
  blocked?: string; disabled: boolean; enabled: boolean; settings: ConnectorSettings; detached?: CutSide; fit?: ConnectorFit;
  picking: boolean; canPick: boolean;
  onToggle: (enabled: boolean) => void; onChange: (settings: ConnectorSettings) => void;
  onPlacement: (placement: NonNullable<ConnectorSettings['placement']>) => void; onPick: () => void;
}) {
  const sideLabel = (side: CutSide) => detached ? detached === side ? 'Detached' : 'Remainder'
    : side === 'positive' ? 'Positive' : 'Negative';
  return <section className="cut-connectors" aria-label="Cut connector">
    <label className="plane-visibility">
      <input type="checkbox" checked={enabled} disabled={disabled || Boolean(blocked)}
        onChange={(event) => onToggle(event.target.checked)}
        {...hint('Preview a protrusion and matching socket before splitting.')} /> <Icon name="connector" size={15} /> Add connector
    </label>
    {blocked && <p className="tool-note">{blocked}</p>}
    {enabled && <>
    <div className="panel-choice">
      <span className="field-label">Placement</span>
      <div className="segmented" role="group" aria-label="Connector placement">
        {(['auto', 'manual'] as const).map((placement) => <button type="button" key={placement} disabled={disabled}
          aria-pressed={(settings.placement ?? 'manual') === placement} onClick={() => onPlacement(placement)}
          {...hint(placement === 'auto' ? 'Find a seat with room for the peg and socket.' : 'Place the connector directly on the cut face.')}>
          {placement === 'auto' ? 'Auto' : 'Manual'}
        </button>)}
      </div>
    </div>
    {settings.placement !== 'auto' && <button type="button" className="button secondary connector-pick"
      aria-pressed={picking} disabled={disabled || !canPick} onClick={onPick}
      {...hint('Click the cut face or drag the marker to change the connector position.')}><Icon name="frame" size={15} /> Position on cut face</button>}
    {fit && <p className="tool-note connector-fit" role="status">
      <strong>Fits</strong> · {Number(fit.settings.diameter.toFixed(2))} mm wide × {Number(fit.settings.depth.toFixed(2))} mm deep
      <span>Face width limit here {Math.floor(fit.faceLimit * 10) / 10} mm</span>
    </p>}
    <div className="grid-fields two connector-settings">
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
      <label className="field">Nozzle reference
        <select value={settings.nozzle ?? '0.4'} disabled={disabled}
          {...hint('Sets a conservative minimum width at the peg tip and a wall allowance.')}
          onChange={(event) => onChange({ ...settings, nozzle: event.currentTarget.value as ConnectorSettings['nozzle'] })}>
          <option value="0.2">0.2 mm</option><option value="0.4">0.4 mm</option>
        </select>
      </label>
      {fields.filter((field) => settings.placement !== 'auto' || field !== 'u' && field !== 'v').map((field) => <NumberField key={field} {...connectorFields[field]}
        label={field === 'diameter' && settings.shape === 'square' ? 'Key width (mm)' : connectorFields[field].label}
        disabled={disabled} value={settings[field]}
        help={field === 'u' || field === 'v' ? 'Move along the cut face from its center.' : undefined}
        onChange={(value) => onChange({ ...settings, [field]: value })} />)}
    </div>
    </>}
  </section>;
}
