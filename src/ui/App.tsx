import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, DragEvent } from 'react';
import { LARGE_STL_BYTES, MAX_COORDINATE_MM, MAX_OUTPUT_TRIANGLES, stlBytes } from '../mesh/stl.ts';
import { MAX_MODEL_FILE_BYTES, MODEL_FILE_LIMIT } from '../mesh/budget.ts';
import { defaultConnector } from '../mesh/connectorSettings.ts';
import { outlineMargin } from '../mesh/cutOutline.ts';
import { placePlane, planeCenter, planeFrame, projectedRange } from '../mesh/plane.ts';
import { outlineProblem, removeShapePoint, shapeProblem } from '../mesh/shapeDraft.ts';
import { organicProfileSettings, supportProfileSettings, validateSupportConfiguration } from '../mesh/supportSettings.ts';
import type { SupportConfiguration, SupportNozzle, SupportProfile, SupportStyle } from '../mesh/supportSettings.ts';
import { centerOf, rotatedBounds, rotationMatrix, transformPoint } from '../mesh/transform.ts';
import { RegionFields, VectorFields } from './InspectorFields.tsx';
import type { CutAction, CutStroke, Pose, Tool } from './viewportTools.ts';
import type { Axis, ConnectorSettings, CutJob, CutRegion, CutResult, ExportFormat, FaceAnchor, Job, MeshAsset, OverhangStats, PartPose, Plane, RepairReport, ScenePart, SeamAnchor, ShapeCut, SupportStats, ThreeMfLayout, Vec2, Vec3 } from '../mesh/types.ts';
import { ControlTooltip, hint } from './ControlTooltip.tsx';
import { ConnectorTools } from './ConnectorTools.tsx';
import { ContourTools, CutMethods, CutReview, ShapeTools } from './CutTools.tsx';
import type { CutMethod } from './CutTools.tsx';
import type { ConnectorMarker } from './cutAids.ts';
import { Icon } from './Icon.tsx';
import { WorkflowGuide } from './WorkflowGuide.tsx';
import { Shortcuts } from './Shortcuts.tsx';
import { supportPrototypeNote, SupportTools } from './SupportTools.tsx';
import { ExportTools } from './ExportTools.tsx';
import type { SupportPlacement } from './SupportTools.tsx';
import { Viewport } from './Viewport.tsx';
import type { Quality } from './Viewport.tsx';
import {
  cleanNumber, commitScene, emptyScene, exportableParts, fitPlane, fitRegion, initialHistory, newPart,
  restoreScene, sceneBounds, targetOf,
} from './scene.ts';
import type { Scene } from './scene.ts';
import { cutDisplay } from './cutDisplay.ts';
import { useCutPreview } from './useCutPreview.ts';
import { useCutOutline } from './useCutOutline.ts';
import { useMeshJobs } from './useMeshJobs.ts';
import { useSurfacePick } from './useSurfacePick.ts';

const axes: Axis[] = ['X', 'Y', 'Z'];
const unitScales = { millimeters: 1, inches: 25.4 } as const;
type Unit = keyof typeof unitScales;
type RepairProposal = { id: string; asset: MeshAsset; report: RepairReport; seal: boolean };
type PreparedSupport = { pose: PartPose; part?: ScenePart; stats: SupportStats; missed: Vec3[]; name: string };
type SupportProposal = { results: PreparedSupport[]; stats: SupportStats; autoPlaced: boolean; hasTrees: boolean };

/** Preview and commit the same whole batch, replacing old support links by model ID. */
function withPreparedSupports(parts: ScenePart[], results: PreparedSupport[]): ScenePart[] {
  const poses = new Map(results.map(({ pose }) => [pose.id, pose]));
  return [
    ...parts.filter(({ supportFor }) => !supportFor || !poses.has(supportFor))
      .map((part) => poses.has(part.id) ? { ...part, ...poses.get(part.id) } : part),
    ...results.flatMap(({ part }) => part ? [part] : []),
  ];
}
type Mode = 'model' | 'cutter' | 'support';
const toolControls = {
  move: { label: 'Move', key: 'G' }, rotate: { label: 'Rotate', key: 'R' },
  size: { label: 'Size', key: 'S' }, draw: { label: 'Draw cut', key: 'K' },
};
const countFormat = new Intl.NumberFormat('en-US');
const measureFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 });
const durationFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const stlMillions = Math.round((MAX_MODEL_FILE_BYTES - stlBytes(0)) / (stlBytes(1) - stlBytes(0)) / 1_000_000);
const AUTOMATIC_CUT_PREVIEW_TRIANGLES = 250_000;

/** Deliver the exact worker output using the browser's native download system. */
function download(file: File): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Keep singular and plural mesh diagnostic counts readable at small widths. */
function quantity(count: number, label: string): string {
  return countFormat.format(count) + ' ' + label + (count === 1 ? '' : 's');
}

/** Show separate topology counts when the closed-solid check fails. */
function Health({ asset }: { asset: MeshAsset }) {
  const { problem, health } = asset.inspection;
  const status = asset.source.openCut ? 'Mesh defects remain · cut face capped' : problem ?? 'Closed mesh · ready to cut';
  return <>
    <p className={problem ? 'geometry-warning' : 'geometry-ready'}>{status}</p>
    {problem && health && <p className="tool-note">
      {quantity(health.zeroArea, 'zero-area face')} · {quantity(health.boundary, 'open edge')} · {quantity(health.nonManifold, 'non-manifold or misoriented edge')}
    </p>}
  </>;
}

/** Open parts stay visible, while solid jobs operate on selected closed parts only. */
function solidParts(parts: ScenePart[]): ScenePart[] {
  return parts.filter(({ asset }) => asset.inspection.volume !== null);
}

/** Fit defaults to the eligible solids whenever the selection includes open parts. */
function cutterBounds(parts: ScenePart[]) {
  const solids = solidParts(parts);
  return sceneBounds(solids.length ? solids : parts);
}

/** Fit the initial visual margin to the new seam. Later edits keep the user's setting. */
function fittedContourMargin({ width, height }: CutRegion): number {
  return Math.max(0.15, Math.min(0.8, Math.round(Math.min(width, height) * 0.8) / 20));
}

/** Allow an open cleanup only when every measured defect count stays or improves. */
function repairImproves(part: ScenePart | null, proposal: RepairProposal | null): boolean {
  if (!part || !proposal) return false;
  if (proposal.asset.inspection.volume !== null) return true;
  const before = part.asset.inspection.health, after = proposal.asset.inspection.health;
  if (!before || !after) return false;
  const counts = ['zeroArea', 'boundary', 'nonManifold'] as const;
  return counts.every((kind) => after[kind] <= before[kind]) && counts.some((kind) => after[kind] < before[kind]);
}

/** Connect scene history, selection and editor controls to worker transactions. */
export function App() {
  const jobs = useMeshJobs();
  const picker = useRef<HTMLInputElement>(null);
  const historyRef = useRef(initialHistory);
  const [history, setHistory] = useState(initialHistory);
  const [units, setUnits] = useState<Unit>('millimeters');
  const [plane, setPlane] = useState<Plane>({ axis: 'Z', offset: 0 });
  const [quality, setQuality] = useState<Quality>('Full');
  const [mode, setMode] = useState<Mode>('model');
  const [tool, setTool] = useState<Tool>('move');
  const [pickingFace, setPickingFace] = useState(false);
  const [exportFormat, setExportFormat] = useState<ExportFormat>('stl');
  const [exportLayout, setExportLayout] = useState<ThreeMfLayout>('pairs');
  const [includeDefects, setIncludeDefects] = useState(false);
  const exportSelect = useRef<HTMLSelectElement>(null);
  const exportPanel = useRef<HTMLDetailsElement>(null);
  const [snap, setSnap] = useState(false);
  const [solo, setSolo] = useState(false);
  const [dockWidth, setDockWidth] = useState<number | undefined>();
  const dock = useRef<HTMLElement>(null);
  const dockContent = useRef<HTMLDivElement>(null);
  const [planeDragging, setPlaneDragging] = useState(false);
  const [precisionOpen, setPrecisionOpen] = useState(false);
  const [contourMargin, setContourMargin] = useState(0.3);
  const [cutPick, setCutPick] = useState<Exclude<CutAction, 'shape'> | null>(null);
  const [cutMethod, setCutMethod] = useState<CutMethod>('plane');
  const shapeMode = cutMethod === 'outline';
  const contourMode = cutMethod === 'contour';
  const [shape, setShape] = useState<ShapeCut | null>(null);
  const [planePlaced, setPlanePlaced] = useState(false);
  const [showPlane, setShowPlane] = useState(true);
  const [frame, setFrame] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [repair, setRepair] = useState<RepairProposal | null>(null);
  const [addConnector, setAddConnector] = useState(false);
  const [connectorSettings, setConnectorSettings] = useState<ConnectorSettings>({ ...defaultConnector, placement: 'auto', nozzle: '0.4' });
  const [separateCut, setSeparateCut] = useState(false);
  const [showOverhangs, setShowOverhangs] = useState(true);
  const [supportPlacement, setSupportPlacement] = useState<SupportPlacement>('automatic');
  const [supportStyle, setSupportStyle] = useState<SupportStyle>('hybrid');
  const [supportNozzle, setSupportNozzle] = useState<SupportNozzle>('0.4');
  const [supportChoices, setSupportChoices] = useState<Partial<Record<`${SupportStyle}-${SupportNozzle}`, { profile: SupportProfile; custom?: SupportConfiguration }>>>({});
  const [overhangStats, setOverhangStats] = useState<OverhangStats | null>(null);
  const [supportProposal, setSupportProposal] = useState<SupportProposal | null>(null);
  const { parts, selection, cut } = history.present;
  const selected = useMemo(() => parts.filter((part) => selection.includes(part.id)), [parts, selection]);
  const active = selected.length === 1 ? selected[0] : null;
  const model = active?.asset.inspection;
  const imported = active?.asset.source.imported;
  const solids = useMemo(() => solidParts(selected), [selected]);
  const exportable = useMemo(() => exportableParts(parts, selection, exportFormat === 'stl' && includeDefects),
    [parts, selection, exportFormat, includeDefects]);
  const openTarget = active && !solids.length ? active : null;
  const canLocal = solids.length === 1 || Boolean(openTarget);
  const invalidCount = selected.length - solids.length;
  const activeRepair = repair && repair.id === active?.id ? repair : null;
  const canApplyRepair = repairImproves(active, activeRepair);
  const support = mode === 'support';
  const supportTargets = support ? selected.filter((part) => !part.supportFor) : [];
  const supportTarget = supportTargets.length === 1 ? supportTargets[0] : null;
  const supportKey = `${supportStyle}-${supportNozzle}` as const;
  const supportChoice = supportChoices[supportKey];
  const supportProfile = supportChoice?.profile ?? 'balanced';
  const supportConfig = useMemo<SupportConfiguration>(() => supportChoice?.custom ??
    (supportStyle === 'organic'
      ? { style: 'organic', settings: organicProfileSettings(supportNozzle, supportProfile) }
      : { style: 'hybrid', settings: supportProfileSettings(supportNozzle, supportProfile) }),
  [supportChoice, supportStyle, supportNozzle, supportProfile]);
  const supportSettings = supportConfig.settings;
  const overhangAngle = supportSettings.overhangAngle;
  const supportReview = support && supportTargets.length ? supportProposal : null;
  const supportSettingsProblem = useMemo(() => {
    try {
      validateSupportConfiguration(supportConfig);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }, [supportConfig]);
  const bounds = useMemo(() => sceneBounds(solids.length ? solids : selected), [selected, solids]);
  const [low, high] = bounds ? projectedRange(bounds, planeFrame(plane).n) : [0, 0];
  const tilted = Boolean(plane.rotation?.some((angle) => Math.abs(angle) > 1e-7));
  const cutter = mode === 'cutter' && selected.length > 0 && !activeRepair;
  const busy = Boolean(jobs.progress);
  const editingLocked = busy || Boolean(supportReview);
  const seamPicking = cutPick === 'seam' || cutPick === 'add-seam';
  const planeReady = cutter && !shapeMode && planePlaced && !editingLocked && tool !== 'draw' &&
    (!contourMode || Boolean(plane.region?.snap)) &&
    (plane.region ? canLocal : solids.length > 0 || Boolean(openTarget)) &&
    plane.offset > low && plane.offset < high &&
    (!plane.region || [plane.region.u, plane.region.v, plane.region.width, plane.region.height].every(Number.isFinite) &&
      plane.region.width > 0 && plane.region.height > 0);
  const connectorAllowed = Boolean(active && active.asset.inspection.volume !== null);
  const shapeReady = cutter && shapeMode && !editingLocked && connectorAllowed && shape && !shapeProblem(shape);
  const requestedConnector = addConnector && connectorAllowed ? connectorSettings : undefined;
  const planeTargets = useMemo(() => openTarget ? [openTarget] : solids, [openTarget, solids]);
  const cutRequest = useMemo<CutJob | null>(() => planeDragging ? null : shapeReady && shape && active ? {
    kind: 'cut', plane: shape.plane, shape, targets: [targetOf(active)], allowOpen: false,
  } : planeReady ? {
    kind: 'cut', plane, targets: planeTargets.map(targetOf), allowOpen: Boolean(openTarget),
    connector: requestedConnector,
  } : null, [planeReady, shapeReady, shape, active, planeDragging, plane, openTarget, planeTargets, requestedConnector]);
  const automaticPreview = shapeMode || planeTargets.reduce((sum, target) => sum + target.asset.inspection.triangles, 0) <=
    AUTOMATIC_CUT_PREVIEW_TRIANGLES;
  const preview = useCutPreview(cutRequest, automaticPreview);
  const visibleParts = useMemo(() => solo && selection.length ? parts.filter(({ id, supportFor }) =>
    selection.includes(id) || Boolean(supportFor && selection.includes(supportFor))) : parts, [solo, selection, parts]);
  const surfacePick = useSurfacePick(cutter && shapeMode ? active : null, visibleParts);
  const cutIssue = preview.error ?? preview.result?.connectorIssue;
  const reviewedCut = seamPicking ? undefined : preview.result;
  const cutReady = Boolean(reviewedCut && !cutIssue);
  const manualPreview = Boolean(!automaticPreview && cutRequest && !seamPicking && !preview.pending &&
    !preview.stopped && !preview.attached && !preview.result && !cutIssue);
  // The guide follows the editable plane and never supplies pieces to Split.
  const livePlane = planeReady && showPlane && !preview.result && !cutIssue && !preview.stopped ? plane : null;
  const cutGuideTargets = useMemo(() => {
    if (!livePlane) return undefined;
    const { n } = planeFrame(livePlane);
    return new Set(planeTargets.filter(({ asset, rotation, translation }) => {
      const [min, max] = projectedRange(rotatedBounds(asset.inspection.bounds, rotation, translation), n);
      return min < livePlane.offset && livePlane.offset < max;
    }).map(({ id }) => id));
  }, [livePlane, planeTargets]);
  const detached = reviewedCut?.results[0]?.detached;
  const cutFace = reviewedCut?.results[0];
  const connectorFit = reviewedCut?.connectorFit;
  const contourPart = cutter && contourMode ? active ?? (canLocal ? solids[0] : null) : null;
  const contourVisible = Boolean(contourPart && planePlaced && showPlane && tool !== 'draw' && plane.region?.snap);
  const contourTarget = useMemo(() => contourPart ? targetOf(contourPart) : null, [contourPart]);
  const contourRequest = useMemo(() => contourVisible && plane.region ? {
    plane: { ...(reviewedCut?.plane ?? plane), region: plane.region }, margin: contourMargin, moving: planeDragging,
    seam: cutFace?.seam,
  } : null, [contourVisible, plane, contourMargin, cutFace?.seam, planeDragging, reviewedCut?.plane]);
  const contour = useCutOutline(contourTarget, contourRequest);
  const checkingContour = contourVisible && !preview.result && !preview.attached && !cutIssue && !preview.stopped;
  const cutGuideLabel = contourMode ? checkingContour
    ? contour?.outline ? 'Tracked seam guide' : 'Updating tracked seam…' : null
    : cutGuideTargets?.size ? plane.region ? 'Live seam guide' : 'Live plane guide' : null;
  const spread = separateCut && bounds ? Math.max(requestedConnector?.depth ?? 0,
    Math.min(20, Math.max(...bounds.max.map((value, i) => value - bounds.min[i])) * 0.07)) + 1 : 0;
  const cutView = useMemo(() => reviewedCut && cutDisplay(parts, reviewedCut, spread), [parts, reviewedCut, spread]);
  const connectorOrigin = cutFace?.connectorOrigin;
  const connectorMarker = useMemo<ConnectorMarker | undefined>(() => {
    if (!requestedConnector || !connectorOrigin || separateCut || shapeMode) return;
    const settings = connectorFit?.settings ?? requestedConnector;
    if (settings.placement === 'auto' && !connectorFit) return;
    return { plane, uv: [connectorOrigin[0] + settings.u, connectorOrigin[1] + settings.v], width: settings.diameter,
      square: settings.shape === 'square', valid: Boolean(connectorFit) };
  }, [requestedConnector, connectorOrigin, separateCut, shapeMode, connectorFit, plane]);
  const canExport = exportable.length > 0;
  const threeMfTooLarge = exportFormat === '3mf' && exportable.reduce((sum, part) =>
    sum + part.asset.inspection.triangles, 0) > MAX_OUTPUT_TRIANGLES;

  /** A change to the draft also clears notices from a previous cut attempt. */
  function editPlane(next: Plane): void {
    setPlane(next);
    jobs.setNotice(null);
  }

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
      setPickingFace(false);
      setOverhangStats(null);
      setSupportProposal(null);
      jobs.setNotice(null);
      return true;
    } catch (error) {
      jobs.setNotice({ kind: 'error', text: error instanceof Error ? error.message : String(error) });
      return false;
    }
  }

  /** Use selection clicks without adding entries to undo history. */
  function select(id: string | null, toggle = false): void {
    if (editingLocked) return;
    if (cutter) setMode('model');
    setCutMethod('plane');
    setShape(null);
    setCutPick(null);
    setPickingFace(false);
    if (tool === 'size' || tool === 'draw') setTool('move');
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
    setOverhangStats(null);
    setSupportProposal(null);
    setPlane(fitPlane(cutterBounds(current.present.parts.filter((part) => next.includes(part.id))), plane.axis, next.length === 1 ? plane.region : undefined));
  }

  /** Add one asset, or replace the selected import when explicitly correcting its units. */
  function add(job: Extract<Job, { kind: 'open' } | { kind: 'sample' }>): void {
    if (editingLocked) return;
    jobs.start(job, (reply) => {
      if (reply.kind !== 'opened') return;
      const scene = historyRef.current.present;
      const previous = scene.parts.find(({ id }) => id === reply.replaceId);
      const added = previous ? [{ ...previous, asset: reply.assets[0] }] : reply.assets.map((asset) => newPart(asset));
      const next = previous ? scene.parts.map((item) => item.id === previous.id ? added[0] : item) : [...scene.parts, ...added];
      const selection = added.map(({ id }) => id);
      const action = previous ? 'change units' : added.length === 1 ? 'add part' : 'import parts';
      if (!commit({ ...scene, parts: next, selection }, action)) return;
      if (reply.notice) jobs.setNotice({ kind: 'info', text: reply.notice });
      if (cutter) setMode('model');
      setSolo(false);
      setTool('move');
      setPlane(fitPlane(cutterBounds(added), plane.axis, added.length === 1 ? plane.region : undefined));
      setFrame((value) => value + 1);
    });
  }

  /** Check the common file ceiling before dispatch. The worker applies format-specific limits. */
  function openFile(file: File, replaceId?: string): void {
    if (file.size > MAX_MODEL_FILE_BYTES) {
      jobs.setNotice({ kind: 'error', text: `This file exceeds the ${MODEL_FILE_LIMIT} import limit.` });
      return;
    }
    add({ kind: 'open', file, millimetersPerUnit: unitScales[units], replaceId });
  }

  /** Accept local file drops onto the viewport. */
  function dropFile(event: DragEvent<HTMLElement>): void {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file && !editingLocked) openFile(file);
  }

  /** Bake a completed gesture into one metadata revision, including all members of a group. */
  function applyPoses(poses: Pose[], action: string): void {
    if (editingLocked || !poses.length || poses.some((pose) => ![...pose.rotation, ...pose.translation].every(Number.isFinite))) return;
    const scene = historyRef.current.present;
    const changes = new Map(poses.map((pose) => [pose.id, pose]));
    let changed = false;
    const parts = scene.parts.map((part) => {
      const pose = changes.get(part.id);
      if (!pose) return part;
      const rotation = pose.rotation.map((value) => value % 360 || 0) as Vec3;
      if (part.rotation.every((v, i) => Math.abs(v - rotation[i]) < 1e-8) &&
          part.translation.every((v, i) => Math.abs(v - pose.translation[i]) < 1e-8)) return part;
      changed = true;
      return { ...part, rotation, translation: pose.translation, supportFor: undefined };
    });
    if (!changed) return;
    const posed = sceneBounds(parts.filter((part) => changes.has(part.id)));
    if (posed && [...posed.min, ...posed.max].some((v) => !Number.isFinite(v) || Math.abs(v) > MAX_COORDINATE_MM)) {
      jobs.setNotice({ kind: 'error', text: 'Move the selection closer to the origin to keep it within the supported coordinate range.' });
      // Reapply the committed poses after a rejected live drag.
      publish({ ...historyRef.current, present: { ...scene, parts: [...scene.parts] } });
      return;
    }
    if (commit({ ...scene, parts }, action)) {
      setPlane(fitPlane(cutterBounds(parts.filter((part) => scene.selection.includes(part.id))), plane.axis, plane.region));
    }
  }

  /** Keep the source identity and use a filesystem-safe display/download name for future operations. */
  function rename(part: ScenePart, requested: string): void {
    const stem = requested.replace(/[\/\\:*?"<>|]/g, '-').trim().replace(/\.(stl|obj|3mf)$/i, '').trim();
    if (!stem || editingLocked) return;
    const name = stem.slice(0, 160) + '.stl';
    if (name === part.name) return;
    const scene = historyRef.current.present;
    commit({ ...scene, parts: scene.parts.map((item) => item.id === part.id ? { ...item, name } : item) }, 'rename part');
  }

  /** Switching tools leaves the current scene and selection in place. */
  function switchMode(next: Mode): void {
    if (editingLocked || next === 'cutter' && !selected.length) return;
    if (next === 'cutter' && plane.region && (!canLocal || plane.region.snap)) {
      setPlane({ ...plane, region: canLocal ? { ...plane.region, snap: undefined } : undefined });
    }
    setRepair(null);
    setSupportProposal(null);
    setPickingFace(false);
    setCutPick(null);
    if (next !== mode) { setCutMethod('plane'); setShape(null); }
    setMode(next);
    if (next === 'cutter' && mode !== 'cutter') {
      jobs.setNotice(null);
      setPlanePlaced(false);
      setShowPlane(true);
      setAddConnector(false);
      setSeparateCut(false);
    }
    setTool('move');
  }
  function toggleCutter(): void { switchMode(cutter ? 'model' : 'cutter'); }

  /** Starting a finite footprint keeps the cutter handle where the user placed it. */
  function localPlane(): Plane {
    const region = fitRegion(bounds, plane);
    if (plane.center) [region.u, region.v] = plane.center;
    return { ...plane, region };
  }

  /** Keep a placed handle when switching between the infinite plane and Local rectangle. */
  function setCutScope(local: boolean): void {
    if (!cutter || shapeMode || busy || local && !canLocal) return;
    setCutMethod('plane');
    setCutPick(null);
    if (!local && tool === 'size') setTool('move');
    if (local && !plane.region) editPlane(localPlane());
    if (local && plane.region?.snap) editPlane({ ...plane, region: { ...plane.region, snap: undefined } });
    if (!local && plane.region) editPlane({ ...plane, center: [plane.region.u, plane.region.v], region: undefined });
  }

  /** Method and scope choices work before the first viewport gesture. */
  function chooseCutMethod(next: CutMethod): void {
    if (!cutter || editingLocked || next === cutMethod || next === 'contour' && !active || next === 'outline' && !connectorAllowed) return;
    setCutMethod(next);
    setCutPick(null);
    setTool('move');
    setSeparateCut(false);
    jobs.setNotice(null);
    if (next === 'contour' && !plane.region) editPlane(localPlane());
    if (next === 'plane' && plane.region?.snap) editPlane({ ...plane, region: { ...plane.region, snap: undefined } });
  }

  /** Retarget the mouse while keeping the current camera and selection in place. */
  function chooseTool(next: Tool): void {
    if (editingLocked || !selected.length || shapeMode && next !== 'draw' ||
        next === 'size' && (!cutter || !canLocal || contourMode && !plane.region?.snap) ||
        next === 'draw' && (!cutter || !active)) return;
    setPickingFace(false);
    setCutPick(null);
    if (shapeMode) setCutMethod(plane.region?.snap ? 'contour' : 'plane');
    if (cutter && next !== 'draw') {
      setPlanePlaced(true);
      setShowPlane(true);
    }
    if (cutter) jobs.setNotice(null);
    if (next === 'size' && !plane.region) setPlane(localPlane());
    setTool(next);
  }

  /** Turn a stroke into an editable proposal using the selected cut scope. */
  function guideCut(stroke: CutStroke | null): void {
    if (!cutter || !active || busy || tool !== 'draw') return;
    if (!stroke) {
      jobs.setNotice({ kind: 'error', text: 'Draw a line across a visible area of the selected part.' });
      return;
    }
    jobs.start({ kind: 'guide', target: targetOf(active), ...stroke,
      localSide: plane.region?.side, surfaceCut: Boolean(openTarget), contour: contourMode ? 'pick' : undefined }, (reply) => {
      if (reply.kind !== 'guided') return;
      const region = reply.plane.region;
      if (region?.snap) setContourMargin(fittedContourMargin(region));
      setPlanePlaced(true);
      setPlane(reply.plane);
      setTool('move');
      setShowPlane(true);
    });
  }

  /** Re-pick a section at the current plane, independent of its visual margin. */
  function pickSeam(hit: Vec3 | null): void {
    if (!active || !plane.region || busy) return;
    if (!hit) { jobs.setNotice({ kind: 'error', text: 'Click the part near the seam you want to detach.' }); return; }
    jobs.start({ kind: 'guide', target: targetOf(active), plane, hits: [hit], localSide: plane.region.side,
      surfaceCut: Boolean(openTarget), contour: cutPick === 'add-seam' ? 'add' : 'pick' }, (reply) => {
      if (reply.kind !== 'guided') return;
      const region = reply.plane.region;
      if (cutPick !== 'add-seam' && region?.snap) setContourMargin(fittedContourMargin(region));
      setPlane(reply.plane);
      setCutPick(null);
      setTool('move');
    });
  }

  function startSeamPick(action: 'seam' | 'add-seam'): void {
    setCutPick(cutPick === action ? null : action);
    setShowPlane(true);
    setSeparateCut(false);
    jobs.setNotice(null);
  }

  /** Confirm new sections on the current plane. Picked anchors travel with the undoable cut draft. */
  function addSeams(picks: SeamAnchor[]): void {
    const region = plane.region;
    if (!region?.snap || !picks.length) return;
    const { snap } = region;
    editPlane({ ...plane, region: { ...region, snap: { ...snap, additional: [...(snap.additional ?? []), ...picks] } } });
    setCutPick(null);
  }

  function removeLastSeam(): void {
    const region = plane.region;
    if (!region?.snap?.additional?.length) return;
    editPlane({ ...plane, region: { ...region, snap: { ...region.snap, additional: region.snap.additional.slice(0, -1) } } });
    setCutPick(null);
  }

  function nudgeContour(): void {
    if (!active || !plane.region?.snap || busy) return;
    jobs.start({ kind: 'nearby', target: targetOf(active), plane: { ...plane, region: plane.region } }, (reply) => {
      if (reply.kind !== 'guided') return;
      setPlane(reply.plane);
      setCutPick(null);
      jobs.setNotice({ kind: 'info', text: 'Plane moved ' + measureFormat.format(Math.abs(reply.plane.offset - plane.offset)) +
        ' mm to a nearby closed contour.' });
    });
  }

  function toggleShape(): void {
    chooseCutMethod(shapeMode ? plane.region?.snap ? 'contour' : 'plane' : 'outline');
  }

  function editShape(draft: ShapeCut | null): void {
    setShape(draft);
    setSeparateCut(false);
    jobs.setNotice(null);
  }

  function closeShape(): void {
    if (!shape || shape.closed) return;
    const issue = outlineProblem(shape.points);
    if (issue) { jobs.setNotice({ kind: 'error', text: issue }); return; }
    setShape({ ...shape, closed: true });
    jobs.setNotice(null);
  }

  function changeConnectorPlacement(placement: NonNullable<ConnectorSettings['placement']>): void {
    if (placement === connectorSettings.placement) return;
    setConnectorSettings({ ...(placement === 'manual' ? connectorFit?.settings ?? connectorSettings : connectorSettings), placement });
    if (placement === 'auto') setCutPick(null);
    else setSeparateCut(false);
  }

  function pickConnector([u, v]: Vec2): void {
    if (!connectorOrigin || !requestedConnector) return;
    setConnectorSettings({ ...requestedConnector, placement: 'manual',
      u: u - connectorOrigin[0], v: v - connectorOrigin[1] });
    setSeparateCut(false);
  }

  /** Dense drafts can go directly from the live guide to a verified split. */
  function split(): void {
    if (cutReady && preview.result) applyCut(preview.result);
    else if (manualPreview) preview.check(requestedConnector ? undefined : applyCut);
  }

  /** Commit only the worker's full-resolution, validated meshes. */
  function applyCut(result: CutResult): boolean {
    const scene = historyRef.current.present;
    const outputs = new Map(result.results.map(({ id, pieces }) => {
      const original = scene.parts.find((part) => part.id === id)!.originalName;
      return [id, [newPart(pieces[0], 'positive', original), newPart(pieces[1], 'negative', original)]];
    }));
    const ids = [...outputs.values()].flat().map(({ id }) => id);
    if (!commit({
      parts: scene.parts.flatMap((part) => outputs.get(part.id) ?? [part]), selection: ids,
      cut: { plane: result.plane, cutMs: result.cutMs, exportMs: result.exportMs, outputs: ids,
        connector: result.shape ? undefined : requestedConnector, shape: result.shape, margin: contourMargin },
    }, result.shape ? 'shape cut' : result.plane.region ? 'local cut' : 'global cut')) return false;
    setMode('model');
    setTool('move');
    setCutPick(null);
    setCutMethod('plane');
    setShape(null);
    if (exportPanel.current) exportPanel.current.open = true;
    const notices: string[] = [];
    const move = Math.abs(result.plane.offset - plane.offset);
    if (move) notices.push(`The cut shifted ${Number(move.toPrecision(2))} mm to resolve an STL precision collision.`);
    if (result.results.some(({ pieces }) => pieces.some(({ source }) => source.openCut))) {
      notices.push('Both cut faces are capped. Some pieces still have mesh defects. Check them in your slicer before printing.');
    }
    if (notices.length) jobs.setNotice({ kind: 'info', text: notices.join(' ') });
    return true;
  }

  /** Prepare a proposed repair. The source is replaced only after Apply repair. */
  function previewRepair(part: ScenePart, seal = false): void {
    if (editingLocked) return;
    setPickingFace(false);
    jobs.start({ kind: 'repair', target: targetOf(part), seal }, (reply) => {
      if (reply.kind === 'repaired') setRepair(reply);
    });
  }

  /** Commit a validated repair or cleanup and keep the original world transform. */
  function applyRepair(proposal: RepairProposal): void {
    if (!active || !repairImproves(active, proposal)) return;
    const center = centerOf(proposal.asset.inspection.bounds);
    const matrix = rotationMatrix(active.asset.inspection.bounds, active.rotation, active.translation);
    const translation = transformPoint(matrix, center).map((value, i) => value - center[i]) as Vec3;
    const scene = historyRef.current.present;
    commit({ ...scene, parts: scene.parts.map((part) =>
      part.id === proposal.id ? { ...part, asset: proposal.asset, translation } : part) },
    proposal.asset.inspection.problem ? 'clean mesh' : 'repair mesh');
  }

  /** Leave a single undo entry for a deletion or scene reset. */
  function remove(reset: boolean): void {
    if (editingLocked) return;
    const scene = historyRef.current.present;
    if (reset) {
      if (scene.parts.length && commit(emptyScene, 'reset scene')) {
        if (cutter) setMode('model');
        setSolo(false);
        setFrame((value) => value + 1);
      }
    } else if (scene.selection.length) {
      commit({ ...scene, parts: scene.parts.filter((part) => !scene.selection.includes(part.id)), selection: [] }, 'delete selected');
      if (cutter) setMode('model');
      setSolo(false);
    }
  }

  /** Restore the scene revision and recover the same cutter draft when undoing a split. */
  function step(direction: 'undo' | 'redo'): void {
    if (editingLocked) return;
    const next = restoreScene(historyRef.current, direction);
    if (next === historyRef.current) return;
    const previous = historyRef.current.present;
    publish(next);
    if (!support) setMode('model');
    setTool('move');
    setSolo(false);
    setRepair(null);
    setPickingFace(false);
    jobs.setNotice(null);
    setOverhangStats(null);
    setSupportProposal(null);
    setCutMethod('plane');
    setShape(null);
    setCutPick(null);
    if (direction === 'undo' && (previous.action === 'global cut' || previous.action === 'local cut' || previous.action === 'shape cut') && previous.cut) {
      setPlane(previous.cut.plane);
      setCutMethod(previous.cut.shape ? 'outline' : previous.cut.plane.region?.snap ? 'contour' : 'plane');
      setShape(previous.cut.shape ?? null);
      setContourMargin(previous.cut.margin ?? 0.3);
      setAddConnector(Boolean(previous.cut.connector));
      if (previous.cut.connector) setConnectorSettings(previous.cut.connector);
      setSeparateCut(Boolean(previous.cut.connector));
      setMode('cutter');
      setPlanePlaced(true);
      setShowPlane(true);
      return;
    }
    setPlane(fitPlane(cutterBounds(next.present.parts.filter((part) => next.present.selection.includes(part.id))),
      plane.axis, plane.region));
  }

  /** Reuse exact millimeter STLs and use the worker when a pose or unit conversion must be baked. */
  function exportPart(part: ScenePart): void {
    if (editingLocked || !exportable.some(({ id }) => id === part.id)) return;
    if (!part.rotation.some(Boolean) && !part.translation.some(Boolean) && part.asset.source.millimetersPerUnit === 1) {
      download(part.name === part.asset.source.file.name ? part.asset.source.file : new File([part.asset.source.file], part.name));
      return;
    }
    jobs.start({ kind: 'export', targets: [targetOf(part)] }, (reply) => {
      if (reply.kind === 'exported') reply.files.forEach(download);
    });
  }

  /** Package the selected formats using the same millimeter coordinates as individual STLs. */
  function exportSelection(): void {
    if (editingLocked || !canExport || threeMfTooLarge) return;
    jobs.start({ kind: 'export', format: exportFormat, targets: exportable.map(targetOf),
      layout: exportLayout, stlZip: exportFormat === 'stl' }, (reply) => {
      if (reply.kind === 'exported') reply.files.forEach(download);
    });
  }

  /** Use the full mesh to measure plate contact and commit one reversible pose change. */
  function placeParts(face?: FaceAnchor): void {
    if (editingLocked || cutter || activeRepair || !selected.length || face && active?.id !== face.id) return;
    setPickingFace(false);
    jobs.start({ kind: 'place', targets: selected.map(targetOf), face }, (reply) => {
      if (reply.kind === 'placed') applyPoses(reply.poses, face ? 'place face on plate' : 'drop to plate');
    });
  }

  function togglePlaceFace(): void {
    if (!editingLocked && !cutter && !activeRepair && active) setPickingFace(!pickingFace);
  }

  /** Measure the current position and angle in the worker, bound to this exact scene pose. */
  function inspectOverhangs(): void {
    if (!supportTarget || editingLocked || activeRepair) return;
    jobs.start({ kind: 'overhang', target: targetOf(supportTarget), angle: overhangAngle }, (reply) => {
      if (reply.kind === 'overhang') setOverhangStats(reply.stats);
    });
  }

  /** Send all selected models as one job. Worker errors and cancellation preserve the scene. */
  function prepareSupports(): void {
    if (!supportTargets.length || editingLocked || activeRepair || supportSettingsProblem) return;
    const autoPlace = supportPlacement === 'automatic';
    setPickingFace(false);
    setOverhangStats(null);
    setSupportProposal(null);
    if (autoPlace) setShowOverhangs(true);
    const ids = new Set(supportTargets.map(({ id }) => id));
    const obstacles = parts.filter(({ id, supportFor }) => !ids.has(id) && !(supportFor && ids.has(supportFor)));
    const input = (part: ScenePart) => ({ ...targetOf(part), closed: part.asset.inspection.volume !== null });
    jobs.start({
      kind: 'support', targets: supportTargets.map(input), obstacles: obstacles.map(input), autoPlace, ...supportConfig,
    }, (reply) => {
      if (reply.kind !== 'supported') return;
      const overhang: OverhangStats = { faces: 0, area: 0, surfaceArea: 0 };
      const stats: SupportStats = { candidates: 0, supported: 0, blocked: 0, roots: 0, spacing: supportSettings.spacing, volume: 0 };
      const results = reply.results.map((result, i) => {
        overhang.faces += result.overhang.faces;
        overhang.area += result.overhang.area;
        overhang.surfaceArea += result.overhang.surfaceArea;
        stats.candidates += result.stats.candidates;
        stats.supported += result.stats.supported;
        stats.blocked += result.stats.blocked;
        stats.roots += result.stats.roots;
        stats.spacing = Math.max(stats.spacing, result.stats.spacing);
        stats.volume += result.stats.volume;
        return {
          name: supportTargets[i].name,
          stats: result.stats,
          missed: result.missed,
          pose: result.pose,
          part: result.asset && { ...newPart(result.asset), supportFor: result.pose.id },
        };
      });
      setOverhangStats(overhang);
      setSupportProposal({ stats, results, autoPlaced: reply.autoPlaced, hasTrees: results.some(({ part }) => Boolean(part)) });
      if (reply.autoPlaced) setFrame((value) => value + 1);
    });
  }

  /** Accept the poses and separate trees as one undo entry. */
  function applySupports(proposal: SupportProposal): void {
    if (busy || (!proposal.hasTrees && !proposal.autoPlaced)) return;
    const scene = historyRef.current.present;
    const updated = withPreparedSupports(scene.parts, proposal.results);
    if (!commit({ ...scene, parts: updated }, proposal.hasTrees ? 'apply ' + supportStyle + ' supports' : 'apply automatic placement')) return;
    setOverhangStats(overhangStats);
    const { supported, blocked } = proposal.stats;
    jobs.setNotice({
      kind: 'info',
      text: proposal.hasTrees ? quantity(supported, 'support contact') + ' applied.' +
        (blocked ? ' Review ' + quantity(blocked, 'unreachable contact') + ' in your slicer.' : '') :
        'Automatic placement applied. ' + (blocked ? 'Review unreachable contacts in your slicer.' : 'No supports were generated.'),
    });
  }

  function discardSupports(): void {
    setSupportProposal(null);
    setOverhangStats(null);
    jobs.setNotice(null);
  }

  function showExportOptions(): void {
    if (editingLocked) return;
    if (exportPanel.current) {
      exportPanel.current.open = true;
      exportPanel.current.scrollIntoView({ block: 'nearest' });
    }
    exportSelect.current?.focus();
  }

  /** Keep edit shortcuts out of text and numeric fields. */
  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      if (document.querySelector('#workflow-guide:popover-open') || event.repeat || event.target instanceof HTMLElement &&
          (event.target.closest('input, select, textarea, [contenteditable]'))) return;
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && (key === 'z' || key === 'y')) {
        event.preventDefault();
        step(key === 'y' || event.shiftKey ? 'redo' : 'undo');
      } else if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
        if (key === 'o' && !editingLocked) { event.preventDefault(); picker.current?.click(); }
        if (key === 'e') { event.preventDefault(); showExportOptions(); }
        if (key === 'enter' && cutter) { event.preventDefault(); split(); }
        if (key === 'enter' && support) {
          event.preventDefault();
          if (supportReview) applySupports(supportReview);
          else prepareSupports();
        }
      } else if (!event.altKey && !event.ctrlKey && !event.metaKey) {
        if (key === 'r') chooseTool('rotate');
        if (key === 'g') chooseTool('move');
        if (key === 's') chooseTool('size');
        if (key === 'k') chooseTool('draw');
        if (key === 'q') toggleShape();
        if (key === 'enter' && cutter && shapeMode && !shape?.closed && !(event.target instanceof HTMLButtonElement)) {
          event.preventDefault();
          closeShape();
        }
        if (key === 'backspace' && cutter && shapeMode && shape && !editingLocked) {
          event.preventDefault();
          editShape(removeShapePoint(shape));
        }
        if (key === 'l') setCutScope(contourMode || !plane.region);
        if (key === 'c') toggleCutter();
        if (key === 'm') switchMode('model');
        if (key === 't') switchMode('support');
        if (key === 'i' && selected.length) setSolo(!solo);
        if (key === 'f') togglePlaceFace();
        if (key === 'home') { event.preventDefault(); setFrame((value) => value + 1); }
        if (key === 'p') placeParts();
        if (key === 'o' && support) setShowOverhangs(!showOverhangs);
        if (key === 'a') inspectOverhangs();
        if (key === 'h' && !busy && !cutter && active?.asset.inspection.problem) previewRepair(active, event.shiftKey);
        if (key === 'delete' || key === 'backspace') {
          if (cutter || !selection.length) return;
          event.preventDefault();
          remove(false);
        }
        if (key === 'escape') {
          if (busy) jobs.cancel();
          else if (cutPick) setCutPick(null);
          else if (preview.pending) preview.cancel();
          else if (supportReview) discardSupports();
          else if (pickingFace) setPickingFace(false);
          else if (cutter && shapeMode) toggleShape();
          else if (cutter && tool === 'draw') setTool('move');
          else if (cutter) switchMode('model');
          else if (activeRepair) setRepair(null);
          else select(null);
        }
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    if (dockContent.current) dockContent.current.scrollTop = 0;
  }, [mode]);

  const shownParts = useMemo(() => {
    let visible = visibleParts;
    if (supportReview) visible = withPreparedSupports(visible, supportReview.results);
    if (cutView) visible = visible.flatMap((part) => part.supportFor && cutView.replacements.has(part.supportFor)
      ? [] : cutView.replacements.get(part.id) ?? [part]);
    return activeRepair ? visible.map((part) => part.id === activeRepair.id ? { ...part, asset: activeRepair.asset } : part) : visible;
  }, [visibleParts, activeRepair, supportReview, cutView]);
  const viewSelection = useMemo(() => cutView ? selection.flatMap((id) =>
    cutView.replacements.get(id)?.map((part) => part.id) ?? [id]) : selection, [cutView, selection]);
  const feedback = cutIssue ? { kind: 'error', text: cutIssue } : jobs.notice;
  const progress = jobs.progress ?? preview.progress;
  const outputs = parts.filter((part) => cut?.outputs.includes(part.id));
  const canEnterCutter = Boolean(selected.length) && !editingLocked;
  const cutScope = contourMode ? 'Contour' : plane.region ? 'Local' : 'Global';
  const cutAction = cutter ? shapeMode ? separateCut ? null : 'shape' : cutPick : null;
  const planeToolDisabled = (item: Tool) => editingLocked || item === 'size' && (!canLocal || contourMode && !plane.region?.snap) ||
    item === 'draw' && !active;
  const activePlaneTool = (item: Tool) => tool === item && !cutPick && (planePlaced || item === 'draw');
  const planeToolHelp = (item: Tool) => ({
    move: 'Drag to move the cutting plane.',
    rotate: 'Drag to rotate the cutting plane.',
    size: contourMode ? 'Drag to change the outline margin.' : 'Drag to resize the Local rectangle.',
    draw: 'Draw across the selected model to place the cut.',
  })[item] + ' Shortcut ' + toolControls[item].key + '.';
  const note = supportReview ? 'Orbit to inspect the support preview' : pickingFace ? 'Hover a plane · Click to place it on the build plate' : !selected.length
    ? 'Drag to orbit · Click a part to select' : !cutter
      ? 'Drag selected parts · Shift+click to toggle' : shapeMode ? separateCut ? 'Orbit to inspect the separated pieces'
        : shape?.closed ? 'Drag surface points or depth handles · Middle drag to orbit'
          : 'Click the model to add points · Enter closes the outline'
      : cutPick === 'add-seam' ? 'Click another branch near the plane to add its seam'
      : cutPick === 'seam' ? 'Click a branch near the cut plane to pick its seam'
      : cutPick === 'connector' ? 'Click or drag the marker on the cut face · Esc finishes positioning' : tool === 'draw'
      ? `Draw a ${cutScope} cut · Esc cancels drawing` : !planePlaced ? 'Draw cut (K) or place a plane manually' : tool === 'size'
        ? plane.region?.snap ? 'Drag to grow the margin around the seam' : 'Drag to scale · Pull a corner to resize' : tool === 'move'
          ? 'Drag to move plane · Shift+drag to rotate' : 'Drag to rotate plane · Use a ring for one axis';
  const cutHint = shapeMode || cutPick || tool === 'draw' || contourMode && !plane.region?.snap ? '' : openTarget
    ? plane.region
      ? 'Choose an intact seam. Existing defects elsewhere may remain.'
      : 'The cutter tries cleanup first. Use Local to enclose an intact seam when the full plane crosses damage.'
    : !solids.length ? 'Select one open part for a surface cut, or repair the selection in Model.'
    : invalidCount
      ? invalidCount + (invalidCount === 1 ? ' selected part needs repair and will be skipped.' : ' selected parts need repair and will be skipped.')
      : planePlaced && !planeReady ? 'Place the plane inside the selection and give the region positive dimensions.' : '';
  const supportAction = supportReview && !supportReview.autoPlaced && !supportReview.hasTrees
    ? <button type="button" className="button secondary" onClick={discardSupports}>Close preview</button>
    : supportReview ? <div className="repair-actions">
    <button type="button" className="button secondary" onClick={discardSupports}>Discard preview</button>
    <button type="button" className="button primary" {...hint('Commit the preview to the scene as one undoable edit.')} onClick={() => applySupports(supportReview)}>
      {supportReview.hasTrees ? 'Apply supports' : 'Apply placement'}
    </button>
  </div> : <button type="button" className="button primary" disabled={busy || !supportTargets.length || Boolean(supportSettingsProblem)}
    {...hint(supportPlacement === 'automatic' ? 'Preview suggested poses and support trees.' : 'Preview support trees at the current poses.')}
    onClick={prepareSupports}><Icon name="support" />
    {supportPlacement === 'automatic' ? 'Auto prepare' : 'Preview supports'}<Icon name="arrow" size={16} />
  </button>;

  /** Keep the dock usable while reserving at least half of the desktop for the canvas. */
  function resizeDock(width: number): void {
    setDockWidth(Math.round(Math.max(285, Math.min(width, Math.min(580, window.innerWidth * 0.46)))));
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <a className="brand" href="../" aria-label="PieceOut home"><span className="brand-icon"><Icon name="split" size={27} /></span><span>Piece<span className="brand-accent">Out</span></span></a>
        <div className="header-divider" />
        <h1>Print prep</h1>
        <div className="app-history" aria-label="Scene history">
          {(['undo', 'redo'] as const).map((direction) => {
            const undo = direction === 'undo';
            const available = undo ? history.past.length : history.future.length;
            const action = undo ? history.present.action : history.future[0]?.action;
            const label = undo ? 'Undo' : 'Redo';
            return <button key={direction} type="button" aria-label={label} title={available ? label + ' ' + action : label}
              disabled={editingLocked || !available} onClick={() => step(direction)}><Icon name={direction} size={16} />
              {label}{available > 0 && <span className="history-name">{action}</span>}</button>;
          })}
        </div>
        <span className="privacy" {...hint('Files and mesh processing stay on this device.')}><Icon name="lock" size={14} /> Local processing</span>
        <WorkflowGuide />
      </header>
      <main className="workspace">
        <div className="workbench" style={{ '--dock-width': dockWidth && dockWidth + 'px' } as CSSProperties}>
          <section aria-label="Mesh viewport" className={`viewport ${dragging ? 'is-dragging' : ''}`}
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes('Files')) return;
              event.preventDefault();
              if (!editingLocked) setDragging(true);
            }}
            onDragLeave={(event) => {
              if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false);
            }}
            onDrop={dropFile}>
            <div className="viewport-top">
              <div className="focus-modes" role="group" aria-label="Editor workspaces">
                <button type="button" data-mode="model" aria-pressed={mode === 'model'} aria-keyshortcuts="M" disabled={editingLocked}
                  {...hint('Select, move, and inspect model parts.')} onClick={() => switchMode('model')}>
                  <Icon name="model" size={16} /><span className="mode-label">Model</span><kbd aria-hidden="true">M</kbd>
                </button>
                <button type="button" data-mode="cutter" aria-pressed={cutter} aria-keyshortcuts="C" disabled={!canEnterCutter}
                  {...hint('Set up a cutting plane for the selected models.')} onClick={toggleCutter}>
                  <Icon name="cut" size={16} /><span className="mode-label">Cutter</span><kbd aria-hidden="true">C</kbd>
                </button>
                <button type="button" data-mode="support" aria-pressed={support} aria-keyshortcuts="T" disabled={editingLocked}
                  {...hint(supportPrototypeNote)} onClick={() => switchMode('support')}>
                  <Icon name="support" size={16} /><span className="mode-label">Support</span>
                  <kbd aria-hidden="true">T</kbd><span className="support-tab-alert"><Icon name="alert" size={15} /></span>
                </button>
              </div>
              <div className="view-actions">
                <button type="button" className="icon-button" aria-label="Show export options" {...hint('Open the download controls for the selected parts.')}
                  disabled={editingLocked} onClick={showExportOptions}><Icon name="download" size={17} /></button>
                <button type="button" className="icon-button" aria-label="Solo selection" {...hint('Hide unselected parts from the viewport. Shortcut I.')}
                  disabled={!selection.length || busy} aria-pressed={solo} onClick={() => setSolo(!solo)}><Icon name="solo" size={17} /></button>
                <button type="button" className="icon-button" aria-label="Frame selection"
                  {...hint('Fit the camera to the selection, or to the scene when nothing is selected. Shortcut Home.')}
                  onClick={() => setFrame((value) => value + 1)}><Icon name="frame" size={17} /></button>
                <label className="quality-control">Detail
                  <select aria-label="Viewport detail" {...hint('Change drawing detail for smoother navigation. Edits and exports use the full mesh.')} value={quality} onChange={(event) => setQuality(event.target.value as Quality)}>
                    <option>Auto</option><option>Full</option><option>Fast</option>
                  </select>
                </label>
              </div>
            </div>
            <Viewport parts={shownParts} selection={viewSelection} cutDisplay={cutView} quality={quality} cutter={cutter} tool={tool} snap={snap}
              cutOutline={contour?.outline} suggestedSeams={showPlane ? preview.attached?.suggestions : undefined}
              cutGuideTargets={cutGuideTargets} liveCutGuide={(planeDragging || preview.pending) && Boolean(cutGuideTargets?.size)}
              cutAction={cutAction} shape={cutter && shapeMode && !separateCut ? shape : null}
              connectorMarker={connectorMarker} pendingContour={contourMode && !plane.region?.snap}
              contourMargin={contourMargin} onMargin={setContourMargin} onConnector={pickConnector} onSeam={pickSeam}
              onShape={editShape} onCloseShape={closeShape} surfaceStatus={surfacePick.status} pickSurface={surfacePick.pick}
              onShapeMiss={(reason) => jobs.setNotice({ kind: 'info',
                text: reason === 'occluded' ? 'Another part covers that point. Orbit the model or use Solo.'
                  : reason === 'background' ? 'Click the selected model’s visible surface.'
                    : 'Surface picking is unavailable. Check the outline panel and try again.' })}
              locked={editingLocked || Boolean(activeRepair)} plane={cutter && !shapeMode && planePlaced && (showPlane || cutPick === 'connector') && tool !== 'draw' ? plane : null}
              overhang={support && showOverhangs && !pickingFace && !activeRepair ? overhangAngle : null}
              supportResults={supportReview?.results}
              frame={frame} cutterBounds={bounds} pickingFace={pickingFace} onFace={placeParts} onSelect={select} onPose={(poses) => applyPoses(poses, tool === 'rotate' ? 'rotate parts' : 'move parts')}
              onPlane={editPlane} onPlaneDrag={setPlaneDragging} onStroke={guideCut} />
            {selected.length > 0 && !activeRepair && !supportReview && <div className="tool-palette" role="group" aria-label="Mouse tool">
              {!cutter || !shapeMode ? (['move', 'rotate', ...(cutter ? ['size', 'draw'] as const : [])] as const).map((item) => {
                const { label, key } = toolControls[item];
                return <button type="button" key={item} aria-label={cutter ? label + ' shortcut' : label} aria-keyshortcuts={key}
                  aria-pressed={cutter ? activePlaneTool(item) : tool === item && !pickingFace}
                  {...hint(cutter ? planeToolHelp(item) : 'Drag to ' + label.toLowerCase() + ' selected parts. Shortcut ' + key + '.')}
                  disabled={cutter ? planeToolDisabled(item) : busy}
                  onClick={() => chooseTool(item)}><Icon name={item} size={16} />{label}<kbd>{key}</kbd></button>;
              }) : null}
              {cutter && <button type="button" aria-label={shapeMode ? 'Return to plane shortcut' : 'Surface outline shortcut'} aria-keyshortcuts="Q"
                disabled={busy || !connectorAllowed} onClick={toggleShape}
                {...hint(connectorAllowed ? shapeMode ? 'Return to the straight cutting plane. Shortcut Q.'
                  : 'Place points on the selected model and set the cutting depth. Shortcut Q.' : 'Select one closed mesh for a surface outline.')}>
                <Icon name={shapeMode ? 'cut' : 'outline'} size={16} />{shapeMode ? 'Return to plane' : 'Surface outline'}<kbd>Q</kbd>
              </button>}
              {!cutter && active && <button type="button" aria-pressed={pickingFace}
                {...hint('Pick a surface to face the build plate. Shortcut F.')} disabled={busy} onClick={togglePlaceFace}>
                <Icon name="plate" size={16} /> Place face <kbd aria-hidden="true">F</kbd>
              </button>}
              {!cutter && <button type="button" disabled={busy} aria-keyshortcuts="P"
                {...hint('Bring the lowest point of the selection to the plate. Shortcut P.')} onClick={() => placeParts()}>
                <Icon name="drop" size={16} /> Drop to plate <kbd aria-hidden="true">P</kbd>
              </button>}
            </div>}
            {!parts.length && <div className="empty-stage">
              <div className="empty-content">
                <span className="empty-icon"><Icon name="split" size={34} /></span>
                <h2>Scene is empty</h2>
                <p>Drop an STL or 3MF model here.</p>
                <button type="button" className="text-button" onClick={() => add({ kind: 'sample' })}
                  disabled={busy}>Load sample <Icon name="arrow" size={15} /></button>
              </div>
            </div>}
            {(activeRepair || supportReview || progress || feedback || cutGuideLabel) && <div className="viewport-feedback">
              {activeRepair && <p className="viewport-notice">Repair preview</p>}
              {supportReview && <p className="viewport-notice">{supportReview.autoPlaced && !supportReview.hasTrees ? 'Placement preview' : 'Support preview'}</p>}
              {cutGuideLabel && <p className="viewport-notice">{cutGuideLabel}</p>}
              {progress && <div className="job-progress"><p role="status">{progress.label}</p>
                <progress aria-label="Mesh job progress" max={1} value={progress.fraction} />
                <button type="button" className="text-button" onClick={jobs.progress ? jobs.cancel : preview.cancel}
                  {...hint('Stop the current job and keep the last applied scene.')}>Cancel job</button></div>}
              {feedback && <p className={`notice ${feedback.kind}`} role={feedback.kind === 'error' ? 'alert' : 'status'}>{feedback.text}</p>}
            </div>}
            {dragging && <div className="drop-message">Drop a model</div>}
            <div className="viewport-bottom">
              <div className="axis-key" aria-label="X red, Y green, Z blue"><span>X</span><span>Y</span><span>Z</span></div>
              {solo && <span className="solo-label">Solo · {selected.length} of {parts.length} parts</span>}
              <p>{note}</p>
              <Shortcuts mode={mode} pickingFace={pickingFace} localAvailable={canLocal} shape={shapeMode} />
            </div>
          </section>
          <div role="separator" tabIndex={0} aria-label="Inspector width" aria-orientation="vertical"
            aria-valuemin={285} aria-valuemax={Math.floor(Math.min(580, window.innerWidth * 0.46))}
            aria-valuenow={dockWidth ?? dock.current?.clientWidth ?? 340} className="dock-grip"
            {...hint('Drag or use the arrow keys to resize the tool panel.')}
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
            <div ref={dockContent} className="inspector-scroll">
            {support && <SupportTools placement={supportPlacement} nozzle={supportNozzle} profile={supportProfile} customized={Boolean(supportChoice?.custom)} config={supportConfig} disabled={editingLocked}
              targetCount={supportTargets.length} hasDefects={supportTargets.some((part) => Boolean(part.asset.inspection.problem))}
              settingsProblem={supportSettingsProblem} showOverhangs={showOverhangs}
              measurement={overhangStats} draft={supportReview?.stats ?? null} results={supportReview?.results ?? []}
              action={activeRepair ? null : supportAction}
              onPlacement={(placement) => {
                if (placement === supportPlacement) return;
                setSupportPlacement(placement);
                discardSupports();
              }}
              onStyle={(style) => {
                if (style === supportStyle) return;
                setSupportStyle(style);
                discardSupports();
              }}
              onNozzle={(nozzle) => {
                if (nozzle === supportNozzle) return;
                setSupportNozzle(nozzle);
                discardSupports();
              }}
              onProfile={(profile) => {
                setSupportChoices((choices) => ({ ...choices, [supportKey]: { profile } }));
                discardSupports();
              }}
              onChange={(config) => {
                setSupportChoices((choices) => ({ ...choices, [supportKey]: { profile: supportProfile, custom: config } }));
                discardSupports();
              }}
              onHighlight={setShowOverhangs} onMeasure={inspectOverhangs} />}
            {cutter && <section className="tool-panel cutter-panel" aria-labelledby="cutter-controls">
              <h2 id="cutter-controls" className="panel-title"><Icon name="cut" /> Cutting tools
                <small>{openTarget ? 'Open mesh' : solids.length + (solids.length === 1 ? ' target' : ' targets')}</small>
              </h2>
              <CutMethods method={cutMethod} canContour={Boolean(active)} canOutline={connectorAllowed}
                disabled={editingLocked} onMethod={chooseCutMethod} />
              {!shapeMode && !contourMode && <div className="panel-choice">
                <span className="field-label">Scope</span>
                <div className="segmented cut-scope" role="group" aria-label="Cut scope">
                  <button type="button" disabled={busy} aria-pressed={!plane.region}
                    {...hint('Extend the plane through every targeted part.')} onClick={() => setCutScope(false)}><Icon name="plane" size={14} /> Global</button>
                  <button type="button" disabled={busy || !canLocal} aria-pressed={Boolean(plane.region)}
                    {...hint('Enclose complete seams with the Local rectangle.')} onClick={() => setCutScope(true)}><Icon name="local" size={14} /> Local</button>
                </div>
              </div>}
              <section className="cut-stage cutter-position" aria-labelledby="cut-position-heading">
                <h3 id="cut-position-heading" className="cut-stage-title"><Icon name={shapeMode ? 'draw' : 'move'} size={15} />
                  {shapeMode ? 'Draw outline' : 'Position cut'}</h3>
                {shapeMode ? <ShapeTools shape={shape} separated={separateCut} disabled={editingLocked} surfaceStatus={surfacePick.status}
                  onChange={editShape} onClose={closeShape} /> : <>
                  {planePlaced || tool === 'draw' ? <div className="segmented cutter-tools" role="group" aria-label="Plane manipulation">
                    {(['move', 'rotate', 'size', 'draw'] as const).map((item) =>
                      <button key={item} type="button" disabled={planeToolDisabled(item)} aria-pressed={activePlaneTool(item)}
                        aria-keyshortcuts={toolControls[item].key} {...hint(planeToolHelp(item))} onClick={() => chooseTool(item)}>
                        <Icon name={item} size={14} />{toolControls[item].label}
                      </button>)}
                  </div> : <div className="cut-start">
                    <button type="button" className="button secondary" disabled={planeToolDisabled('draw')} aria-pressed={activePlaneTool('draw')}
                      aria-keyshortcuts="K" {...hint(planeToolHelp('draw'))} onClick={() => chooseTool('draw')}><Icon name="draw" size={15} /> Draw cut</button>
                    <button type="button" className="button secondary" disabled={busy} aria-label="Place plane manually"
                      {...hint('Start with an axis-aligned plane and adjust it in the viewport.')} onClick={() => chooseTool('move')}>
                      <Icon name="plane" size={15} /> Place plane</button>
                  </div>}
                  {(tool === 'draw' || !contourMode && Boolean(plane.region)) && <p className="tool-note scope-note">{tool === 'draw'
                    ? contourMode ? 'Drag across the branch to pick its contour.' : 'Drag across the model to place the plane.'
                    : 'Enclose every seam of the piece in the rectangle.'}</p>}
                  {planePlaced && tool !== 'draw' && <>
                    <div className="panel-choice">
                      <span id="axis-label" className="field-label">Axis preset</span>
                      <div className="segmented axis-buttons" role="group" aria-labelledby="axis-label">
                        {axes.map((axis) => <button type="button" key={axis} onClick={() => { setCutPick(null); editPlane(fitPlane(bounds, axis, plane.region)); }}
                          disabled={!bounds || busy} aria-pressed={!tilted && plane.axis === axis}
                          {...hint('Align the plane perpendicular to the ' + axis + ' axis.')}>{axis}</button>)}
                      </div>
                    </div>
                    <div className="panel-range">
                      <label htmlFor="cut-position" className="field-label">Position (mm)</label>
                      {bounds && high > low && <input className="range" type="range" aria-label="Plane position"
                        {...hint('Move the plane through the selection along its normal.')} min={low} max={high} step={(high - low) / 1000}
                        value={Number.isFinite(plane.offset) ? plane.offset : (low + high) / 2}
                        onPointerDown={(event) => {
                          if (event.button !== 0) return;
                          event.currentTarget.setPointerCapture(event.pointerId);
                          setPlaneDragging(true);
                        }} onPointerUp={() => setPlaneDragging(false)}
                        onPointerCancel={() => setPlaneDragging(false)} onLostPointerCapture={() => setPlaneDragging(false)}
                        disabled={busy} onChange={(event) => editPlane({ ...plane, offset: event.target.valueAsNumber })} />}
                      <div className="field range-value">
                        <input id="cut-position" type="number" step="any" disabled={!bounds || busy} {...hint('Set the plane offset along its normal.')}
                          value={Number.isFinite(plane.offset) ? cleanNumber(plane.offset) : ''}
                          onChange={(event) => editPlane({ ...plane, offset: event.target.valueAsNumber })} />
                      </div>
                    </div>
                    <div className="part-commands cut-options">
                      <label className="plane-visibility"><input type="checkbox" checked={showPlane}
                        disabled={busy} onChange={(event) => setShowPlane(event.target.checked)} /> {contourMode ? 'Show contour' : 'Show plane'}</label>
                      <label className="plane-visibility"><input type="checkbox" {...hint('Snap viewport moves to 1 mm and rotations to 15 degrees.')} checked={snap} disabled={busy}
                        onChange={(event) => setSnap(event.target.checked)} /> Snap 1 mm / 15°</label>
                    </div>
                  </>}
                </>}
              </section>
              {contourMode && planePlaced && tool !== 'draw' && plane.region &&
                <ContourTools region={plane.region} picking={seamPicking ? cutPick : null} margin={contourMargin} disabled={busy || !active}
                  suggestions={preview.attached?.suggestions} onPick={startSeamPick} onRemove={removeLastSeam}
                  onApprove={() => addSeams(preview.attached?.suggestions.map(({ snap }) => snap) ?? [])}
                  onMargin={(value) => setContourMargin(Math.min(outlineMargin.max, Math.max(outlineMargin.min, value)))} />}
              {contour?.issue && !cutIssue && !preview.result && <p className="tool-note geometry-warning" role="status">{contour.issue}</p>}
              {contourMode && plane.region?.snap && (preview.error || contour?.issue) && <button type="button" className="text-button"
                onClick={nudgeContour} disabled={busy || !active}
                {...hint('Try a small change in depth along the same plane normal.')}><Icon name="frame" size={14} /> Find nearby seam</button>}
              {!shapeMode && planePlaced && tool !== 'draw' && <ConnectorTools enabled={Boolean(requestedConnector)}
                  blocked={!connectorAllowed ? 'Select one closed model to add a connector.'
                    : contourMode && !plane.region?.snap ? 'Pick a contour before adding a connector.' : undefined}
                  disabled={editingLocked} settings={connectorSettings} detached={detached} fit={connectorFit}
                  picking={cutPick === 'connector'} canPick={Boolean(connectorOrigin || cutPick === 'connector')}
                  onToggle={(enabled) => { setAddConnector(enabled); setSeparateCut(enabled && connectorSettings.placement === 'auto'); setCutPick(null); }}
                  onChange={setConnectorSettings} onPlacement={changeConnectorPlacement}
                  onPick={() => { setCutPick(cutPick === 'connector' ? null : 'connector'); setSeparateCut(false); }} />}
              {reviewedCut && <CutReview result={reviewedCut} separate={separateCut}
                onSeparate={(value) => { setSeparateCut(value); if (value && cutPick === 'connector') setCutPick(null); }} />}
              {!shapeMode && planePlaced && tool !== 'draw' &&
                <details className="cut-precision" open={precisionOpen} onToggle={(event) => setPrecisionOpen(event.currentTarget.open)}>
                  <summary className="section-summary"><Icon name="local" size={15} /> {plane.region && !contourMode ? 'Rectangle dimensions and orientation' : 'Plane precision'}</summary>
                  <VectorFields label="Orientation from preset" help="Tilt the cutting plane from the selected axis preset." unit="°" value={plane.rotation ?? [0, 0, 0]}
                    disabled={!bounds || !Number.isFinite(plane.offset) || busy}
                    onChange={(rotation) => bounds && editPlane(placePlane(plane, planeCenter(plane, bounds), rotation))} />
                  {plane.region && !plane.region.snap && <RegionFields region={plane.region} axis={plane.axis} tilted={tilted}
                    disabled={busy} onChange={(region) => editPlane({ ...plane, region })}
                    onFit={() => editPlane({ ...plane, region: fitRegion(bounds, plane, plane.region?.side) })} />}
                  {contourMode && plane.region?.snap && <label className="field panel-choice contour-side">Detach side
                    <select value={plane.region.side} disabled={busy} {...hint('Automatic releases the smaller eligible piece.')}
                      onChange={(event) => editPlane({ ...plane, region: { ...plane.region!, side: event.currentTarget.value as NonNullable<Plane['region']>['side'] } })}>
                      <option value="auto">Automatic</option><option value="positive">Positive</option><option value="negative">Negative</option>
                    </select>
                  </label>}
                </details>}
            </section>}
            <details className="tool-panel collapsible-panel scene-panel" open>
              <summary className="panel-title"><Icon name="layers" /> Scene <small>{parts.length} {parts.length === 1 ? 'part' : 'parts'}</small></summary>
              <input ref={picker} type="file" className="sr-only" tabIndex={-1} accept=".stl,.3mf" aria-label="Model file"
                disabled={editingLocked} onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) openFile(file);
                  event.target.value = '';
                }} />
              <div className="scene-import">
                <div className="scene-actions">
                  <button type="button" className="button secondary" disabled={editingLocked} onClick={() => picker.current?.click()}>
                    <Icon name="upload" /> Open model
                  </button>
                  <button type="button" className="button secondary" disabled={editingLocked}
                    {...hint('Add the example model to the current scene.')} onClick={() => add({ kind: 'sample' })}>Add sample</button>
                </div>
                <details className="import-options">
                  <summary aria-label="Import settings" {...hint('Choose import units and view file limits.')}>Units <small>{units === 'millimeters' ? 'mm' : 'in'}</small></summary>
                  <label className="field panel-choice">Import units
                    <select value={units} {...hint('Choose the scale for STL files. 3MF supplies its own units.')} disabled={editingLocked} onChange={(event) => setUnits(event.target.value as Unit)}>
                      <option value="millimeters">Millimeters (mm)</option><option value="inches">Inches (in)</option>
                    </select>
                  </label>
                  <p className="tool-note import-note">STL and 3MF · {MODEL_FILE_LIMIT} per file. About {stlMillions} million triangles in a binary STL.</p>
                </details>
              </div>
              {history.evicted && <p className="tool-note">Older actions were dropped from history.</p>}
              {parts.length > 0 && <ul className="parts-list" aria-label="Scene parts">{parts.map((part) =>
                <li key={part.id}><button type="button" title={part.name} disabled={editingLocked}
                  aria-pressed={selection.includes(part.id)} onClick={(event) => select(part.id, event.shiftKey)}>
                  <i className="part-mark" aria-hidden="true">{selection.includes(part.id) ? <Icon name="check" size={11} /> : null}</i>
                  {part.supportFor && <i className="linked-support" aria-hidden="true"><Icon name="support" size={13} /></i>}
                  <span>{part.name}</span><small>{countFormat.format(part.asset.inspection.triangles)}</small>
                </button></li>)}</ul>}
              {parts.length > 0 && <div className="part-commands">
                {selection.length > 0 && <button type="button" className="text-button" disabled={editingLocked}
                  onClick={() => select(null)}>Clear selection</button>}
                <button type="button" className="text-button" disabled={editingLocked || !selected.length} onClick={() => remove(false)}>Delete selected</button>
                <button type="button" className="text-button" disabled={editingLocked} {...hint('Clear every part from the scene. Undo restores it.')} onClick={() => remove(true)}>Reset scene</button>
              </div>}
            </details>
            {!cutter && active && <details key={mode} className="tool-panel collapsible-panel" open={!support || Boolean(model?.problem)}>
              <summary className="panel-title"><Icon name="model" /> Part inspector</summary>
              <label className="field panel-choice">Part name
                <input key={active.id + ':' + active.name} defaultValue={active.name} disabled={editingLocked} maxLength={170}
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
                  {imported && <div><dt>Format</dt><dd>{imported.format}</dd></div>}
                  <div><dt>Triangles</dt><dd data-testid="source-triangles">{countFormat.format(model.triangles)}</dd></div>
                  <div><dt>Source size (X × Y × Z)</dt><dd>{model.bounds.max.map((value, i) =>
                    measureFormat.format(value - model.bounds.min[i])).join(' × ')} mm</dd></div>
                </dl>
                {active.asset.source.file.size >= LARGE_STL_BYTES && <p className="tool-note">
                  Large mesh. Use Auto or Fast if orbiting feels slow.
                </p>}
                <Health asset={active.asset} />
                {model.readMs > 0 && <small data-testid="import-timing">Read {durationFormat.format(model.readMs / 1_000)} s · Prepare {durationFormat.format(model.prepareMs / 1_000)} s</small>}
                {imported?.unitsFile && imported.millimetersPerUnit !== unitScales[units] &&
                  <button type="button" className="text-button" disabled={editingLocked}
                    {...hint('Read the original STL again at the selected unit scale.')}
                    onClick={() => openFile(imported.unitsFile!, active.id)}>Reopen current file with these units</button>}
                {model.problem && (!activeRepair || activeRepair.asset.inspection.problem && !activeRepair.seal) &&
                  <div className="repair-actions repair-options">
                    {!activeRepair && <button type="button" className="button secondary" disabled={editingLocked}
                      {...hint('Preview cleanup for damaged faces, winding, or small gaps. Shortcut H.')}
                      onClick={() => previewRepair(active)}>Repair mesh</button>}
                    <button type="button" className="button secondary" disabled={editingLocked}
                      {...hint('Preview patches over larger planar gaps or small folded openings. Shortcut Shift+H.')}
                      onClick={() => previewRepair(active, true)}>Seal openings</button>
                  </div>}
                {activeRepair && <div className="panel-review repair-summary" aria-label="Repair preview">
                  <p>Removed {quantity(activeRepair.report.removedZeroArea, 'zero-area face')} and {quantity(activeRepair.report.removedDuplicates, 'duplicate')}.
                    {' '}Stitched {quantity(activeRepair.report.stitchedSeams, 'seam')} and filled {quantity(activeRepair.report.filledHoles, activeRepair.seal ? 'opening' : 'small hole')}. Reoriented {quantity(activeRepair.report.flippedFaces, 'face')}.</p>
                  <Health asset={activeRepair.asset} />
                  {activeRepair.asset.inspection.problem && <p className="tool-note">
                    {canApplyRepair && 'Apply cleanup to keep the improvements. '}
                    Defects remain. Try a cut with an intact seam.
                  </p>}
                </div>}
                {model.problem && <details className="repair-help">
                  <summary className="section-summary">Repair in a slicer or mesh editor</summary>
                  <p className="tool-note">Run your slicer’s mesh repair, or find non-manifold edges in a mesh editor. Export the repaired STL or 3MF and reopen it here.</p>
                </details>}
              </div>}
            </details>}
            {!cutter && selected.length > 0 && !activeRepair && <details key={'transform-' + mode} className="tool-panel collapsible-panel" open={!support}>
              <summary className="panel-title"><Icon name={tool === 'rotate' ? 'rotate' : 'move'} /> Transform
                <small>{active ? 'World space' : selected.length + ' selected'}</small></summary>
              {active ? <>
                <VectorFields label="Position offset" help="Move from the part’s imported position along the scene axes." unit="mm" value={active.translation} disabled={editingLocked}
                  onChange={(translation) => applyPoses([{ ...active, translation }], 'move part')} />
                <VectorFields label="Rotation" help="Rotate the part about the center of its source bounds." unit="°" value={active.rotation} disabled={editingLocked}
                  onChange={(rotation) => applyPoses([{ ...active, rotation }], 'rotate part')} />
              </> : <VectorFields
                label="Move group by" help="Add the same world-space offset to every selected part." unit="mm" value={[0, 0, 0]} disabled={editingLocked}
                onChange={(delta) => applyPoses(selected.map((part) => ({ ...part,
                  translation: part.translation.map((v, i) => v + delta[i]) as Vec3 })), 'move parts')} />}
              <div className="part-commands">
                <label className="plane-visibility"><input type="checkbox" {...hint('Snap viewport moves to 1 mm and rotations to 15 degrees.')} checked={snap} disabled={editingLocked}
                onChange={(event) => setSnap(event.target.checked)} /> Snap 1 mm / 15°</label>
                <button type="button" className="text-button" disabled={editingLocked || !selected.some((p) => [...p.rotation, ...p.translation].some(Boolean))}
                  {...hint('Restore the selected parts’ original positions and rotations.')}
                  onClick={() => applyPoses(selected.map((p) => ({ id: p.id, translation: [0, 0, 0], rotation: [0, 0, 0] })), 'reset transform')}>Reset transform</button>
              </div>
            </details>}
            <ExportTools panel={exportPanel} formatField={exportSelect}
              open={!cutter && (!support || exportable.some((part) => part.supportFor))}
              format={exportFormat} layout={exportLayout} parts={exportable} selected={selected} sceneParts={parts}
              includeDefects={includeDefects} disabled={editingLocked} tooLarge={threeMfTooLarge}
              timing={cut && outputs.length > 0
                ? `${cut.shape ? 'Shape cut' : (cut.plane.rotation?.some(Boolean) ? 'Offset' : cut.plane.axis) + ' = ' + measureFormat.format(cut.plane.offset) + ' mm'} · Cut ${durationFormat.format(cut.cutMs / 1_000)} s · Export ${durationFormat.format(cut.exportMs / 1_000)} s`
                : null}
              onFormat={setExportFormat} onLayout={setExportLayout} onIncludeDefects={setIncludeDefects}
              onPart={exportPart} onDownload={exportSelection} />
            </div>
            {(!support || activeRepair) && <div className="inspector-action">
              {activeRepair ? <div className="repair-actions">
                <button type="button" className="button secondary" disabled={busy} onClick={() => setRepair(null)}>Discard repair</button>
                <button type="button" className="button primary" disabled={busy || !canApplyRepair}
                  {...hint(activeRepair.asset.inspection.problem ? 'Keep the proposed fixes and retain the remaining defect warnings.'
                    : 'Replace the part with the closed repair preview.')}
                  onClick={() => applyRepair(activeRepair)}>{activeRepair.asset.inspection.problem ? 'Apply cleanup' : 'Apply repair'}</button>
              </div> : <>
                {cutter && !busy && cutHint && <p className="tool-note">{cutHint}</p>}
                {cutter && preview.pending && !preview.progress && <p className="tool-note" role="status">Checking the cut…</p>}
                {cutter && preview.stopped && <button type="button" className="text-button" onClick={preview.retry}><Icon name="redo" size={15} /> Resume cut preview</button>}
                {cutter && openTarget && !busy && cutIssue && <button type="button" className="text-button"
                  onClick={() => switchMode('model')}><Icon name="model" size={15} /> Review mesh repairs</button>}
                {manualPreview && !requestedConnector && <button type="button" className="text-button" onClick={() => preview.check()}
                  {...hint('Check and show both full pieces before committing the cut.')}><Icon name="frame" size={15} /> Preview pieces</button>}
                <button type="button" className="button primary" disabled={cutter ? !cutReady && !manualPreview : !canEnterCutter}
                  onClick={cutter ? split : toggleCutter}
                  {...hint(manualPreview && !requestedConnector ? 'Validate and split the full-resolution mesh.' : undefined)}>
                  <Icon name="cut" /> {cutter ? manualPreview && requestedConnector ? 'Preview pieces' : openTarget ? 'Cut open mesh' : 'Split model'
                    : 'Edit cutting plane'} <Icon name="arrow" size={16} /></button>
              </>}
            </div>}
          </aside>
        </div>
      </main>
      <ControlTooltip />
    </div>
  );
}
