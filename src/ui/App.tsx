import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, DragEvent } from 'react';
import { LARGE_STL_BYTES, MAX_COORDINATE_MM, MAX_INPUT_TRIANGLES, MAX_STL_BYTES } from '../mesh/stl.ts';
import { placePlane, planeCenter, planeFrame, projectedRange } from '../mesh/plane.ts';
import { RegionFields, VectorFields } from './InspectorFields.tsx';
import type { Pose, Tool } from './viewportTools.ts';
import type { Axis, Job, MeshAsset, Plane, RepairReport, ScenePart, Vec3 } from '../mesh/types.ts';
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

/** Connect scene history, selection and editor controls to worker transactions. */
export function App() {
  const jobs = useMeshJobs();
  const picker = useRef<HTMLInputElement>(null);
  const historyRef = useRef(initialHistory);
  const [history, setHistory] = useState(initialHistory);
  const [units, setUnits] = useState<Unit>('millimeters');
  const [plane, setPlane] = useState<Plane>({ axis: 'Z', offset: 0 });
  const [quality, setQuality] = useState<Quality>('Auto');
  const [cutting, setCutting] = useState(false);
  const [tool, setTool] = useState<Tool>('move');
  const [snap, setSnap] = useState(false);
  const [solo, setSolo] = useState(false);
  const [dockWidth, setDockWidth] = useState<number | undefined>();
  const dock = useRef<HTMLElement>(null);
  const [showPlane, setShowPlane] = useState(true);
  const [frame, setFrame] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [repair, setRepair] = useState<RepairProposal | null>(null);
  const { parts, selection, cut } = history.present;
  const selected = useMemo(() => parts.filter((part) => selection.includes(part.id)), [parts, selection]);
  const active = selected.length === 1 ? selected[0] : null;
  const model = active?.asset.inspection;
  const activeRepair = repair && repair.id === active?.id ? repair : null;
  const bounds = useMemo(() => sceneBounds(selected), [selected]);
  const [low, high] = bounds ? projectedRange(bounds, planeFrame(plane).n) : [0, 0];
  const tilted = Boolean(plane.rotation?.some((angle) => Math.abs(angle) > 1e-7));
  const cutter = cutting && selected.length > 0 && !activeRepair;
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
  function commit(next: Scene, action: string): boolean {
    try {
      publish(commitScene(historyRef.current, next, action));
      setRepair(null);
      jobs.setNotice(null);
      return true;
    } catch (error) {
      jobs.setNotice({ kind: 'error', text: error instanceof Error ? error.message : String(error) });
      return false;
    }
  }

  /** Use selection clicks without adding entries to undo history. */
  function select(id: string | null, toggle = false): void {
    if (busy) return;
    setCutting(false);
    if (tool === 'size') setTool('move');
    const current = historyRef.current;
    const previous = current.present.selection;
    const next = id === null ? (toggle ? previous : []) : toggle
      ? (previous.includes(id) ? previous.filter((value) => value !== id) : [...previous, id])
      : [id];
    if (next.length === previous.length && next.every((value, i) => value === previous[i])) return;
    if (!next.length) setSolo(false);
    jobs.setNotice(null);
    publish({ ...current, present: { ...current.present, selection: next } });
    setRepair(null);
    setPlane(fitPlane(sceneBounds(current.present.parts.filter((part) => next.includes(part.id))), plane.axis, next.length === 1 ? plane.region : undefined));
  }

  /** Add one asset, or replace the selected import when explicitly correcting its units. */
  function add(job: Extract<Job, { kind: 'open' } | { kind: 'sample' }>): void {
    jobs.start(job, (reply) => {
      if (reply.kind !== 'opened') return;
      const scene = historyRef.current.present;
      const previous = scene.parts.find(({ id }) => id === reply.replaceId);
      const part = previous ? { ...previous, asset: reply.asset } : newPart(reply.asset);
      const next = previous ? scene.parts.map((item) => item.id === part.id ? part : item) : [...scene.parts, part];
      if (!commit({ ...scene, parts: next, selection: [part.id] }, previous ? 'change units' : 'add part')) return;
      setCutting(false);
      setSolo(false);
      setTool('move');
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

  /** Bake a completed gesture into one metadata revision, including all members of a group. */
  function applyPoses(poses: Pose[], action: string): void {
    if (busy || !poses.length || poses.some((pose) => ![...pose.rotation, ...pose.translation].every(Number.isFinite))) return;
    const scene = historyRef.current.present;
    const changes = new Map(poses.map((pose) => [pose.id, pose]));
    let changed = false;
    const parts = scene.parts.map((part) => {
      const pose = changes.get(part.id);
      if (!pose) return part;
      const rotation = pose.rotation.map((value) => cleanNumber(value % 360) || 0) as Vec3;
      if (part.rotation.every((v, i) => Math.abs(v - rotation[i]) < 1e-8) &&
          part.translation.every((v, i) => Math.abs(v - pose.translation[i]) < 1e-8)) return part;
      changed = true;
      return { ...part, rotation, translation: pose.translation };
    });
    if (!changed) return;
    const posed = sceneBounds(parts.filter((part) => changes.has(part.id)));
    if (posed && [...posed.min, ...posed.max].some((v) => !Number.isFinite(v) || Math.abs(v) > MAX_COORDINATE_MM)) {
      jobs.setNotice({ kind: 'error', text: 'Move the selection closer to the origin to keep it within the STL coordinate limit.' });
      // Reapply the committed poses after a rejected live drag.
      publish({ ...historyRef.current, present: { ...scene, parts: [...scene.parts] } });
      return;
    }
    if (commit({ ...scene, parts }, action)) {
      setPlane(fitPlane(sceneBounds(parts.filter((part) => scene.selection.includes(part.id))), plane.axis, plane.region));
    }
  }

  /** Keep the source identity and use a filesystem-safe display/download name for future operations. */
  function rename(part: ScenePart, requested: string): void {
    const stem = requested.replace(/[\/\\:*?"<>|]/g, '-').trim().replace(/\.stl$/i, '').trim();
    if (!stem || busy) return;
    const name = stem.slice(0, 160) + '.stl';
    if (name === part.name) return;
    const scene = historyRef.current.present;
    commit({ ...scene, parts: scene.parts.map((item) => item.id === part.id ? { ...item, name } : item) }, 'rename part');
  }

  /** Switching focus preserves the selected parts. Sizing has physical meaning in Local scope. */
  function toggleCutter(): void {
    if (busy || !selected.length || activeRepair || !selected.every(({ asset }) => asset.inspection.volume !== null)) return;
    if (!cutter && selected.length > 1 && plane.region) setPlane({ ...plane, region: undefined });
    setCutting(!cutter);
    setShowPlane(true);
    setTool('move');
  }

  /** Starting a finite footprint keeps the cutter handle where the user placed it. */
  function localPlane(): Plane {
    const region = fitRegion(bounds, plane);
    if (plane.center) [region.u, region.v] = plane.center;
    return { ...plane, region };
  }

  /** Retarget the mouse while keeping the current camera and selection in place. */
  function chooseTool(next: Tool): void {
    if (busy || !selected.length || next === 'size' && (!cutter || selected.length !== 1)) return;
    if (cutter) setShowPlane(true);
    if (next === 'size' && !plane.region) setPlane(localPlane());
    setTool(next);
  }

  /** Replace only the selected inputs, keeping unrelated parts and the cut as one revision. */
  function split(): void {
    if (!cutter || !cutReady) return;
    jobs.start({ kind: 'cut', plane, targets: selected.map(targetOf) }, (reply) => {
      if (reply.kind !== 'cut') return;
      const scene = historyRef.current.present;
      const outputs = new Map(reply.results.map(({ id, pieces }) => {
        const original = scene.parts.find((part) => part.id === id)!.originalName;
        return [id, [newPart(pieces[0], 'positive', original), newPart(pieces[1], 'negative', original)]];
      }));
      const ids = [...outputs.values()].flat().map(({ id }) => id);
      if (commit({
        parts: scene.parts.flatMap((part) => outputs.get(part.id) ?? [part]), selection: ids,
        cut: { plane: reply.plane, cutMs: reply.cutMs, exportMs: reply.exportMs, outputs: ids },
      }, reply.plane.region ? 'local cut' : 'global cut')) {
        setCutting(false);
        setTool('move');
      }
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
      part.id === proposal.id ? { ...part, asset: proposal.asset } : part) }, 'repair mesh');
  }

  /** Leave a single undo entry for a deletion or scene reset. */
  function remove(reset: boolean): void {
    if (busy) return;
    const scene = historyRef.current.present;
    if (reset) {
      if (scene.parts.length && commit(emptyScene, 'reset scene')) {
        setCutting(false);
        setSolo(false);
        setFrame((value) => value + 1);
      }
    } else if (scene.selection.length) {
      commit({ ...scene, parts: scene.parts.filter((part) => !scene.selection.includes(part.id)), selection: [] }, 'delete selected');
      setCutting(false);
      setSolo(false);
    }
  }

  /** Restore the scene revision and recover the same cutter draft when undoing a split. */
  function step(direction: 'undo' | 'redo'): void {
    if (busy) return;
    const next = restoreScene(historyRef.current, direction);
    if (next === historyRef.current) return;
    const previous = historyRef.current.present;
    publish(next);
    setCutting(false);
    setTool('move');
    setSolo(false);
    setRepair(null);
    jobs.setNotice(null);
    if (direction === 'undo' && (previous.action === 'global cut' || previous.action === 'local cut') && previous.cut) {
      setPlane(previous.cut.plane);
      setCutting(true);
      setShowPlane(true);
      return;
    }
    setPlane(fitPlane(sceneBounds(next.present.parts.filter((part) => next.present.selection.includes(part.id))),
      plane.axis, plane.region));
  }

  /** Reuse exact millimeter STLs and use the worker when a pose or unit conversion must be baked. */
  function exportPart(part: ScenePart): void {
    if (busy || part.asset.inspection.volume === null) return;
    if (!part.rotation.some(Boolean) && !part.translation.some(Boolean) && part.asset.source.millimetersPerUnit === 1) {
      download(part.name === part.asset.source.file.name ? part.asset.source.file : new File([part.asset.source.file], part.name));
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
        if (key === 'r') chooseTool('rotate');
        if (key === 'g') chooseTool('move');
        if (key === 's') chooseTool('size');
        if (key === 'c') toggleCutter();
        if (key === 'i' && selected.length) setSolo(!solo);
        if (key === 'f') setFrame((value) => value + 1);
        if (key === 'delete' || key === 'backspace') {
          if (cutter || !selection.length) return;
          event.preventDefault();
          remove(false);
        }
        if (key === 'escape') {
          if (busy) jobs.cancel();
          else if (cutter) { setCutting(false); setTool('move'); }
          else select(null);
        }
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const shownParts = useMemo(() => {
    const visible = solo && selection.length ? parts.filter((part) => selection.includes(part.id)) : parts;
    return activeRepair ? visible.map((part) => part.id === activeRepair.id ? { ...part, asset: activeRepair.asset } : part) : visible;
  }, [solo, selection, parts, activeRepair]);
  const outputs = parts.filter((part) => cut?.outputs.includes(part.id));
  const mode = cutter ? 'cutter' : selection.length ? 'model' : 'camera';
  const canCut = canExport && !activeRepair && !busy;
  const note = mode === 'camera' ? 'Drag to orbit · Click a part to select' : mode === 'model'
    ? 'Drag selected parts · Shift+click to toggle' : tool === 'size'
      ? 'Drag to scale · Pull a corner to resize' : tool === 'move' ? 'Drag to move plane · Shift+drag to rotate' : 'Drag to rotate plane · Use a ring for one axis';
  /** Keep the dock usable while reserving at least half of the desktop for the canvas. */
  function resizeDock(width: number): void {
    setDockWidth(Math.round(Math.max(285, Math.min(width, Math.min(580, window.innerWidth * 0.46)))));
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand"><span className="brand-icon"><Icon name="split" size={27} /></span><span>Piece<span className="brand-accent">Out</span></span></div>
        <div className="header-divider" />
        <h1>Plane cut</h1>
        <div className="app-history" aria-label="Scene history">
          {(['undo', 'redo'] as const).map((direction) => {
            const undo = direction === 'undo';
            const available = undo ? history.past.length : history.future.length;
            const action = undo ? history.present.action : history.future[0]?.action;
            const label = undo ? 'Undo' : 'Redo';
            return <button key={direction} type="button" aria-label={label} title={available ? label + ' ' + action : label}
              disabled={busy || !available} onClick={() => step(direction)}><Icon name={direction} size={16} />
              {label}{available > 0 && <span className="history-name">{action}</span>}</button>;
          })}
        </div>
        <span className="privacy"><Icon name="lock" size={14} /> Local processing</span>
      </header>
      <main className="workspace">
        <div className="workbench" style={{ '--dock-width': dockWidth && dockWidth + 'px' } as CSSProperties}>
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
              <div className="focus-modes" role="group" aria-label="Mouse focus">
                <button type="button" aria-pressed={mode === 'camera'} disabled={busy}
                  onClick={() => select(null)}><Icon name="camera" size={16} /> Camera</button>
                <button type="button" aria-pressed={mode === 'model'} disabled={busy || !selected.length}
                  onClick={() => { setCutting(false); setTool('move'); }}><Icon name="model" size={16} /> Model</button>
                <button type="button" aria-pressed={cutter} disabled={!canCut}
                  title="Toggle cutting tool (C)" onClick={toggleCutter}><Icon name="cut" size={16} /> Cutter</button>
              </div>
              <div className="view-actions">
                <button type="button" className="icon-button" aria-label="Solo selection" title="Solo selection (I)"
                  disabled={!selection.length || busy} aria-pressed={solo} onClick={() => setSolo(!solo)}><Icon name="solo" size={17} /></button>
                <button type="button" className="icon-button" title="Frame selection (F)" aria-label="Frame selection"
                  onClick={() => setFrame((value) => value + 1)}><Icon name="frame" size={17} /></button>
                <label className="quality-control" title="Viewport detail only. Edits and exports use the full mesh.">Detail
                  <select aria-label="Viewport detail" value={quality} onChange={(event) => setQuality(event.target.value as Quality)}>
                    <option>Auto</option><option>Full</option><option>Fast</option>
                  </select>
                </label>
              </div>
            </div>
            <Viewport parts={shownParts} selection={selection} quality={quality} cutter={cutter} tool={tool} snap={snap}
              locked={busy || Boolean(activeRepair)} plane={cutter && showPlane ? plane : null}
              frame={frame} onSelect={select} onPose={(poses) => applyPoses(poses, tool === 'rotate' ? 'rotate parts' : 'move parts')}
              onPlane={setPlane} />
            {mode !== 'camera' && !activeRepair && <div className="tool-palette" role="group" aria-label="Mouse tool">
              {(['move', 'rotate', ...(cutter ? ['size' as const] : [])] as const).map((item) => {
                const label = item === 'move' ? 'Move' : item === 'rotate' ? 'Rotate' : 'Size';
                const key = item === 'move' ? 'G' : item === 'rotate' ? 'R' : 'S';
                return <button type="button" key={item} aria-label={label} aria-pressed={tool === item}
                  title={item === 'size' ? 'Size the local cutter (S). Global switches to Local.' : label + ' (' + key + ')'} disabled={busy || item === 'size' && selected.length !== 1}
                  onClick={() => chooseTool(item)}><Icon name={item} size={16} />{label}<kbd>{key}</kbd></button>;
              })}
            </div>}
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
              {solo && <span className="solo-label">Solo · {shownParts.length} of {parts.length} parts</span>}
              <p>{note}</p>
              <details className="shortcut-menu">
                <summary>Shortcuts</summary>
                <dl>
                  <div><dt>Orbit / pan / zoom</dt><dd>Drag background / right drag / wheel</dd></div>
                  <div><dt>Add or remove from selection</dt><dd>Shift + click</dd></div>
                  <div><dt>Move / rotate target</dt><dd>G / R</dd></div>
                  <div><dt>Free rotate cutter</dt><dd>Shift + drag</dd></div>
                  <div><dt>Toggle cutter / size local region</dt><dd>C / S</dd></div>
                  <div><dt>Solo selection</dt><dd>I</dd></div>
                  <div><dt>Frame selection</dt><dd>F</dd></div>
                  <div><dt>Delete selected</dt><dd>Delete / Backspace</dd></div>
                  <div><dt>Undo / redo</dt><dd>Ctrl or Cmd + Z / Shift+Z</dd></div>
                  <div><dt>Exit tool / cancel job</dt><dd>Esc</dd></div>
                </dl>
              </details>
            </div>
          </section>
          <div role="separator" tabIndex={0} aria-label="Inspector width" aria-orientation="vertical"
            aria-valuemin={285} aria-valuemax={Math.floor(Math.min(580, window.innerWidth * 0.46))}
            aria-valuenow={dockWidth ?? dock.current?.clientWidth ?? 340} className="dock-grip"
            onPointerDown={(event) => { if (event.button === 0) event.currentTarget.setPointerCapture(event.pointerId); }}
            onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId) && dock.current)
              resizeDock(dock.current.getBoundingClientRect().right - event.clientX); }}
            onPointerUp={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                event.preventDefault();
                resizeDock((dock.current?.clientWidth ?? 340) + (event.key === 'ArrowLeft' ? 16 : -16));
              }
            }} />
          <aside ref={dock} className="sidebar" aria-label="Mesh tools">
            <div className="inspector-scroll">
            <section className={'tool-panel scene-panel' + (cutter ? ' cut-focus' : '')} aria-labelledby="scene-heading">
              <h2 id="scene-heading"><Icon name="layers" /> Scene <small>{parts.length} {parts.length === 1 ? 'part' : 'parts'}</small></h2>
              <details key={cutter ? 'cut' : 'scene'} className="import-options" open={!cutter}>
              <summary>Import model</summary>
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
              </details>
              {history.evicted && <p className="tool-note">Older actions were dropped from history.</p>}
              {parts.length > 0 && <ul className="parts-list" aria-label="Scene parts">{parts.map((part) =>
                <li key={part.id}><button type="button" title={part.name} disabled={busy}
                  aria-pressed={selection.includes(part.id)} onClick={(event) => select(part.id, event.shiftKey)}>
                  <i className="part-mark" aria-hidden="true">{selection.includes(part.id) ? <Icon name="check" size={11} /> : null}</i>
                  <span>{part.name}</span><small>{countFormat.format(part.asset.inspection.triangles)}</small>
                </button></li>)}</ul>}
              {parts.length > 0 && <div className="part-commands">
                <button type="button" className="text-button" disabled={busy || !selected.length} onClick={() => remove(false)}>Delete selected</button>
                <button type="button" className="text-button" disabled={busy} onClick={() => remove(true)}>Reset scene</button>
              </div>}
            </section>
            {!cutter && active && <section className="tool-panel" aria-labelledby="part-heading">
              <h2 id="part-heading"><Icon name="model" /> Part inspector</h2>
              <label className="field">Part name
                <input key={active.id + ':' + active.name} defaultValue={active.name} disabled={busy} maxLength={170}
                  onBlur={(event) => {
                    const name = event.currentTarget.value;
                    event.currentTarget.value = active.name;
                    rename(active, name);
                  }} onKeyDown={(event) => {
                    if (event.key === 'Escape') event.currentTarget.value = active.name;
                    if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur();
                  }} />
              </label>
              {active.originalName !== active.name && <p className="tool-note source-name">Source file · {active.originalName}</p>}
              {active && model && <div className="model-info">
                <dl>
                  <div><dt>Triangles</dt><dd data-testid="source-triangles">{countFormat.format(model.triangles)}</dd></div>
                  <div><dt>Source size (X × Y × Z)</dt><dd>{model.bounds.max.map((value, i) =>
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
            </section>}
            {!cutter && selected.length > 0 && !activeRepair && <section className="tool-panel" aria-labelledby="pose-heading">
              <h2 id="pose-heading"><Icon name={tool === 'rotate' ? 'rotate' : 'move'} /> Transform
                <small>{active ? 'World space' : selected.length + ' selected'}</small></h2>
              {active ? <>
                <VectorFields label="Position offset" unit="mm" value={active.translation} disabled={busy}
                  onChange={(translation) => applyPoses([{ ...active, translation }], 'move part')} />
                <VectorFields label="Rotation" unit="°" value={active.rotation} disabled={busy}
                  onChange={(rotation) => applyPoses([{ ...active, rotation }], 'rotate part')} />
              </> : <VectorFields
                label="Move group by" unit="mm" value={[0, 0, 0]} disabled={busy}
                onChange={(delta) => applyPoses(selected.map((part) => ({ ...part,
                  translation: part.translation.map((v, i) => v + delta[i]) as Vec3 })), 'move parts')} />}
              <div className="part-commands"><label className="plane-visibility"><input type="checkbox" checked={snap}
                onChange={(event) => setSnap(event.target.checked)} /> Snap 1 mm / 15°</label>
                <button type="button" className="text-button" disabled={busy || !selected.some((p) => [...p.rotation, ...p.translation].some(Boolean))}
                  onClick={() => applyPoses(selected.map((p) => ({ id: p.id, translation: [0, 0, 0], rotation: [0, 0, 0] })), 'reset transform')}>Reset transform</button>
              </div>
            </section>}
            {cutter && <section className="tool-panel" aria-labelledby="plane-heading">
              <h2 id="plane-heading"><Icon name="cut" /> Cutting plane <small>{selected.length} selected</small></h2>
              <div className="segmented axis-buttons cut-modes" role="group" aria-label="Cut scope">
                <button type="button" disabled={busy} aria-pressed={!plane.region} onClick={() => {
                  if (tool === 'size') setTool('move');
                  setPlane({ ...plane, center: plane.region ? [plane.region.u, plane.region.v] : plane.center, region: undefined });
                }}>Global</button>
                <button type="button" disabled={busy || selected.length !== 1} aria-pressed={Boolean(plane.region)} onClick={() => {
                  if (!plane.region) setPlane(localPlane());
                }}>Local</button>
              </div>
              <p className="tool-note scope-note">{plane.region ? 'Enclose a complete seam with the four corner handles.' : 'The plane extends through every targeted part.'}</p>
              <span id="axis-label" className="field-label">Axis preset</span>
              <div className="segmented axis-buttons" role="group" aria-labelledby="axis-label">
                {axes.map((axis) => <button type="button" key={axis} onClick={() => setPlane(fitPlane(bounds, axis, plane.region))}
                  disabled={!bounds || busy} aria-pressed={!tilted && plane.axis === axis}>{axis}</button>)}
              </div>
              <label className="field position">Position (mm)
                <input type="number" step="any" disabled={!bounds || busy}
                  value={Number.isFinite(plane.offset) ? cleanNumber(plane.offset) : ''}
                  onChange={(event) => setPlane({ ...plane, offset: event.target.valueAsNumber })} />
              </label>
              {bounds && high > low && <input className="range" type="range" aria-label="Plane position"
                min={low} max={high} step={(high - low) / 1000}
                value={Number.isFinite(plane.offset) ? plane.offset : (low + high) / 2}
                disabled={busy} onChange={(event) => setPlane({ ...plane, offset: event.target.valueAsNumber })} />}
              <VectorFields label="Orientation from preset" unit="°" value={plane.rotation ?? [0, 0, 0]}
                disabled={!bounds || !Number.isFinite(plane.offset) || busy}
                onChange={(rotation) => bounds && setPlane(placePlane(plane, planeCenter(plane, bounds), rotation))} />
              {plane.region && <RegionFields region={plane.region} axis={plane.axis} tilted={tilted}
                disabled={busy} onChange={(region) => setPlane({ ...plane, region })}
                onFit={() => setPlane({ ...plane, region: fitRegion(bounds, plane, plane.region?.side) })} />}
              <div className="part-commands"><label className="plane-visibility"><input type="checkbox" checked={showPlane}
                disabled={busy} onChange={(event) => setShowPlane(event.target.checked)} /> Show plane</label>
                <label className="plane-visibility"><input type="checkbox" checked={snap} disabled={busy}
                  onChange={(event) => setSnap(event.target.checked)} /> Snap 1 mm / 15°</label></div>
            </section>}
            <section className="tool-panel" aria-labelledby="export-heading">
              <h2 id="export-heading"><Icon name="download" /> Export parts</h2>
              {cut && outputs.length > 0 && <p className="tool-note" data-testid="cut-timing">
                {cut.plane.rotation?.some(Boolean) ? 'Offset' : cut.plane.axis} = {measureFormat.format(cut.plane.offset)} mm · Cut {durationFormat.format(cut.cutMs / 1_000)} s · Export {durationFormat.format(cut.exportMs / 1_000)} s
              </p>}
              {(canExport ? selected : []).map((part) => <button type="button" key={part.id} className="piece-button"
                disabled={busy} onClick={() => exportPart(part)} data-testid={part.side ? `download-${part.side}` : 'download-source'}>
                <span className={`swatch ${part.side ?? ''}`} />
                <span><strong>{part.name}</strong>
                  <small>{countFormat.format(part.asset.inspection.triangles)} triangles · {measureFormat.format(part.asset.inspection.volume ?? 0)} mm³</small></span>
                <Icon name="download" size={17} />
              </button>)}
              {!canExport && <p className="tool-note">Select closed parts to download their STLs in millimeters.</p>}
            </section>
            </div>
            <div className="inspector-action">
              {cutter && !cutReady && !busy && <p className="tool-note">Place the plane inside the selection and give the region positive dimensions.</p>}
              <button type="button" className="button primary" disabled={cutter ? !cutReady : !canCut}
                onClick={cutter ? split : toggleCutter}><Icon name="cut" /> {cutter ? 'Split model' : 'Edit cutting plane'} <Icon name="arrow" size={16} /></button>
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
}
