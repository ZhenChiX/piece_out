import { useState } from 'react';
import { connectorFields, connectorProblem, defaultConnector } from '../mesh/connectorSettings.ts';
import type { ConnectorSettings } from '../mesh/types.ts';
import { hint } from './ControlTooltip.tsx';
import { NumberField } from './InspectorFields.tsx';

const fields = ['diameter', 'depth', 'clearance', 'u', 'v'] as const;

/** The latest cut stays intact while the worker proposes an aligned plug and socket. */
export function ConnectorTools({ blocked, busy, reviewing, onPreview, onApply, onDiscard }: {
  blocked?: string; busy: boolean; reviewing: boolean;
  onPreview: (settings: ConnectorSettings) => void; onApply: () => void; onDiscard: () => void;
}) {
  const [settings, setSettings] = useState(defaultConnector);
  const error = connectorProblem(settings);
  const locked = Boolean(blocked || busy || reviewing);
  return <details className="tool-panel collapsible-panel">
    <summary className="panel-title">Cut connector <small>Round peg</small></summary>
    {blocked ? <p className="tool-note">{blocked}</p> : <>
      <div className="grid-fields two">
        <label className="field">Peg side
          <select disabled={locked} value={settings.pegSide} {...hint('The other side receives the matching socket.')}
            onChange={(event) => setSettings({ ...settings, pegSide: event.target.value as ConnectorSettings['pegSide'] })}>
            <option value="negative">Negative</option><option value="positive">Positive</option>
          </select>
        </label>
        {fields.map((field) => <NumberField key={field} {...connectorFields[field]} disabled={locked} value={settings[field]}
          help={field === 'u' || field === 'v' ? 'Move along the cut face from its center.' : undefined}
          onChange={(value) => setSettings({ ...settings, [field]: value })} />)}
      </div>
      {error && <p className="tool-note geometry-warning" role="status">{error}</p>}
      {reviewing ? <>
        <p className="tool-note">The preview separates the pieces so you can inspect both faces. Applying keeps their mating coordinates.</p>
        <div className="repair-actions">
          <button type="button" className="button secondary" onClick={onDiscard}>Discard connector</button>
          <button type="button" className="button primary" onClick={onApply}>Apply connector</button>
        </div>
      </> : <button type="button" className="button primary" disabled={locked || Boolean(error)} onClick={() => onPreview(settings)}>
        Preview connector
      </button>}
    </>}
  </details>;
}
