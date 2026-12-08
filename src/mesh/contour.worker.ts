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
export type OutlineReply = { kind: 'seam'; seam: Float32Array; mask: ContourMask; complete: boolean }
  | { kind: 'footprint'; footprint: Omit<CutOutline, 'seam'> }
  | { kind: 'error'; issue: string };
export type OutlinePreview = { plane: Plane; mask: ContourMask } & Pick<CutOutline, 'seam'> & Partial<Omit<CutOutline, 'seam'>>;
export type OutlineMessage = { kind: 'prepare'; target: Target } | { kind: 'outline'; request: OutlineRequest };
const worker = self as DedicatedWorkerGlobalScope;
let prepared: ReturnType<typeof prepare> | undefined;
let kernel: ReturnType<typeof loadKernel> | undefined;

async function prepare(target: Target) {
  const mesh = readBinaryStl(await target.source.file.arrayBuffer(), target.source.millimetersPerUnit);
  if (target.rotation.some(Boolean) || target.translation.some(Boolean)) {
    transformPositions(mesh.positions, rotationMatrix(mesh.bounds, target.rotation, target.translation));
  }
  const candidates = createSectionIndex(mesh);
  return { mesh, candidates };
}

/** This worker owns one posed input for an active contour tool. Exact split and
 * export jobs use their own worker, so rotating or resizing remains responsive. */
worker.onmessage = async ({ data }: MessageEvent<OutlineMessage>) => {
  if (data.kind === 'prepare') {
    prepared = prepare(data.target);
    // An error is reported when an outline is requested, even if warmup failed earlier.
    void prepared.catch(() => {});
    return;
  }
  try {
    const { plane, margin, seam, moving } = data.request;
    let loops;
    if (seam) loops = seamLoops(seam, plane);
    else {
      if (!prepared) throw new Error('Select a part to find its seam.');
      const { mesh, candidates } = await prepared;
      loops = trackedSections(mesh, plane, candidates(plane)).sections.flat();
    }
    if (!loops.length) throw new Error('The cut has no closed outline to expand.');
    // Draw the traced seam before offsetting and triangulating its padded footprint.
    const line = outlineSegments(plane, loops);
    const mask = contourMask(loops);
    worker.postMessage({ kind: 'seam', seam: line, mask, complete: moving } satisfies OutlineReply,
      [line.buffer, mask.pixels.buffer] as Transferable[]);
    if (moving) return;
    const footprint = contourFootprint(await (kernel ??= loadKernel(wasmUrl)), plane, loops, margin);
    worker.postMessage({ kind: 'footprint', footprint } satisfies OutlineReply, [
      footprint.edge.buffer, footprint.fill.positions.buffer, footprint.fill.indices.buffer,
    ] as Transferable[]);
  } catch (error) {
    worker.postMessage({ kind: 'error', issue: error instanceof Error ? error.message : 'The outline could not be drawn.' } satisfies OutlineReply);
  }
};
