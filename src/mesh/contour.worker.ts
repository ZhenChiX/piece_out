import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { trackedSections } from './cutGuide.ts';
import { contourFootprint, contourMask, outlineSegments, seamLoops } from './cutOutline.ts';
import type { ContourMask } from './cutOutline.ts';
import { prepareCutPreview } from './cutPreview.ts';
import type { ScopedDraft } from './cutPreview.ts';
import { loadKernel } from './kernel.ts';
import { transformCap } from './plane.ts';
import { createSectionIndex } from './sectionIndex.ts';
import { readBinaryStl } from './stl.ts';
import { rotatedBounds, rotationMatrix, transformPositions } from './transform.ts';
import type { CutOutline, CutPreview, CutRegion, Plane, Target } from './types.ts';

export type OutlineRequest = { plane: Plane & { region: CutRegion }; margin: number; seam?: Float32Array; moving: boolean };
export type CutGuideRequest = { outline?: OutlineRequest; draft?: ScopedDraft };
export type CutGuideReply = { kind: 'seam'; seam: Float32Array; mask: ContourMask }
  | { kind: 'done'; footprint?: Omit<CutOutline, 'seam'>; pieces?: CutPreview; issue?: string };
export type OutlinePreview = { plane: Plane; mask: ContourMask } & Pick<CutOutline, 'seam'> & Partial<Omit<CutOutline, 'seam'>>;
export type CutGuideMessage = { kind: 'prepare'; target: Target; allowOpen: boolean } | { kind: 'guide'; request: CutGuideRequest };
const worker = self as DedicatedWorkerGlobalScope;
let prepared: ReturnType<typeof prepare> | undefined;
let kernel: ReturnType<typeof loadKernel> | undefined;
const readyKernel = () => kernel ??= loadKernel(wasmUrl);

async function prepare(target: Target, allowOpen: boolean) {
  const mesh = readBinaryStl(await target.source.file.arrayBuffer(), target.source.millimetersPerUnit);
  const matrix = target.rotation.some(Boolean) || target.translation.some(Boolean)
    ? rotationMatrix(mesh.bounds, target.rotation, target.translation) : null;
  if (matrix) {
    transformPositions(mesh.positions, matrix);
    mesh.bounds = rotatedBounds(mesh.bounds, target.rotation, target.translation);
  }
  const caps = (target.source.caps ?? []).map((cap) => matrix ? transformCap(cap, matrix) : cap);
  let candidates: ReturnType<typeof createSectionIndex> | undefined;
  const preview = readyKernel().then((loaded) => prepareCutPreview(loaded, target.id, mesh, caps, allowOpen));
  void preview.catch(() => {});
  return {
    trace: (plane: OutlineRequest['plane']) => trackedSections(mesh, plane, (candidates ??= createSectionIndex(mesh))(plane)).sections.flat(),
    split: async (draft: ScopedDraft) => (await preview)?.(draft),
  };
}

/** The active selection keeps its section index and bounded preview solid warm.
 * Full-fidelity validation runs separately after the movement settles. */
worker.onmessage = async ({ data }: MessageEvent<CutGuideMessage>) => {
  if (data.kind === 'prepare') {
    prepared = prepare(data.target, data.allowOpen);
    void prepared.catch(() => {});
    return;
  }
  const { outline, draft } = data.request;
  const result: Extract<CutGuideReply, { kind: 'done' }> = { kind: 'done' };
  const buffers = new Set<ArrayBufferLike>();
  if (outline) {
    try {
      const { plane, margin, seam, moving } = outline;
      const loops = seam ? seamLoops(seam, plane) : (await prepared)?.trace(plane);
      if (!loops?.length) throw new Error('The cut has no closed outline to expand.');
      // Draw the traced seam before building the footprint or splitting the preview solid.
      const line = outlineSegments(plane, loops);
      const mask = contourMask(loops);
      worker.postMessage({ kind: 'seam', seam: line, mask } satisfies CutGuideReply,
        [line.buffer, mask.pixels.buffer] as Transferable[]);
      if (!moving) {
        const footprint = contourFootprint(await readyKernel(), plane, loops, margin);
        result.footprint = footprint;
        buffers.add(footprint.edge.buffer).add(footprint.fill.positions.buffer).add(footprint.fill.indices.buffer);
      }
    } catch (error) {
      result.issue = error instanceof Error ? error.message : 'The outline could not be drawn.';
    }
  }
  if (draft) {
    try {
      result.pieces = await (await prepared)?.split(draft);
      for (const { pieces, seam } of result.pieces?.results ?? []) {
        if (seam) buffers.add(seam.buffer);
        for (const { inspection: { detail } } of pieces) {
          if (detail) buffers.add(detail.positions.buffer).add(detail.indices.buffer).add(detail.normals.buffer);
        }
      }
    } catch {
      // A reduced mesh can have an ambiguous or missing seam. The full validator
      // alone reports failures and decides if this draft can be split.
    }
  }
  worker.postMessage(result, [...buffers] as Transferable[]);
};
