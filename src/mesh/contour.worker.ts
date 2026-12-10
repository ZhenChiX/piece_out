import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { trackedSections } from './cutGuide.ts';
import { contourFootprint, contourMask, outlineSegments, seamLoops } from './cutOutline.ts';
import type { ContourMask } from './cutOutline.ts';
import { loadKernel } from './kernel.ts';
import { createSectionIndex } from './sectionIndex.ts';
import { readBinaryStl } from './stl.ts';
import { rotationMatrix, transformPositions } from './transform.ts';
import type { CutOutline, CutRegion, Plane, Target } from './types.ts';

export type OutlineRequest = { plane: Plane & { region: CutRegion }; margin: number; seam?: Float32Array; moving: boolean };
export type CutGuideReply = { kind: 'seam'; seam: Float32Array; mask: ContourMask }
  | { kind: 'done'; footprint?: Omit<CutOutline, 'seam'>; issue?: string };
export type OutlinePreview = { plane: Plane; mask: ContourMask } & Pick<CutOutline, 'seam'> & Partial<Omit<CutOutline, 'seam'>>;
export type CutGuideMessage = { kind: 'prepare'; target: Target } | { kind: 'guide'; request: OutlineRequest };
const worker = self as DedicatedWorkerGlobalScope;
let prepared: ReturnType<typeof prepare> | undefined;
let kernel: ReturnType<typeof loadKernel> | undefined;
const readyKernel = () => kernel ??= loadKernel(wasmUrl);

async function prepare(target: Target) {
  const mesh = readBinaryStl(await target.source.file.arrayBuffer(), target.source.millimetersPerUnit);
  if (target.rotation.some(Boolean) || target.translation.some(Boolean)) {
    transformPositions(mesh.positions, rotationMatrix(mesh.bounds, target.rotation, target.translation));
  }
  const candidates = createSectionIndex(mesh);
  return (plane: OutlineRequest['plane']) => trackedSections(mesh, plane, candidates(plane)).sections.flat();
}

/** Trace the selected material sections on the original geometry while the exact cut settles. */
worker.onmessage = async ({ data }: MessageEvent<CutGuideMessage>) => {
  if (data.kind === 'prepare') {
    prepared = prepare(data.target);
    void prepared.catch(() => {});
    return;
  }
  try {
    const { plane, margin, seam, moving } = data.request;
    const loops = seam ? seamLoops(seam, plane) : (await prepared)?.(plane);
    if (!loops?.length) throw new Error('The cut has no closed outline to expand.');
    const line = outlineSegments(plane, loops);
    const mask = contourMask(loops);
    worker.postMessage({ kind: 'seam', seam: line, mask } satisfies CutGuideReply,
      [line.buffer, mask.pixels.buffer] as Transferable[]);
    if (moving) {
      worker.postMessage({ kind: 'done' } satisfies CutGuideReply);
      return;
    }
    const footprint = contourFootprint(await readyKernel(), plane, loops, margin);
    worker.postMessage({ kind: 'done', footprint } satisfies CutGuideReply, [
      footprint.edge.buffer, footprint.fill.positions.buffer, footprint.fill.indices.buffer,
    ] as Transferable[]);
  } catch (error) {
    const issue = error instanceof Error ? error.message : 'The outline could not be drawn.';
    worker.postMessage({ kind: 'done', issue } satisfies CutGuideReply);
  }
};
