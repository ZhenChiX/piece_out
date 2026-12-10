import { assetBytes, HISTORY_BYTES, HISTORY_STEPS, SCENE_BYTES } from '../mesh/budget.ts';
import { modelStem } from '../mesh/modelFiles.ts';
import { rotatedBounds } from '../mesh/transform.ts';
import { planeFrame, projectedRange } from '../mesh/plane.ts';
import type { Axis, Bounds, ConnectorSettings, CutRegion, CutResult, MeshAsset, Plane, ScenePart, ShapeCut, Target, Vec3 } from '../mesh/types.ts';

export type ViewportPart = Pick<ScenePart, 'id' | 'rotation' | 'translation' | 'side' | 'supportFor' | 'asset'>;

export type CutSummary = { plane: Plane; cutMs: number; exportMs: number; outputs: string[];
  connector?: ConnectorSettings; shape?: ShapeCut; margin?: number };
export type Scene = { parts: ScenePart[]; selection: string[]; action?: string; cut?: CutSummary };
export type History = { past: Scene[]; present: Scene; future: Scene[]; evicted: boolean };

let nextPartId = 0;

export const emptyScene: Scene = { parts: [], selection: [] };
export const initialHistory: History = { past: [], present: emptyScene, future: [], evicted: false };

/** Distinct revisions refer to the same immutable asset when only scene metadata changed. */
function estimatedBytes(scenes: Scene[]): number {
  const assets = new Set<MeshAsset>(scenes.flatMap(({ parts }) => parts.map(({ asset }) => asset)));
  return [...assets].reduce((sum, asset) => sum + assetBytes(asset), 0);
}

/** A verified cut must also fit beside the parts it leaves in the scene. */
export function cutFitsScene(parts: ScenePart[], cut: CutResult): boolean {
  const replaced = new Set(cut.results.map(({ id }) => id));
  const assets = new Set(parts.filter(({ id, supportFor }) => !replaced.has(id) && !replaced.has(supportFor ?? '')).map(({ asset }) => asset));
  for (const { pieces } of cut.results) for (const piece of pieces) assets.add(piece);
  return [...assets].reduce((sum, asset) => sum + assetBytes(asset), 0) <= SCENE_BYTES;
}

/** Commit atomically and evict the oldest history under either retention limit. */
export function commitScene(history: History, proposed: Scene, action = 'edit'): History {
  proposed = withoutStaleSupports(history.present, proposed);
  if (estimatedBytes([proposed]) > SCENE_BYTES) {
    throw new Error('Adding these meshes would exceed the scene memory budget. Remove another large model first.');
  }
  const past = [...history.past, history.present];
  let evicted = history.evicted;
  while (past.length > HISTORY_STEPS || (past.length && estimatedBytes([...past, proposed]) > HISTORY_BYTES)) {
    past.shift();
    evicted = true;
  }
  return { past, present: { ...proposed, action }, future: [], evicted };
}

/** A generated support is valid only for the geometry and pose it was planned against.
 * Remove stale linked parts in the same revision so Undo restores the whole assembly. */
function withoutStaleSupports(previous: Scene, next: Scene): Scene {
  const prior = new Map(previous.parts.map((part) => [part.id, part]));
  const proposed = new Map(next.parts.map((part) => [part.id, part]));
  const parts = next.parts.filter(({ id, supportFor }) => {
    if (!supportFor) return true;
    const target = proposed.get(supportFor);
    if (!target) return false;
    if (!prior.has(id)) return true;
    const before = prior.get(supportFor);
    return before?.asset === target.asset &&
      before.rotation.every((angle, i) => angle === target.rotation[i]) &&
      before.translation.every((offset, i) => offset === target.translation[i]);
  });
  if (parts.length === next.parts.length) return next;
  const ids = new Set(parts.map(({ id }) => id));
  return { ...next, parts, selection: next.selection.filter((id) => ids.has(id)) };
}

/** Move the current revision without copying mesh buffers. */
export function restoreScene(history: History, direction: 'undo' | 'redo'): History {
  const { past, present, future } = history;
  if (direction === 'undo' && past.length) {
    return { ...history, past: past.slice(0, -1), present: past[past.length - 1], future: [present, ...future] };
  }
  if (direction === 'redo' && future.length) {
    return { ...history, past: [...past, present], present: future[0], future: future.slice(1) };
  }
  return history;
}

/** Convert a scene part to the worker's file-and-transform input contract. */
export function targetOf(part: ScenePart): Target {
  return { id: part.id, source: part.asset.source, rotation: part.rotation, translation: part.translation,
    name: part.name, supportFor: part.supportFor };
}

/** Keep per-part filenames distinct even when the same model was imported more
 * than once. The suffix is stable across selection changes in the current scene. */
export function exportableParts(parts: ScenePart[], selection: string[], includeDefects = false): ScenePart[] {
  const names = new Set<string>();
  const chosen = new Set(selection);
  const exported = parts.flatMap((part) => {
    const stem = modelStem(part.name) || 'Part';
    let name = stem + '.stl';
    for (let suffix = 2; names.has(name.toLowerCase()); suffix++) {
      const ending = '-' + suffix;
      name = stem.slice(0, 160 - ending.length) + ending + '.stl';
    }
    names.add(name.toLowerCase());
    const included = chosen.has(part.id) || (part.supportFor && chosen.has(part.supportFor));
    const eligible = includeDefects || part.asset.inspection.volume !== null || part.asset.source.openCut;
    return included && eligible ? [{ ...part, name }] : [];
  });
  const owners = new Set(exported.map(({ id }) => id));
  const linked = new Map<string, ScenePart[]>();
  for (const part of exported) {
    if (!part.supportFor || !owners.has(part.supportFor)) continue;
    const list = linked.get(part.supportFor) ?? [];
    list.push(part);
    linked.set(part.supportFor, list);
  }
  return exported.flatMap((part) => part.supportFor && owners.has(part.supportFor)
    ? []
    : [part, ...(linked.get(part.id) ?? [])]);
}

/** Build a new part in its file coordinates. IDs are stable across scene history. */
export function newPart(asset: MeshAsset, side?: ScenePart['side'], originalName = asset.source.imported?.filename ?? asset.source.file.name): ScenePart {
  return { id: String(++nextPartId), asset, name: asset.inspection.name, originalName, rotation: [0, 0, 0], translation: [0, 0, 0], side };
}

/** Measure selected world bounds for plane defaults and camera framing. */
export function sceneBounds(parts: ViewportPart[]): Bounds | null {
  if (!parts.length) return null;
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const { asset, rotation, translation } of parts) {
    const bounds = rotatedBounds(asset.inspection.bounds, rotation, translation);
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis], bounds.min[axis]);
      max[axis] = Math.max(max[axis], bounds.max[axis]);
    }
  }
  return { min, max };
}

/** Fit a rectangle to the selection, leaving slight slack at an exact seam edge. */
export function fitRegion(bounds: Bounds | null, plane: Plane, side: CutRegion['side'] = 'auto'): CutRegion {
  if (!bounds) return { u: 0, v: 0, width: 20, height: 20, side };
  const { u, v } = planeFrame(plane);
  const [left, right] = projectedRange(bounds, u), [bottom, top] = projectedRange(bounds, v);
  return {
    u: (left + right) / 2, v: (bottom + top) / 2,
    width: cleanNumber(Math.max(0.001, (right - left) * 1.02)),
    height: cleanNumber(Math.max(0.001, (top - bottom) * 1.02)), side,
  };
}

/** Center a new axis preset on the world-space selection. */
export function fitPlane(bounds: Bounds | null, axis: Axis, region?: CutRegion): Plane {
  const plane = { axis, offset: 0 };
  const [low, high] = bounds ? projectedRange(bounds, planeFrame(plane).n) : [0, 0];
  const midpoint = (low + high) / 2;
  const rounded = cleanNumber(midpoint);
  return { axis, offset: rounded > low && rounded < high ? rounded : midpoint,
    region: region && fitRegion(bounds, plane, region.side) };
}

/** Remove float noise from generated control values without rounding input geometry. */
export function cleanNumber(value: number): number {
  return Number(value.toPrecision(7));
}
