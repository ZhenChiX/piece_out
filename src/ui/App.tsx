import { useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { axisIndex } from '../mesh/types.ts';
import type { Axis, Piece } from '../mesh/types.ts';
import { Icon } from './Icon.tsx';
import { Viewport } from './Viewport.tsx';
import { midpoint, useMeshJobs } from './useMeshJobs.ts';

const axes: Axis[] = ['X', 'Y', 'Z'];
const unitScales = { millimeters: 1, inches: 25.4 } as const;
type Unit = keyof typeof unitScales;

const countFormat = new Intl.NumberFormat('en-US');
const measureFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const durationFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 });

/** Use the browser download path with the worker's original Blob, preserving the model name. */
function downloadPiece(name: string, piece: Piece): void {
  const url = URL.createObjectURL(piece.stl);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name.replace(/\.stl$/i, '')}-${piece.side}.stl`;
  link.click();
  // Give the browser time to acquire the blob before releasing this temporary URL.
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Connect import, plane controls, inspection, and exports to the worker jobs. */
export function App() {
  const jobs = useMeshJobs();
  const { model, cut, plane, progress, notice } = jobs;
  const picker = useRef<HTMLInputElement>(null);
  const [units, setUnits] = useState<Unit>('millimeters');
  const [frame, setFrame] = useState(0);
  const [dragging, setDragging] = useState(false);
  const busy = Boolean(progress);
  const axis = axisIndex[plane.axis];
  const low = model?.bounds.min[axis] ?? 0;
  const high = model?.bounds.max[axis] ?? 0;
  const ready = !busy && model?.volume != null && plane.offset > low && plane.offset < high;
  const showingResult = jobs.view === 'result' && cut !== null;

  /** Capture the selected unit conversion at submission time. */
  function openFile(file: File): void {
    jobs.start({ kind: 'open', source: { file, millimetersPerUnit: unitScales[units] } });
  }

  /** Accept local file drops onto the viewport, including the empty preview area. */
  function dropFile(event: DragEvent<HTMLElement>): void {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file && !busy) openFile(file);
  }

  /** Switch axes and put the plane in the middle of the new axis range. */
  function chooseAxis(next: Axis): void {
    jobs.setView('source');
    jobs.setPlane({ axis: next, offset: model ? midpoint(model, next) : 0 });
  }

  /** Enter the absolute STL axis coordinate in millimeters. */
  function movePlane(offset: number): void {
    jobs.setView('source');
    jobs.setPlane({ ...plane, offset });
  }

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
          <p>Split a 3D model into two printable pieces.</p>
        </div>

        <div className="workbench">
          <section aria-label="Mesh viewport" className={`viewport ${dragging ? 'is-dragging' : ''}`}
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes('Files')) return;
              event.preventDefault();
              if (!busy) setDragging(true);
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
            }}
            onDrop={dropFile}>
            <div className="viewport-top">
              <div className="viewport-title"><Icon name="layers" size={17} /> <strong>Viewport</strong></div>
              <div className="view-actions">
                <div className="segmented viewport-tabs" aria-label="Preview mode">
                  <button type="button" aria-pressed={!showingResult} onClick={() => jobs.setView('source')}>Source</button>
                  <button type="button" aria-pressed={showingResult} onClick={() => jobs.setView('result')} disabled={!cut}>Result</button>
                </div>
                <button type="button" className="icon-button" title="Frame model" aria-label="Frame model"
                  onClick={() => setFrame((value) => value + 1)}><Icon name="frame" size={17} /></button>
              </div>
            </div>

            <Viewport model={model} cut={cut} showResult={showingResult}
              plane={model?.volume != null ? plane : null} frame={frame} />

            {!model && <div className="empty-stage">
              <div className="empty-content">
                <span className="empty-icon"><Icon name="split" size={34} /></span>
                <h2>No model loaded</h2>
                <p>Drop a binary STL here to get started.</p>
                <button type="button" className="text-button" onClick={() => jobs.start({ kind: 'sample' })}
                  disabled={busy}>Load sample <Icon name="arrow" size={15} /></button>
              </div>
            </div>}
            {dragging && <div className="drop-message">Drop binary STL</div>}
            <div className="viewport-bottom">
              <div className="axis-key" aria-label="X red, Y green, Z blue"><span>X</span><span>Y</span><span>Z</span></div>
              <p>Drag to orbit <span>·</span> Scroll to zoom <span>·</span> Right drag to pan</p>
            </div>
          </section>

          <aside className="sidebar" aria-label="Mesh tools">
            <section className="tool-panel" aria-labelledby="source-heading">
              <h2 id="source-heading"><Icon name="file" /> Source model</h2>
              <label className="field">STL units
                <select value={units} disabled={busy} onChange={(event) => setUnits(event.target.value as Unit)}>
                  <option value="millimeters">Millimeters (mm)</option>
                  <option value="inches">Inches (in)</option>
                </select>
              </label>
              <input ref={picker} type="file" className="sr-only" tabIndex={-1} accept=".stl"
                aria-label="Binary STL file" disabled={busy} onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) openFile(file);
                  event.target.value = '';
                }} />
              <button type="button" className="button secondary" disabled={busy} onClick={() => picker.current?.click()}>
                <Icon name="upload" /> Open binary STL
              </button>
              {jobs.source && jobs.source.millimetersPerUnit !== unitScales[units] &&
                <button type="button" className="text-button" disabled={busy} onClick={() => openFile(jobs.source!.file)}>
                  Reopen current file with these units
                </button>}
              {model ? <div className="model-info">
                <div className="model-name" title={model.name}>{model.name}</div>
                <dl>
                  <div><dt>Triangles</dt><dd data-testid="source-triangles">{countFormat.format(model.triangles)}</dd></div>
                  <div><dt>Size (X × Y × Z)</dt><dd data-testid="dimensions">{model.bounds.max.map((value, i) =>
                    measureFormat.format(value - model.bounds.min[i])).join(' × ')} mm</dd></div>
                </dl>
                <p className={model.problem ? 'geometry-warning' : 'geometry-ready'}>
                  {model.problem ?? 'Closed mesh · ready to cut'}
                </p>
                <small data-testid="import-timing">Read {durationFormat.format(model.readMs / 1_000)} s · Prepare {durationFormat.format(model.prepareMs / 1_000)} s</small>
              </div> : <p className="tool-note">Binary STL only. Geometry stays on this device.</p>}
            </section>

            <section className="tool-panel" aria-labelledby="plane-heading">
              <h2 id="plane-heading"><Icon name="cut" /> Cutting plane</h2>
              <span id="axis-label" className="field-label">Plane normal</span>
              <div className="segmented axis-buttons" role="group" aria-labelledby="axis-label">
                {axes.map((name) => <button type="button" key={name} onClick={() => chooseAxis(name)}
                  disabled={!model || busy} aria-pressed={plane.axis === name}>{name}</button>)}
              </div>
              <label className="field position">Position (mm)
                <input type="number" step="any" min={low} max={high} disabled={!model || busy}
                  value={Number.isFinite(plane.offset) ? plane.offset : ''}
                  onChange={(event) => movePlane(event.target.valueAsNumber)} />
              </label>
              {model && high > low && <input className="range" type="range" aria-label="Plane position"
                min={low} max={high} step={(high - low) / 1000}
                value={Number.isFinite(plane.offset) ? plane.offset : midpoint(model, plane.axis)}
                disabled={busy} onChange={(event) => movePlane(event.target.valueAsNumber)} />}
              <button type="button" className="button primary" disabled={!ready} onClick={jobs.split}>
                <Icon name="cut" /> Split model <Icon name="arrow" size={16} />
              </button>
              {progress && <div className="job-progress"><p role="status">{progress}</p>
                <button type="button" className="text-button" onClick={jobs.cancel}>Cancel job</button></div>}
              {notice && <p className={`notice ${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>{notice.text}</p>}
            </section>

            <section className="tool-panel" aria-labelledby="export-heading">
              <h2 id="export-heading"><Icon name="download" /> Export pieces</h2>
              {cut && model ? <>
                <p className="tool-note" data-testid="cut-timing">
                  {cut.plane.axis} = {measureFormat.format(cut.plane.offset)} mm · Cut {durationFormat.format(cut.cutMs / 1_000)} s · Export {durationFormat.format(cut.exportMs / 1_000)} s
                </p>
                {cut.pieces.map((piece) => <button type="button" key={piece.side} className="piece-button"
                  onClick={() => downloadPiece(model.name, piece)} data-testid={`download-${piece.side}`}>
                  <span className={`swatch ${piece.side}`} />
                  <span><strong>{piece.side === 'positive' ? 'Positive side' : 'Negative side'}</strong>
                    <small>{countFormat.format(piece.triangles)} triangles · {measureFormat.format(piece.volume)} mm³</small></span>
                  <Icon name="download" size={17} />
                </button>)}
              </> : <p className="tool-note">Split a model to download both sides as binary STL.</p>}
            </section>
          </aside>
        </div>
      </main>
    </div>
  );
}
