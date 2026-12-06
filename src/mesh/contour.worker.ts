import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { trackedSection } from './cutGuide.ts';
import { cutOutline, seamLoops } from './cutOutline.ts';
import { loadKernel } from './kernel.ts';
import { readBinaryStl } from './stl.ts';
import { rotationMatrix, transformPositions } from './transform.ts';
import type { CutOutline, CutRegion, Plane, Target } from './types.ts';

export type OutlineRequest = { plane: Plane & { region: CutRegion }; margin: number; seam?: Float32Array };
export type OutlineReply = { outline?: CutOutline; issue?: string };
const worker = self as DedicatedWorkerGlobalScope;
let target: Target | undefined;
let mesh: ReturnType<typeof readBinaryStl> | undefined;
let kernel: ReturnType<typeof loadKernel> | undefined;

/** This worker owns one posed input for an active contour tool. Exact split and
 * export jobs use their own worker, so rotating or resizing remains responsive. */
worker.onmessage = async ({ data }: MessageEvent<{ target?: Target; request: OutlineRequest }>) => {
  try {
    if (data.target) target = data.target;
    const { plane, margin, seam } = data.request;
    let loops;
    if (seam) loops = seamLoops(seam, plane);
    else {
      if (!mesh) {
        if (!target) throw new Error('Select a part to find its seam.');
        mesh = readBinaryStl(await target.source.file.arrayBuffer(), target.source.millimetersPerUnit);
        if (target.rotation.some(Boolean) || target.translation.some(Boolean)) {
          transformPositions(mesh.positions, rotationMatrix(mesh.bounds, target.rotation, target.translation));
        }
      }
      loops = [trackedSection(mesh, plane).loop];
    }
    if (!loops.length) throw new Error('The cut has no closed outline to expand.');
    const outline = cutOutline(await (kernel ??= loadKernel(wasmUrl)), plane, loops, margin);
    worker.postMessage({ outline } satisfies OutlineReply, [
      outline.seam.buffer, outline.edge.buffer, outline.fill.positions.buffer, outline.fill.indices.buffer,
    ] as Transferable[]);
  } catch (error) {
    worker.postMessage({ issue: error instanceof Error ? error.message : 'The outline could not be drawn.' } satisfies OutlineReply);
  }
};
