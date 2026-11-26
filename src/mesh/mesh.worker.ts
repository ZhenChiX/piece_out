import wasmUrl from 'manifold-3d/manifold.wasm?url';
import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { assetBytes, SCENE_BYTES } from './budget.ts';
import { createSolid, loadKernel, splitIntersected } from './kernel.ts';
import { splitLocal } from './localCut.ts';
import { createDetail, createPreview } from './preview.ts';
import { meshHealth, repairMesh } from './repair.ts';
import { sampleStl } from './sample.ts';
import { MAX_INPUT_TRIANGLES, MAX_OUTPUT_TRIANGLES, readBinaryStl, stlBytes, writeBinaryStl } from './stl.ts';
import type { ParsedStl } from './stl.ts';
import { planeFrame, projectedRange, transformCap } from './plane.ts';
import { rotationMatrix } from './transform.ts';
import type { CapPlane, Inspection, Job, MeshAsset, Plane, Source, SplitResult, Target, WorkerReply } from './types.ts';

const worker = self as DedicatedWorkerGlobalScope;

/** Transfer draw buffers to the UI. Source Files clone as immutable blob handles. */
function reply(message: WorkerReply, assets: MeshAsset[] = []): void {
  const buffers = assets.flatMap(({ inspection: { preview, detail } }) => [
    preview.positions.buffer, preview.indices.buffer, detail.positions.buffer, detail.indices.buffer, detail.normals.buffer,
  ]);
  worker.postMessage(message, [...new Set(buffers)] as Transferable[]);
}

/** Enforce the serialized byte guard before opening an ArrayBuffer. */
async function decode(source: Source): Promise<ParsedStl> {
  const limit = source.generated ? MAX_OUTPUT_TRIANGLES : MAX_INPUT_TRIANGLES;
  if (source.file.size > stlBytes(limit)) {
    throw new Error(`Binary STL exceeds the ${limit.toLocaleString('en-US')}-triangle limit (${Math.floor(stlBytes(limit) / 1e6)} MB).`);
  }
  return readBinaryStl(await source.file.arrayBuffer(), source.millimetersPerUnit, limit);
}

/** Build the same display and diagnostic data for an import or a repair preview. */
async function inspect(kernel: ManifoldToplevel, source: Source, mesh: ParsedStl, readMs: number): Promise<MeshAsset> {
  const started = performance.now();
  let volume: number | null = null;
  let problem: string | null = null;
  try {
    const solid = createSolid(kernel, mesh);
    volume = solid.volume;
    solid.body.delete();
  } catch (error) {
    if (error instanceof WebAssembly.RuntimeError || error instanceof RangeError) throw error;
    problem = messageOf(error);
  }
  const inspection: Inspection = {
    name: source.file.name,
    triangles: mesh.indices.length / 3,
    bounds: mesh.bounds,
    volume, problem,
    health: problem ? meshHealth(mesh).health : { zeroArea: 0, boundary: 0, nonManifold: 0 },
    preview: await createPreview(mesh),
    detail: createDetail(mesh, 3, source.caps),
    readMs,
    prepareMs: performance.now() - started,
  };
  return { source, inspection };
}

/** Encode an edited kernel body once, with both exact and lightweight display buffers. */
async function fromKernel(body: Manifold, name: string, caps: CapPlane[]): Promise<MeshAsset> {
  const mesh = body.getMesh();
  const indexed = { positions: mesh.vertProperties, indices: mesh.triVerts };
  const used = new Set<number>();
  const detail = createDetail(indexed, mesh.numProp, caps, used);
  const source: Source = { file: stlFile(name, writeBinaryStl(indexed, mesh.numProp)), millimetersPerUnit: 1,
    generated: true, caps: caps.filter((_, i) => used.has(i)) };
  return {
    source,
    inspection: {
      name, triangles: mesh.numTri, bounds: body.boundingBox(), volume: body.volume(),
      problem: null, health: { zeroArea: 0, boundary: 0, nonManifold: 0 },
      preview: await createPreview(indexed, mesh.numProp),
      detail,
      readMs: 0, prepareMs: 0,
    },
  };
}

/** Keep each new output independently editable and preserve names across recuts. */
async function splitTarget(kernel: ManifoldToplevel, target: Target, plane: Plane) {
  const mesh = await decode(target.source);
  const solid = createSolid(kernel, mesh);
  let transformed: Manifold | undefined;
  let halves: [Manifold, Manifold] | null = null;
  try {
    let caps = target.source.caps ?? [];
    if (target.rotation.some(Boolean) || target.translation.some(Boolean)) {
      const matrix = rotationMatrix(mesh.bounds, target.rotation, target.translation);
      transformed = solid.body.transform(matrix);
      caps = caps.map((cap) => transformCap(cap, matrix));
    }
    caps = [...caps, { normal: planeFrame(plane).n, offset: plane.offset }];
    const body = transformed ?? solid.body;
    const source = { body, bounds: body.boundingBox(), volume: solid.volume };
    const [low, high] = projectedRange(source.bounds, planeFrame(plane).n);
    if (!plane.region && (plane.offset <= low || plane.offset >= high)) return null;
    reply({ kind: 'progress', label: 'Splitting and capping full mesh…' });
    const started = performance.now();
    halves = plane.region
      ? splitLocal(kernel, source, { ...plane, region: plane.region })
      : splitIntersected(source, plane);
    if (!halves) return null;
    const cutMs = performance.now() - started;
    reply({ kind: 'progress', label: 'Preparing both STL downloads…' });
    const exportStarted = performance.now();
    const name = target.name.replace(/\.stl$/i, '');
    const positive = await fromKernel(halves[0], `${name}-positive.stl`, caps);
    const negative = await fromKernel(halves[1], `${name}-negative.stl`, caps);
    const result: SplitResult = { id: target.id, pieces: [positive, negative] };
    return { result, cutMs, exportMs: performance.now() - exportStarted };
  } finally {
    halves?.forEach((half) => half.delete());
    transformed?.delete();
    solid.body.delete();
  }
}

/** Bake the committed rigid pose and unit conversion into a named millimeter STL. */
async function exportTarget(target: Target): Promise<File> {
  if (!target.rotation.some(Boolean) && !target.translation.some(Boolean) && target.source.millimetersPerUnit === 1) {
    return new File([target.source.file], target.name, { type: 'model/stl' });
  }
  const mesh = await decode(target.source);
  const matrix = rotationMatrix(mesh.bounds, target.rotation, target.translation);
  for (let i = 0; i < mesh.positions.length; i += 3) {
    const x = mesh.positions[i], y = mesh.positions[i + 1], z = mesh.positions[i + 2];
    mesh.positions[i] = matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12];
    mesh.positions[i + 1] = matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13];
    mesh.positions[i + 2] = matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14];
  }
  return stlFile(target.name, writeBinaryStl(mesh));
}

/** Use the browser STL media type for generated files and exports. */
function stlFile(name: string, bytes: ArrayBuffer): File {
  return new File([bytes], name, { type: 'model/stl' });
}

/** Keep job errors readable across the worker boundary. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A worker handles one transaction. Termination discards all temporary geometry. */
worker.onmessage = async ({ data }: MessageEvent<Job>) => {
  try {
    if (data.kind === 'export') {
      reply({ kind: 'progress', label: 'Preparing STL download…' });
      const files: File[] = [];
      for (const target of data.targets) files.push(await exportTarget(target));
      reply({ kind: 'exported', files });
      return;
    }
    const kernel = await loadKernel(wasmUrl);
    if (data.kind === 'cut') {
      if (data.plane.region && data.targets.length !== 1) throw new Error('Select one part for a local cut.');
      reply({ kind: 'progress', label: 'Preparing selected geometry…' });
      const results: SplitResult[] = [];
      let cutMs = 0, exportMs = 0, resultBytes = 0;
      for (const target of data.targets) {
        const split = await splitTarget(kernel, target, data.plane);
        if (!split) continue;
        resultBytes += split.result.pieces.reduce((size, asset) => size + assetBytes(asset), 0);
        if (resultBytes > SCENE_BYTES) throw new Error('The combined cut outputs exceed the scene memory budget.');
        results.push(split.result);
        cutMs += split.cutMs;
        exportMs += split.exportMs;
      }
      if (!results.length) throw new Error('Move the plane so it crosses at least one selected part.');
      reply({ kind: 'cut', results, plane: data.plane, cutMs, exportMs }, results.flatMap(({ pieces }) => pieces));
      return;
    }
    if (data.kind === 'repair') {
      reply({ kind: 'progress', label: 'Checking faces and small boundary loops…' });
      const original = await decode(data.target.source);
      const { mesh, report } = repairMesh(kernel, original);
      if (!Object.values(report).some(Boolean)) throw new Error('No supported repair was found. Larger holes and complex edge defects need an external mesh editor.');
      const source = {
        file: stlFile(data.target.source.file.name, writeBinaryStl(mesh)),
        millimetersPerUnit: 1, generated: true,
      };
      // Decode the proposed STL so the bounds, pivot, and vertex buffers match future jobs.
      const asset = await inspect(kernel, source, await decode(source), 0);
      reply({ kind: 'repaired', id: data.target.id, asset, report }, [asset]);
      return;
    }
    reply({ kind: 'progress', label: 'Reading binary STL…' });
    const source = data.kind === 'sample' ? { file: sampleStl(), millimetersPerUnit: 1 } : data.source;
    const started = performance.now();
    const mesh = await decode(source);
    const readMs = performance.now() - started;
    reply({ kind: 'progress', label: 'Checking mesh topology and building previews…' });
    const asset = await inspect(kernel, source, mesh, readMs);
    reply({ kind: 'opened', asset, replaceId: data.kind === 'open' ? data.replaceId : undefined }, [asset]);
  } catch (error) {
    reply({ kind: 'error', message: messageOf(error) });
  }
};
