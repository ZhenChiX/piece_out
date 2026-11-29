import { useState } from 'react';
import { connectorFields, connectorProblem, connectorShapes, defaultConnector } from '../mesh/connectorSettings.ts';
import type { ConnectorSettings } from '../mesh/types.ts';
import { hint } from './ControlTooltip.tsx';
import { NumberField } from './InspectorFields.tsx';

const fields = ['diameter', 'depth', 'clearance', 'u', 'v'] as const;

/** The latest cut stays intact while the worker proposes an aligned plug and socket. */
export function ConnectorTools({ blocked, busy, reviewing, onPreview, onApply, onDiscard }: {
  blocked?: string; busy: boolean; reviewing: boolean;
  onPreview: (settings: ConnectorSettings) => void; onApply: () => void; onDiscard: () => void;
}) {
  const [shape, setShape] = useState<'flat' | ConnectorSettings['shape']>('flat');
  const [settings, setSettings] = useState(defaultConnector);
  const error = connectorProblem(settings);
  const locked = Boolean(blocked || busy || reviewing);
  return <details className="tool-panel collapsible-panel">
    <summary className="panel-title">Cut connector <small>{shape === 'flat' ? 'Flat' : connectorShapes.find(({ id }) => id === shape)?.label}</small></summary>
    {blocked ? <p className="tool-note">{blocked}</p> : <>
      <label className="field">Connector shape
        <select aria-label="Connector shape" disabled={locked} value={shape} onChange={(event) => {
          const next = event.currentTarget.value as typeof shape;
          setShape(next);
          if (next !== 'flat') setSettings({ ...settings, shape: next });
        }} {...hint(shape === 'flat' ? 'Keep both cut faces flat.' : connectorShapes.find(({ id }) => id === shape)?.help)}>
          <option value="flat">Flat · no connector</option>
          {connectorShapes.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      {shape !== 'flat' && <>
      <div className="grid-fields two">
        <label className="field">Protruding side
          <select aria-label="Protruding side" disabled={locked} value={settings.pegSide} {...hint('The other side receives the matching socket.')}
            onChange={(event) => setSettings({ ...settings, pegSide: event.target.value as ConnectorSettings['pegSide'] })}>
            <option value="positive">Positive · protrusion</option><option value="negative">Negative · protrusion</option>
          </select>
        </label>
        {fields.map((field) => <NumberField key={field} {...connectorFields[field]}
          label={field === 'diameter' && shape === 'square' ? 'Key width (mm)' : connectorFields[field].label} disabled={locked} value={settings[field]}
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
    </>}
  </details>;
}
