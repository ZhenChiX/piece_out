import wasmUrl from 'manifold-3d/manifold.wasm?url';
import type { Manifold } from 'manifold-3d';
import { createSolid, loadKernel, splitSolid } from './kernel.ts';
import type { Solid } from './kernel.ts';
import { createPreview } from './preview.ts';
import { sampleStl } from './sample.ts';
import { MAX_STL_BYTES, readBinaryStl, writeBinaryStl } from './stl.ts';
import type { Cut, Inspection, Job, Piece, Plane, Preview, Source, WorkerReply } from './types.ts';

const worker = self as DedicatedWorkerGlobalScope;
let kernel: ReturnType<typeof loadKernel> | undefined;
let current: Solid | null = null;

/** Post a typed response. Transfer only compact preview buffers and clone immutable blobs. */
function reply(message: WorkerReply, previews: Preview[] = []): void {
  worker.postMessage(message, previews.flatMap(({ positions, indices }) => [
    positions.buffer as ArrayBuffer, indices.buffer as ArrayBuffer,
  ]));
}

/** Leave the previous solid in place until the new import has a complete inspection. */
async function open(source: Source, reload: boolean): Promise<Inspection | null> {
  if (source.file.size > MAX_STL_BYTES) throw new Error('The file exceeds the prototype input size limit.');
  reply({ kind: 'progress', label: reload ? 'Restoring source mesh…' : 'Reading binary STL…' });
  const started = performance.now();
  const mesh = readBinaryStl(await source.file.arrayBuffer(), source.millimetersPerUnit);
  const readMs = performance.now() - started;
  const prepareStarted = performance.now();
  reply({ kind: 'progress', label: 'Checking mesh topology…' });
  const module = await (kernel ??= loadKernel(wasmUrl));
  let next: Solid | null = null;
  let problem: string | null = null;
  try {
    next = createSolid(module, mesh);
  } catch (error) {
    // Invalid geometry is still inspectable. Initialization failures propagate as job errors.
    if (error instanceof WebAssembly.RuntimeError || error instanceof RangeError || reload) throw error;
    problem = messageOf(error);
  }

  try {
    const preview = reload ? null : await createPreview(mesh);
    const inspection: Inspection | null = preview && {
      name: source.file.name,
      bounds: mesh.bounds,
      triangles: mesh.indices.length / 3,
      preview,
      volume: next?.volume ?? null,
      problem,
      readMs,
      prepareMs: performance.now() - prepareStarted,
    };
    current?.body.delete();
    current = next;
    return inspection;
  } catch (error) {
    next?.body.delete();
    throw error;
  }
}

/** Read a verified kernel half, build its preview, and serialize its full-resolution STL. */
async function exportPiece(body: Manifold, side: Piece['side']): Promise<Piece> {
  const volume = body.volume();
  const mesh = body.getMesh();
  const indexed = { positions: mesh.vertProperties, indices: mesh.triVerts };
  const stl = new Blob([writeBinaryStl(indexed, mesh.numProp)], { type: 'model/stl' });
  const preview = await createPreview(indexed, mesh.numProp);
  return { side, volume, triangles: indexed.indices.length / 3, preview, stl };
}

/** Split and serialize both halves. A partial result never replaces the previous cut. */
async function cut(source: Solid, plane: Plane): Promise<Cut> {
  reply({ kind: 'progress', label: 'Splitting and capping full mesh…' });
  const started = performance.now();
  const halves = splitSolid(source, plane);
  const cutMs = performance.now() - started;
  try {
    reply({ kind: 'progress', label: 'Preparing both STL downloads…' });
    const exportStarted = performance.now();
    // Export sequentially so both full-resolution JS mesh buffers need not coexist.
    const positive = await exportPiece(halves[0], 'positive');
    const negative = await exportPiece(halves[1], 'negative');
    return { plane, pieces: [positive, negative], cutMs, exportMs: performance.now() - exportStarted };
  } finally {
    halves.forEach((half) => half.delete());
  }
}

/** Keep errors readable across the worker boundary. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The main thread sends one job at a time and cancels by terminating this worker. */
worker.onmessage = async ({ data }: MessageEvent<Job>) => {
  try {
    if (data.kind === 'cut') {
      if (data.reload) await open(data.reload, true);
      if (!current) throw new Error('Load a closed mesh before cutting.');
      const result = await cut(current, data.plane);
      reply({ kind: 'cut', cut: result }, result.pieces.map((piece) => piece.preview));
      return;
    }

    const source = data.kind === 'sample'
      ? { file: sampleStl(), millimetersPerUnit: 1 }
      : data.source;
    const inspection = await open(source, false);
    if (inspection) reply({ kind: 'opened', source, inspection }, [inspection.preview]);
  } catch (error) {
    // A trapped kernel may be unusable. Ask the UI to recreate the worker before retrying.
    reply({ kind: 'error', message: messageOf(error), fatal: error instanceof WebAssembly.RuntimeError });
  }
};
