import { Box3, BufferAttribute, BufferGeometry, DoubleSide, Matrix4, Ray, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { readBinaryStl } from './stl.ts';
import { rotatedBounds, rotationMatrix } from './transform.ts';
import type { Bounds, Target, Vec3 } from './types.ts';

export type SurfacePickPart = Target & { bounds: Bounds };
export type SurfacePickInput = { parts: SurfacePickPart[]; selected: string };
export type SurfacePickRay = { origin: Vec3; direction: Vec3; near: number; far: number };
export type SurfacePickResult = { kind: 'surface'; point: Vec3 } | { kind: 'background' | 'occluded' | 'unavailable' };
export type SurfacePickRequest = { kind: 'prepare'; input: SurfacePickInput } | { kind: 'pick'; id: number; rays: SurfacePickRay[] };
export type SurfacePickReply = { kind: 'ready' | 'error' } | { kind: 'picked'; id: number; hits: SurfacePickResult[] };

type Surface = { part: SurfacePickPart; bounds: Box3; pose: Matrix4; inverse: Matrix4 };
const worker = self as DedicatedWorkerGlobalScope;
let selected: Surface | undefined;
let selectedIndex: MeshBVH | undefined;
let blockers: Surface[] = [];
let cachedBlocker: { surface: Surface; index: MeshBVH } | undefined;

/** Decode the editable STL and build the index off the UI thread. Geometry in the
 * worker is owned by the index and can be reordered without touching render buffers. */
async function build({ source }: SurfacePickPart): Promise<MeshBVH> {
  const { positions, indices } = readBinaryStl(await source.file.arrayBuffer(), source.millimetersPerUnit);
  const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(positions, 3))
    .setIndex(new BufferAttribute(indices, 1));
  return new MeshBVH(geometry);
}

function surface(part: SurfacePickPart): Surface {
  const { min, max } = rotatedBounds(part.bounds, part.rotation, part.translation);
  const pose = new Matrix4().fromArray(rotationMatrix(part.bounds, part.rotation, part.translation));
  return { part, bounds: new Box3(new Vector3(...min), new Vector3(...max)), pose, inverse: pose.clone().invert() };
}

/** Confirm the closest real triangle. A nearer visible part blocks the pick.
 * Cache the target and at most one blocker to bound extra mesh memory. */
async function pick({ origin, direction, near, far }: SurfacePickRay): Promise<SurfacePickResult> {
  if (!selected || !selectedIndex) return { kind: 'unavailable' };
  const ray = new Ray(new Vector3(...origin), new Vector3(...direction));
  if (!ray.intersectsBox(selected.bounds)) return { kind: 'background' };
  const front = selectedIndex.raycastFirst(ray.clone().applyMatrix4(selected.inverse), DoubleSide, near, far);
  if (!front) return { kind: 'background' };

  const candidates = blockers.flatMap((item) => {
    const start = ray.intersectBox(item.bounds, new Vector3());
    if (!start) return [];
    const distance = item.bounds.containsPoint(ray.origin) ? 0 : ray.origin.distanceTo(start);
    return distance < front.distance ? [{ item, distance }] : [];
  }).sort((a, b) => a.distance - b.distance);
  for (const { item } of candidates) {
    if (cachedBlocker?.surface !== item) {
      cachedBlocker = undefined;
      cachedBlocker = { surface: item, index: await build(item.part) };
    }
    if (cachedBlocker.index.raycastFirst(ray.clone().applyMatrix4(item.inverse), DoubleSide, near, front.distance - 1e-6)) {
      return { kind: 'occluded' };
    }
  }
  return { kind: 'surface', point: front.point.applyMatrix4(selected.pose).toArray() };
}

// Keep lookup order when a ray causes a blocker to be indexed for the first time.
let queue = Promise.resolve();
worker.onmessage = ({ data }: MessageEvent<SurfacePickRequest>) => {
  queue = queue.then(async () => {
    try {
      if (data.kind === 'prepare') {
        const target = data.input.parts.find(({ id }) => id === data.input.selected);
        if (!target) throw new Error('Select a model surface.');
        selected = surface(target);
        blockers = data.input.parts.filter((part) => part !== target).map(surface);
        selectedIndex = await build(target);
        worker.postMessage({ kind: 'ready' } satisfies SurfacePickReply);
      } else {
        const hits = [];
        for (const ray of data.rays) hits.push(await pick(ray));
        worker.postMessage({ kind: 'picked', id: data.id, hits } satisfies SurfacePickReply);
      }
    } catch {
      worker.postMessage({ kind: 'error' } satisfies SurfacePickReply);
    }
  });
};
