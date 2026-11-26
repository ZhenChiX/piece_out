import { assetBytes, HISTORY_BYTES, HISTORY_STEPS, SCENE_BYTES } from '../mesh/budget.ts';
import { rotatedBounds } from '../mesh/transform.ts';
import { axisIndex, planeAxes } from '../mesh/types.ts';
import type { Axis, Bounds, CutRegion, MeshAsset, Plane, ScenePart, Target, Vec3 } from '../mesh/types.ts';

export type CutSummary = { plane: Plane; cutMs: number; exportMs: number; outputs: string[] };
export type Scene = { parts: ScenePart[]; selection: string[]; cut?: CutSummary };
export type History = { past: Scene[]; present: Scene; future: Scene[]; evicted: boolean };

let nextPartId = 0;

export const emptyScene: Scene = { parts: [], selection: [] };
export const initialHistory: History = { past: [], present: emptyScene, future: [], evicted: false };

/** Distinct revisions refer to the same immutable asset when only scene metadata changed. */
function estimatedBytes(scenes: Scene[]): number {
  const assets = new Set<MeshAsset>(scenes.flatMap(({ parts }) => parts.map(({ asset }) => asset)));
  return [...assets].reduce((sum, asset) => sum + assetBytes(asset), 0);
}

/** Commit atomically and evict the oldest history under either retention limit. */
export function commitScene(history: History, proposed: Scene): History {
  if (estimatedBytes([proposed]) > SCENE_BYTES) {
    throw new Error('Adding these meshes would exceed the scene memory budget. Remove another large model first.');
  }
  const past = [...history.past, history.present];
  let evicted = history.evicted;
  while (past.length > HISTORY_STEPS || (past.length && estimatedBytes([...past, proposed]) > HISTORY_BYTES)) {
    past.shift();
    evicted = true;
  }
  return { past, present: proposed, future: [], evicted };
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
  return { id: part.id, source: part.asset.source, rotation: part.rotation };
}

/** Build a new part in its file coordinates. IDs are stable across scene history. */
export function newPart(asset: MeshAsset, side?: ScenePart['side']): ScenePart {
  return { id: String(++nextPartId), asset, rotation: [0, 0, 0], side };
}

/** Measure selected world bounds for plane defaults and camera framing. */
export function sceneBounds(parts: ScenePart[]): Bounds | null {
  if (!parts.length) return null;
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const { asset, rotation } of parts) {
    const bounds = rotatedBounds(asset.inspection.bounds, rotation);
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis], bounds.min[axis]);
      max[axis] = Math.max(max[axis], bounds.max[axis]);
    }
  }
  return { min, max };
}

/** Fit a rectangle to the selection, leaving slight slack at an exact seam edge. */
export function fitRegion(bounds: Bounds | null, axis: Axis, side: CutRegion['side'] = 'positive'): CutRegion {
  if (!bounds) return { u: 0, v: 0, width: 20, height: 20, side };
  const [u, v] = planeAxes[axis];
  const { min, max } = bounds;
  return {
    u: cleanNumber((min[u] + max[u]) / 2),
    v: cleanNumber((min[v] + max[v]) / 2),
    width: cleanNumber(Math.max(0.001, (max[u] - min[u]) * 1.02)),
    height: cleanNumber(Math.max(0.001, (max[v] - min[v]) * 1.02)),
    side,
  };
}

/** Choose the new normal's midpoint while keeping the local/global mode. */
export function fitPlane(bounds: Bounds | null, axis: Axis, region?: CutRegion): Plane {
  const i = axisIndex[axis];
  const offset = bounds ? (bounds.min[i] + bounds.max[i]) / 2 : 0;
  const rounded = cleanNumber(offset);
  return {
    axis,
    offset: bounds && rounded > bounds.min[i] && rounded < bounds.max[i] ? rounded : offset,
    region: region && fitRegion(bounds, axis, region.side),
  };
}

/** Remove float noise from generated control values without rounding input geometry. */
export function cleanNumber(value: number): number {
  return Number(value.toPrecision(7));
}
