import { useEffect, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { LARGE_STL_BYTES, MAX_INPUT_TRIANGLES, MAX_STL_BYTES } from '../mesh/stl.ts';
import { axisIndex, planeAxes } from '../mesh/types.ts';
import type { Axis, CutRegion, Job, MeshAsset, Plane, RepairReport, ScenePart, Vec3 } from '../mesh/types.ts';
import { Icon } from './Icon.tsx';
import { Viewport } from './Viewport.tsx';
import type { Quality } from './Viewport.tsx';
import {
  cleanNumber, commitScene, emptyScene, fitPlane, fitRegion, initialHistory, newPart,
  restoreScene, sceneBounds, targetOf,
} from './scene.ts';
import type { Scene } from './scene.ts';
import { useMeshJobs } from './useMeshJobs.ts';

const axes: Axis[] = ['X', 'Y', 'Z'];
const unitScales = { millimeters: 1, inches: 25.4 } as const;
type Unit = keyof typeof unitScales;
type RepairProposal = { id: string; asset: MeshAsset; report: RepairReport };
const countFormat = new Intl.NumberFormat('en-US');
const measureFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 });
const durationFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 });

/** Deliver the exact worker output using the browser's native download system. */
function download(file: File): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Show separate topology counts when the closed-solid check fails. */
function Health({ asset }: { asset: MeshAsset }) {
  const { problem, health } = asset.inspection;
  return <>
    <p className={problem ? 'geometry-warning' : 'geometry-ready'}>{problem ?? 'Closed mesh · ready to cut'}</p>
    {problem && health && <p className="tool-note">
      {countFormat.format(health.zeroArea)} zero-area faces · {countFormat.format(health.boundary)} open edges · {countFormat.format(health.nonManifold)} non-manifold or misoriented edges
    </p>}
  </>;
}

/** Keep a numeric rotation draft in the control until Enter or blur commits one action. */
function RotationFields({ part, disabled, onRotate }: {
  part: ScenePart; disabled: boolean; onRotate: (id: string, rotation: Vec3) => void;
}) {
  return <div className="grid-fields">{axes.map((axis, i) => <label key={axis} className="field">
    {axis} (°)
    <input type="number" step="any" disabled={disabled} key={`${part.id}:${part.rotation[i]}`}
      defaultValue={part.rotation[i]}
      onBlur={(event) => {
        const value = event.target.valueAsNumber;
        if (!Number.isFinite(value)) {
          event.target.value = String(part.rotation[i]);
          return;
        }
        const rotation = [...part.rotation] as Vec3;
        rotation[i] = value;
        onRotate(part.id, rotation);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape') {
          event.currentTarget.value = String(part.rotation[i]);
          event.currentTarget.blur();
        }
      }} />
  </label>)}</div>;
}

/** Present the actual model-space footprint rather than a camera-dependent cut area. */
function RegionFields({ region, axis, disabled, onChange, onFit }: {
  region: CutRegion; axis: Axis; disabled: boolean;
  onChange: (region: CutRegion) => void; onFit: () => void;
}) {
  const [u, v] = planeAxes[axis];
  const fields = [
    ['u', `Center ${axes[u]} (mm)`], ['v', `Center ${axes[v]} (mm)`],
    ['width', `Width ${axes[u]} (mm)`], ['height', `Height ${axes[v]} (mm)`],
  ] as const;
  return <div className="local-fields">
    <div className="grid-fields two">{fields.map(([key, label]) => <label className="field" key={key}>{label}
      <input type="number" step="any" disabled={disabled}
        value={Number.isFinite(region[key]) ? region[key] : ''}
        onChange={(event) => onChange({ ...region, [key]: event.target.valueAsNumber })} />
    </label>)}</div>
    <label className="field">Detach side
      <select value={region.side} disabled={disabled} onChange={(event) =>
        onChange({ ...region, side: event.target.value as CutRegion['side'] })}>
        <option value="positive">Positive</option><option value="negative">Negative</option>
      </select>
    </label>
    <button type="button" className="text-button" onClick={onFit} disabled={disabled}>Fit region to selection</button>
    <p className="tool-note">Drag a blue corner or enter dimensions to enclose a complete seam.</p>
  </div>;
}

/** Connect scene history, selection and editor controls to worker transactions. */
export function App() {
  const jobs = useMeshJobs();
  const picker = useRef<HTMLInputElement>(null);
  const historyRef = useRef(initialHistory);
  const [history, setHistory] = useState(initialHistory);
  const [units, setUnits] = useState<Unit>('millimeters');
  const [plane, setPlane] = useState<Plane>({ axis: 'Z', offset: 0 });
  const [quality, setQuality] = useState<Quality>('Auto');
  const [rotating, setRotating] = useState(false);
  const [showPlane, setShowPlane] = useState(true);
  const [frame, setFrame] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [repair, setRepair] = useState<RepairProposal | null>(null);
  const { parts, selection, cut } = history.present;
  const selected = parts.filter((part) => selection.includes(part.id));
  const active = selected.length === 1 ? selected[0] : null;
  const model = active?.asset.inspection;
  const activeRepair = repair && repair.id === active?.id ? repair : null;
  const bounds = sceneBounds(selected);
  const normal = axisIndex[plane.axis];
  const low = bounds?.min[normal] ?? 0;
  const high = bounds?.max[normal] ?? 0;
  const busy = Boolean(jobs.progress);
  const cutReady = !busy && selected.length > 0 && (!plane.region || selected.length === 1) &&
    selected.every(({ asset }) => asset.inspection.volume !== null) &&
    plane.offset > low && plane.offset < high &&
    (!plane.region || [plane.region.u, plane.region.v, plane.region.width, plane.region.height].every(Number.isFinite) &&
      plane.region.width > 0 && plane.region.height > 0);
  const canExport = selected.length > 0 && selected.every(({ asset }) => asset.inspection.volume !== null);

  /** Make synchronous scene reads safe inside worker completion and pointer callbacks. */
  function publish(next: typeof initialHistory): void {
    historyRef.current = next;
    setHistory(next);
  }

  /** Report an over-budget edit and keep both the scene and history unchanged. */
  function commit(next: Scene): boolean {
    try {
      publish(commitScene(historyRef.current, next));
      setRepair(null);
      return true;
    } catch (error) {
      jobs.setNotice({ kind: 'error', text: error instanceof Error ? error.message : String(error) });
      return false;
    }
  }

  /** Use selection clicks without adding entries to undo history. */
  function select(id: string | null, toggle = false): void {
    if (busy) return;
    const current = historyRef.current;
    const previous = current.present.selection;
    const next = id === null ? (toggle ? previous : []) : toggle
      ? (previous.includes(id) ? previous.filter((value) => value !== id) : [...previous, id])
      : [id];
    if (next.length === previous.length && next.every((value, i) => value === previous[i])) return;
    publish({ ...current, present: { ...current.present, selection: next } });
    setRepair(null);
    setPlane(fitPlane(sceneBounds(current.present.parts.filter((part) => next.includes(part.id))), plane.axis, plane.region));
  }

  /** Add one asset, or replace the selected import when explicitly correcting its units. */
  function add(job: Extract<Job, { kind: 'open' } | { kind: 'sample' }>): void {
    jobs.start(job, (reply) => {
      if (reply.kind !== 'opened') return;
      const scene = historyRef.current.present;
      const previous = scene.parts.find(({ id }) => id === reply.replaceId);
      const part = previous ? { ...previous, asset: reply.asset } : newPart(reply.asset);
      const next = previous ? scene.parts.map((item) => item.id === part.id ? part : item) : [...scene.parts, part];
      if (!commit({ ...scene, parts: next, selection: [part.id] })) return;
      setPlane(fitPlane(sceneBounds([part]), plane.axis, plane.region));
      setFrame((value) => value + 1);
    });
  }

  /** Warn at the large-file threshold and reject oversized files before any decoding. */
  function openFile(file: File, replaceId?: string): void {
    if (file.size > MAX_STL_BYTES) {
      jobs.setNotice({ kind: 'error', text: 'This STL exceeds the 150 MB import limit. Choose a smaller binary STL.' });
      return;
    }
    add({ kind: 'open', source: { file, millimetersPerUnit: unitScales[units] }, replaceId });
  }

  /** Accept local file drops onto the viewport. */
  function dropFile(event: DragEvent<HTMLElement>): void {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file && !busy) openFile(file);
  }

  /** Store one rotation action, from either a released gizmo drag or numeric input. */
  function rotate(id: string, values: Vec3): void {
    if (busy || !values.every(Number.isFinite)) return;
    const scene = historyRef.current.present;
    const part = scene.parts.find((item) => item.id === id);
    if (!part) return;
    const rotation = values.map((value) => cleanNumber(value % 360) || 0) as Vec3;
    if (part.rotation.every((value, i) => Math.abs(rotation[i] - value) < 1e-6)) return;
    commit({ ...scene, parts: scene.parts.map((item) => item.id === id ? { ...part, rotation } : item) });
  }

  /** Replace only the selected inputs, keeping unrelated parts and the cut as one revision. */
  function split(): void {
    if (!cutReady) return;
    jobs.start({ kind: 'cut', plane, targets: selected.map(targetOf) }, (reply) => {
      if (reply.kind !== 'cut') return;
      const scene = historyRef.current.present;
      const outputs = new Map(reply.results.map(({ id, pieces }) => [id, [
        newPart(pieces[0], 'positive'), newPart(pieces[1], 'negative'),
      ]]));
      const ids = [...outputs.values()].flat().map(({ id }) => id);
      commit({
        parts: scene.parts.flatMap((part) => outputs.get(part.id) ?? [part]), selection: ids,
        cut: { plane: reply.plane, cutMs: reply.cutMs, exportMs: reply.exportMs, outputs: ids },
      });
    });
  }

  /** Prepare a proposed repair. The source is replaced only after Apply repair. */
  function previewRepair(part: ScenePart): void {
    jobs.start({ kind: 'repair', target: targetOf(part) }, (reply) => {
      if (reply.kind === 'repaired') setRepair(reply);
    });
  }

  /** Commit a validated repair with its own undo step. */
  function applyRepair(proposal: RepairProposal): void {
    if (!proposal.asset.inspection.volume) return;
    const scene = historyRef.current.present;
    commit({ ...scene, parts: scene.parts.map((part) =>
      part.id === proposal.id ? { ...part, asset: proposal.asset } : part) });
  }

  /** Leave a single undo entry for a deletion or scene reset. */
  function remove(reset: boolean): void {
    if (busy) return;
    const scene = historyRef.current.present;
    if (reset) {
      if (scene.parts.length && commit(emptyScene)) {
        setRotating(false);
        setFrame((value) => value + 1);
      }
    } else if (scene.selection.length) {
      commit({ ...scene, parts: scene.parts.filter((part) => !scene.selection.includes(part.id)), selection: [] });
    }
  }

  /** Restore a committed revision without changing display preferences. */
  function step(direction: 'undo' | 'redo'): void {
    if (busy) return;
    const next = restoreScene(historyRef.current, direction);
    if (next === historyRef.current) return;
    publish(next);
    setRepair(null);
    setPlane(fitPlane(sceneBounds(next.present.parts.filter((part) => next.present.selection.includes(part.id))),
      plane.axis, plane.region));
  }

  /** Reuse exact millimeter STLs and use the worker when a pose or unit conversion must be baked. */
  function exportPart(part: ScenePart): void {
    if (busy || part.asset.inspection.volume === null) return;
    if (!part.rotation.some(Boolean) && part.asset.source.millimetersPerUnit === 1) {
      download(part.asset.source.file);
      return;
    }
    jobs.start({ kind: 'export', targets: [targetOf(part)] }, (reply) => {
      if (reply.kind === 'exported') reply.files.forEach(download);
    });
  }

  /** Keep edit shortcuts out of text and numeric fields. */
  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      if (event.repeat || event.target instanceof HTMLElement &&
          (event.target.closest('input, select, textarea, [contenteditable]'))) return;
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && (key === 'z' || key === 'y')) {
        event.preventDefault();
        step(key === 'y' || event.shiftKey ? 'redo' : 'undo');
      } else if (!event.altKey && !event.ctrlKey && !event.metaKey) {
        if (key === 'r' && active && !busy) setRotating((value) => !value);
        if (key === 'f') setFrame((value) => value + 1);
        if (key === 'delete' || key === 'backspace') {
          if (!selection.length) return;
          event.preventDefault();
          remove(false);
        }
        if (key === 'escape') {
          if (busy) jobs.cancel();
          else if (rotating) setRotating(false);
          else select(null);
        }
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const shownParts = activeRepair ? parts.map((part) =>
    part.id === activeRepair.id ? { ...part, asset: activeRepair.asset } : part) : parts;
  const outputs = parts.filter((part) => cut?.outputs.includes(part.id));

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand"><span className="brand-icon"><Icon name="split" size={27} /></span><span>Piece<span className="brand-accent">Out</span></span></div>
        <div className="header-divider" />
        <span className="header-label">Mesh preparation</span>
        <span className="privacy"><Icon name="lock" size={15} /> Local processing</span>
      </header>
      <main className="workspace">
        <div className="workspace-heading">
          <h1>Plane cut</h1>
          <p>Inspect, rotate, and split your STL models.</p>
        </div>
        <div className="workbench">
          <section aria-label="Mesh viewport" className={`viewport ${dragging ? 'is-dragging' : ''}`}
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes('Files')) return;
              event.preventDefault();
              if (!busy) setDragging(true);
            }}
            onDragLeave={(event) => {
              if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false);
            }}
            onDrop={dropFile}>
            <div className="viewport-top">
              <div className="viewport-title"><Icon name="layers" size={17} /> <strong>Viewport</strong></div>
              <div className="view-actions">
                <label className="quality-control">Detail
                  <select aria-label="Viewport detail" value={quality} onChange={(event) => setQuality(event.target.value as Quality)}>
                    <option>Auto</option><option>Full</option><option>Fast</option>
                  </select>
                </label>
                <button type="button" className="icon-button" title="Frame selection (F)" aria-label="Frame selection"
                  onClick={() => setFrame((value) => value + 1)}><Icon name="frame" size={17} /></button>
              </div>
            </div>
            <Viewport parts={shownParts} selection={selection} quality={quality} rotating={rotating} locked={busy}
              plane={showPlane && !rotating && !activeRepair && selected.some(({ asset }) => asset.inspection.volume !== null) ? plane : null}
              frame={frame} onSelect={select} onRotate={rotate}
              onResizeRegion={(region) => setPlane((current) => ({ ...current, region }))} />
            {!parts.length && <div className="empty-stage">
              <div className="empty-content">
                <span className="empty-icon"><Icon name="split" size={34} /></span>
                <h2>Scene is empty</h2>
                <p>Drop a binary STL here to get started.</p>
                <button type="button" className="text-button" onClick={() => add({ kind: 'sample' })}
                  disabled={busy}>Load sample <Icon name="arrow" size={15} /></button>
              </div>
            </div>}
            {(activeRepair || jobs.progress || jobs.notice) && <div className="viewport-feedback">
              {activeRepair && <p className="viewport-notice">Repair preview</p>}
              {jobs.progress && <div className="job-progress"><p role="status">{jobs.progress}</p>
                <button type="button" className="text-button" onClick={jobs.cancel}>Cancel job</button></div>}
              {jobs.notice && <p className={`notice ${jobs.notice.kind}`} role={jobs.notice.kind === 'error' ? 'alert' : 'status'}>{jobs.notice.text}</p>}
            </div>}
            {dragging && <div className="drop-message">Drop binary STL</div>}
            <div className="viewport-bottom">
              <div className="axis-key" aria-label="X red, Y green, Z blue"><span>X</span><span>Y</span><span>Z</span></div>
              <p>Click select · Shift+click toggle · Drag orbit · Scroll zoom · Right drag pan</p>
              <details className="shortcut-menu">
                <summary>Shortcuts</summary>
                <dl>
                  <div><dt>Rotate selected</dt><dd>R</dd></div>
                  <div><dt>Frame selection</dt><dd>F</dd></div>
                  <div><dt>Delete selected</dt><dd>Delete / Backspace</dd></div>
                  <div><dt>Undo / redo</dt><dd>Ctrl or Cmd + Z / Shift+Z</dd></div>
                  <div><dt>Exit tool / cancel job</dt><dd>Esc</dd></div>
                </dl>
              </details>
            </div>
          </section>
          <aside className="sidebar" aria-label="Mesh tools">
            <section className="tool-panel" aria-labelledby="scene-heading">
              <h2 id="scene-heading"><Icon name="file" /> Scene</h2>
              <label className="field">STL units
                <select value={units} disabled={busy} onChange={(event) => setUnits(event.target.value as Unit)}>
                  <option value="millimeters">Millimeters (mm)</option><option value="inches">Inches (in)</option>
                </select>
              </label>
              <input ref={picker} type="file" className="sr-only" tabIndex={-1} accept=".stl"
                aria-label="Binary STL file" disabled={busy} onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) openFile(file);
                  event.target.value = '';
                }} />
              <div className="scene-actions">
                <button type="button" className="button secondary" disabled={busy} onClick={() => picker.current?.click()}>
                  <Icon name="upload" /> Open binary STL
                </button>
                <button type="button" className="button secondary" disabled={busy} onClick={() => add({ kind: 'sample' })}>Add sample</button>
              </div>
              <p className="tool-note import-note">Binary STL up to {countFormat.format(MAX_INPUT_TRIANGLES)} triangles (150 MB). Full geometry kept.</p>
              <div className="scene-actions history-actions" aria-label="Scene history">
                <button type="button" disabled={busy || !history.past.length} onClick={() => step('undo')}>Undo</button>
                <button type="button" disabled={busy || !history.future.length} onClick={() => step('redo')}>Redo</button>
                <button type="button" disabled={busy || !parts.length} onClick={() => remove(true)}>Reset scene</button>
              </div>
              {history.evicted && <p className="tool-note">Older actions were dropped from history.</p>}
              {parts.length > 0 && <ul className="parts-list" aria-label="Scene parts">{parts.map((part) =>
                <li key={part.id}><button type="button" title={part.asset.inspection.name} disabled={busy}
                  aria-pressed={selection.includes(part.id)} onClick={(event) => select(part.id, event.shiftKey)}>
                  <span>{part.asset.inspection.name}</span><small>{countFormat.format(part.asset.inspection.triangles)}</small>
                </button></li>)}</ul>}
              {selected.length > 0 && <button type="button" className="text-button" disabled={busy}
                onClick={() => remove(false)}>Delete selected</button>}

              {active && model && <div className="model-info">
                <dl>
                  <div><dt>Triangles</dt><dd data-testid="source-triangles">{countFormat.format(model.triangles)}</dd></div>
                  <div><dt>Size (X × Y × Z)</dt><dd>{model.bounds.max.map((value, i) =>
                    measureFormat.format(value - model.bounds.min[i])).join(' × ')} mm</dd></div>
                </dl>
                {active.asset.source.file.size >= LARGE_STL_BYTES && <p className="tool-note">
                  Large STL ({measureFormat.format(active.asset.source.file.size / 1e6)} MB). Use Auto or Fast if orbiting feels slow.
                </p>}
                <Health asset={active.asset} />
                {model.readMs > 0 && <small data-testid="import-timing">Read {durationFormat.format(model.readMs / 1_000)} s · Prepare {durationFormat.format(model.prepareMs / 1_000)} s</small>}
                {!active.asset.source.generated && active.asset.source.millimetersPerUnit !== unitScales[units] &&
                  <button type="button" className="text-button" disabled={busy}
                    onClick={() => openFile(active.asset.source.file, active.id)}>Reopen current file with these units</button>}
                {model.problem && !activeRepair && <button type="button" className="button secondary repair-button" disabled={busy}
                  onClick={() => previewRepair(active)}>Repair mesh</button>}
                {activeRepair && <div className="repair-summary" aria-label="Repair preview">
                  <p>Removed {activeRepair.report.removedZeroArea} zero-area faces and {activeRepair.report.removedDuplicates} duplicates.
                    Filled {activeRepair.report.filledHoles} small holes.</p>
                  <Health asset={activeRepair.asset} />
                  <div className="scene-actions history-actions">
                    <button type="button" disabled={busy || !activeRepair.asset.inspection.volume} onClick={() => applyRepair(activeRepair)}>Apply repair</button>
                    <button type="button" disabled={busy} onClick={() => setRepair(null)}>Discard repair</button>
                  </div>
                </div>}
              </div>}
            </section>
            {active && <section className="tool-panel" aria-labelledby="rotate-heading">
              <h2 id="rotate-heading">Rotate part</h2>
              <div className="scene-actions history-actions rotate-actions">
                <button type="button" aria-pressed={rotating} disabled={busy} onClick={() => setRotating(!rotating)}>Gizmo (R)</button>
                <button type="button" disabled={busy || !active.rotation.some(Boolean)}
                  onClick={() => rotate(active.id, [0, 0, 0])}>Reset transform</button>
              </div>
              <RotationFields part={active} disabled={busy} onRotate={rotate} />
            </section>}
            <section className="tool-panel" aria-labelledby="plane-heading">
              <h2 id="plane-heading"><Icon name="cut" /> Cutting plane</h2>
              <label className="plane-visibility"><input type="checkbox" checked={showPlane}
                onChange={(event) => setShowPlane(event.target.checked)} /> Show plane</label>
              <div className="segmented axis-buttons cut-modes" role="group" aria-label="Cut scope">
                <button type="button" disabled={busy} aria-pressed={!plane.region} onClick={() => {
                  setRotating(false);
                  setShowPlane(true);
                  setPlane({ axis: plane.axis, offset: plane.offset });
                }}>Global</button>
                <button type="button" disabled={busy} aria-pressed={Boolean(plane.region)} onClick={() => {
                  setRotating(false);
                  setShowPlane(true);
                  setPlane({ ...plane, region: fitRegion(bounds, plane.axis) });
                }}>Local</button>
              </div>
              <span id="axis-label" className="field-label">Plane normal</span>
              <div className="segmented axis-buttons" role="group" aria-labelledby="axis-label">
                {axes.map((axis) => <button type="button" key={axis} onClick={() => {
                  setRotating(false);
                  setPlane(fitPlane(bounds, axis, plane.region));
                }} disabled={!bounds || busy} aria-pressed={plane.axis === axis}>{axis}</button>)}
              </div>
              <label className="field position">Position (mm)
                <input type="number" step="any" min={low} max={high} disabled={!bounds || busy}
                  value={Number.isFinite(plane.offset) ? plane.offset : ''}
                  onChange={(event) => {
                    setRotating(false);
                    setPlane({ ...plane, offset: event.target.valueAsNumber });
                  }} />
              </label>
              {bounds && high > low && <input className="range" type="range" aria-label="Plane position"
                min={low} max={high} step={(high - low) / 1000}
                value={Number.isFinite(plane.offset) ? plane.offset : (low + high) / 2}
                disabled={busy} onChange={(event) => {
                  setRotating(false);
                  setPlane({ ...plane, offset: cleanNumber(event.target.valueAsNumber) });
                }} />}
              {plane.region && <RegionFields region={plane.region} axis={plane.axis}
                disabled={!bounds || busy} onChange={(region) => {
                  setRotating(false);
                  setPlane({ ...plane, region });
                }}
                onFit={() => setPlane({ ...plane, region: fitRegion(bounds, plane.axis, plane.region?.side) })} />}
              <button type="button" className="button primary" disabled={!cutReady} onClick={split}>
                <Icon name="cut" /> Split model <Icon name="arrow" size={16} />
              </button>
              {plane.region && selected.length !== 1 && <p className="tool-note import-note">Select one part for a local cut.</p>}
            </section>
            <section className="tool-panel" aria-labelledby="export-heading">
              <h2 id="export-heading"><Icon name="download" /> Export parts</h2>
              {cut && outputs.length > 0 && <p className="tool-note" data-testid="cut-timing">
                {cut.plane.axis} = {measureFormat.format(cut.plane.offset)} mm · Cut {durationFormat.format(cut.cutMs / 1_000)} s · Export {durationFormat.format(cut.exportMs / 1_000)} s
              </p>}
              {(canExport ? selected : []).map((part) => <button type="button" key={part.id} className="piece-button"
                disabled={busy} onClick={() => exportPart(part)} data-testid={part.side ? `download-${part.side}` : 'download-source'}>
                <span className={`swatch ${part.side ?? ''}`} />
                <span><strong>{part.asset.inspection.name}</strong>
                  <small>{countFormat.format(part.asset.inspection.triangles)} triangles · {measureFormat.format(part.asset.inspection.volume ?? 0)} mm³</small></span>
                <Icon name="download" size={17} />
              </button>)}
              {!canExport && <p className="tool-note">Select closed parts to download their STLs in millimeters.</p>}
            </section>
          </aside>
        </div>
      </main>
    </div>
  );
}
