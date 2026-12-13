import wasmUrl from 'manifold-3d/manifold.wasm?url';
import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { assetBytes, SCENE_BYTES } from './budget.ts';
import { createSolid, loadKernel, MeshTopologyError, splitIntersected } from './kernel.ts';
import type { Solid } from './kernel.ts';
import { CutPrecisionError, precisionCutOutlines, precisionCutPlanes, prepareCutStl } from './cutPrecision.ts';
import { cutFace, sourceFaceIds } from './cutFaces.ts';
import { splitLocal } from './localCut.ts';
import { importModel, modelStem, stlFile } from './modelFiles.ts';
import { writeThreeMf } from './threeMf.ts';
import { exportAssemblies } from './exportLayout.ts';
import { createDetail, createPreview } from './preview.ts';
import { splitOpenWithPrecisionRetry } from './openCut.ts';
import { canFallbackPlaneCut, splitClosedSurface } from './planeSurfaceCut.ts';
import { findNearbySection, lostSection, suggestCutRegion, suggestGlobalCut, trackedSections } from './cutGuide.ts';
import { ContourAttachmentError } from './contourSelection.ts';
import { shapePlanes, splitShape } from './shapeCut.ts';
import { shapeProblem } from './shapeDraft.ts';
import { measureOverhangs } from './overhang.ts';
import { meshHealth, repairMesh } from './repair.ts';
import { sampleStl, sergeantSampleStl } from './sample.ts';
import { MAX_COORDINATE_MM, readBinaryStl, writeBinaryStl } from './stl.ts';
import type { ParsedStl } from './stl.ts';
import { platePose } from './placement.ts';
import { validateSupportConfiguration } from './supportSettings.ts';
import { noCutSeam, partialCutSeam, planeFrame, projectedRange, transformCap } from './plane.ts';
import { rotatedBounds, rotationMatrix, transformPositions } from './transform.ts';
import type { CapPlane, ConnectorFit, ConnectorSettings, CutResult, CutTarget, IndexedMesh, Inspection, Job, MeshAsset, PartPose, Plane, ShapeCut, Source, SplitResult, SupportResult, Target, WorkerReply } from './types.ts';

const worker = self as DedicatedWorkerGlobalScope;
declare const __SERGEANT_SAMPLE__: boolean;

/** Transfer draw buffers to the UI. Source Files clone as immutable blob handles. */
function reply(message: WorkerReply, assets: MeshAsset[] = []): void {
  const buffers = assets.flatMap(({ inspection: { preview, detail } }) => [
    preview.positions.buffer, preview.indices.buffer, detail.positions.buffer, detail.indices.buffer, detail.normals.buffer,
  ]);
  if (message.kind === 'cut') for (const { seam } of message.results) if (seam) buffers.push(seam.buffer);
  if (message.kind === 'cut-attached') for (const { seam } of message.suggestions) buffers.push(seam.buffer);
  worker.postMessage(message, [...new Set(buffers)] as Transferable[]);
}

/** Decode a retained canonical scene asset, which can exceed the external upload limit. */
async function decode(source: Source): Promise<ParsedStl> {
  return readBinaryStl(await source.file.arrayBuffer(), source.millimetersPerUnit);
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
    if (!(error instanceof MeshTopologyError)) throw error;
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

/** Validate the geometry before preparing downloads and display buffers. */
function kernelOutput(body: Manifold, checkStl?: ManifoldToplevel) {
  const mesh = body.getMesh();
  const raw = { positions: mesh.vertProperties, indices: mesh.triVerts };
  return checkStl ? prepareCutStl(checkStl, raw, mesh.numProp)
    : { mesh: raw, stride: mesh.numProp, bounds: body.boundingBox(), volume: body.volume() };
}

/** Encode an edited kernel body once, with both exact and lightweight display buffers. */
async function encodeKernel({ mesh: indexed, stride, bounds, volume }: ReturnType<typeof kernelOutput>,
  name: string, caps: CapPlane[]): Promise<MeshAsset> {
  const buffer = writeBinaryStl(indexed, stride);
  const used = new Set<number>();
  const detail = createDetail(indexed, stride, caps, used);
  const source: Source = { file: stlFile(name, buffer), millimetersPerUnit: 1,
    caps: caps.filter((_, i) => used.has(i)) };
  return {
    source,
    inspection: {
      name, triangles: indexed.indices.length / 3, bounds, volume,
      problem: null, health: { zeroArea: 0, boundary: 0, nonManifold: 0 },
      preview: await createPreview(indexed, stride),
      detail,
      readMs: 0, prepareMs: 0,
    },
  };
}

type CutProgress = (label: string, fraction: number) => void;
type CutOutput = { id: string; name: string; caps: CapPlane[] };
type PreparedCut = Pick<CutResult, 'plane' | 'shape' | 'cutMs' | 'exportMs' | 'connectorIssue' | 'connectorFit'> & { result: SplitResult };

/** Keep each output independently editable. A surface cut requires one explicit target. */
async function splitTarget(kernel: ManifoldToplevel, target: CutTarget, plane: Plane, allowOpen: boolean,
  connector: ConnectorSettings | undefined, shape: ShapeCut | undefined, stage: CutProgress, retry: boolean): Promise<PreparedCut | null> {
  const original = await decode(target.source);
  const hasPose = target.rotation.some(Boolean) || target.translation.some(Boolean);
  const matrix = hasPose ? rotationMatrix(original.bounds, target.rotation, target.translation) : null;
  const normal = planeFrame(plane).n;
  const output = { id: target.id, name: modelStem(target.name) || 'Part',
    caps: (target.source.caps ?? []).map((cap) => matrix ? transformCap(cap, matrix) : cap) };
  const flat = !shape;
  let mesh = original;
  let solid: Solid | undefined;
  // Reuse the verified volume of the immutable file for simple plane cuts.
  // Only open meshes, outlines and recovery need the full input solid.
  if (!flat || allowOpen || !target.inspectedVolume) {
    try {
      solid = createSolid(kernel, mesh, true);
    } catch (error) {
      if (!allowOpen || !(error instanceof MeshTopologyError)) throw error;
      stage('Checking winding, seams and small openings…', 0.25);
      mesh = repairMesh(kernel, original).mesh;
      if (!mesh.indices.length) throw new Error('The mesh has no usable faces after cleanup.');
      try {
        solid = createSolid(kernel, mesh, true);
      } catch (afterRepair) {
        if (!(afterRepair instanceof MeshTopologyError)) throw afterRepair;
        if (matrix) transformPositions(mesh.positions, matrix);
        return prepareSurfaceCut(kernel, mesh, plane, output, stage);
      }
    }
  }
  let transformed: Manifold | undefined;
  try {
    const bounds = rotatedBounds(mesh.bounds, target.rotation, target.translation);
    const [min, max] = projectedRange(bounds, normal);
    if (!shape && !plane.region && (plane.offset <= min || plane.offset >= max)) return null;
    if (matrix && (flat || plane.region?.snap)) {
      if (!solid) mesh = { ...mesh, positions: mesh.positions.slice() };
      transformPositions(mesh.positions, matrix);
    }
    if (flat) {
      const volume = solid?.volume ?? target.inspectedVolume!;
      try {
        return await prepareClosedPlaneCut(kernel, mesh, { bounds, volume }, plane, output, stage, retry, connector);
      } catch (error) {
        if (!canFallbackPlaneCut(error)) throw error;
      }
    }
    solid ??= createSolid(kernel, original, true);
    if (matrix) transformed = solid.body.transform(matrix);
    const body = transformed ?? solid.body;
    const source = { ...solid, body, bounds: body.boundingBox() };
    const [low, high] = projectedRange(source.bounds, normal);
    if (!shape && !plane.region && (plane.offset <= low || plane.offset >= high)) return null;
    const originals = sourceFaceIds(source);
    const settings = { ...output, connector, shape };
    try {
      return await prepareSolidCut(kernel, source, mesh, originals, plane, settings, stage);
    } catch (error) {
      // Single cuts can reuse this solid. A batch must retry at one shared plane.
      if (!(error instanceof CutPrecisionError) || !retry) throw error;
      const scale = Math.max(Math.abs(plane.offset), ...source.bounds.min.map(Math.abs), ...source.bounds.max.map(Math.abs));
      const variants = shape ? precisionCutOutlines(shape, scale).map((shape) => ({ plane, shape }))
        : precisionCutPlanes(plane, scale).map((plane) => ({ plane, shape: undefined }));
      for (const [index, variant] of variants.entries()) {
        if (!shape && (variant.plane.offset <= low || variant.plane.offset >= high)) continue;
        if (variant.shape && shapeProblem(variant.shape)) continue;
        const report: CutProgress = (_, fraction) =>
          stage('Checking a nearby cut at STL precision…', 0.8 + 0.19 * (index + fraction) / variants.length);
        try {
          const result = await prepareSolidCut(kernel, source, mesh, originals, variant.plane, { ...settings, shape: variant.shape }, report);
          if (result) return result;
        } catch (retry) {
          if (!(retry instanceof CutPrecisionError) && !(retry instanceof ContourAttachmentError) &&
              !(retry instanceof Error && [lostSection, partialCutSeam, noCutSeam,
                'The outline depth must leave material inside and outside the cutter. Adjust the outline or depth.'].includes(retry.message))) throw retry;
        }
      }
      throw error;
    }
  } finally {
    transformed?.delete();
    solid?.body.delete();
  }
}

/** Encode the same welded facets that passed closure and volume checks. */
async function prepareClosedPlaneCut(kernel: ManifoldToplevel, mesh: ParsedStl, source: Pick<Solid, 'bounds' | 'volume'>,
  plane: Plane, { id, name, caps }: CutOutput, stage: CutProgress, retry: boolean, connector?: ConnectorSettings): Promise<PreparedCut | null> {
  stage('Splitting and capping full mesh…', 0.45);
  const start = performance.now();
  const cut = splitClosedSurface(kernel, mesh, source, plane, retry, (index, count) =>
    stage('Checking nearby closed seams…', 0.5 + 0.27 * index / count));
  if (!cut) return null;
  let halves: readonly [ReturnType<typeof kernelOutput>, ReturnType<typeof kernelOutput>] = cut.halves;
  let connectorFit: ConnectorFit | undefined, connectorIssue: string | undefined;
  let connectorOrigin: SplitResult['connectorOrigin'];
  if (connector) {
    stage('Checking the peg seat and socket walls…', 0.68);
    const { placeSurfaceConnector, surfaceFootprint } = await import('./connectors.ts');
    const footprint = surfaceFootprint(cut.seam, cut.plane);
    const [left, bottom, right, top] = footprint;
    if (cut.capTriangles) connectorOrigin = [(left + right) / 2, (bottom + top) / 2];
    try {
      const joined = placeSurfaceConnector(kernel, cut, connector, footprint);
      halves = joined.halves;
      connectorFit = joined.fit;
    } catch (error) {
      connectorIssue = messageOf(error);
    }
  }
  const cutMs = performance.now() - start;
  stage('Preparing both STL downloads…', 0.8);
  const exportStart = performance.now();
  const outputCaps = cut.seam.length ? [...caps, { normal: planeFrame(cut.plane).n, offset: cut.plane.offset }] : caps;
  const pieces: [MeshAsset, MeshAsset] = [await encodeKernel(halves[0], name + '-positive.stl', outputCaps),
    await encodeKernel(halves[1], name + '-negative.stl', outputCaps)];
  return { result: { id, pieces, seam: cut.seam, detached: cut.detached, partial: cut.partial, connectorOrigin },
    plane: cut.plane, connectorFit, connectorIssue, cutMs, exportMs: performance.now() - exportStart };
}

/** Validate and encode the clipped surface, retaining defects outside the approved seam. */
async function prepareSurfaceCut(kernel: ManifoldToplevel, mesh: IndexedMesh, plane: Plane,
  { id, name, caps }: CutOutput, stage: CutProgress) {
  stage('Checking and capping the cut seam…', 0.55);
  const started = performance.now();
  const split = splitOpenWithPrecisionRetry(kernel, mesh, plane);
  if (!split) return null;
  const cutMs = performance.now() - started;
  stage('Preparing both cut pieces…', 0.8);
  const exportStarted = performance.now();
  const pieces = [];
  const outputCaps = split.seam.length ? [...caps, { normal: planeFrame(split.plane).n, offset: split.plane.offset }] : caps;
  for (const [i, surface] of split.halves.entries()) {
    const buffer = writeBinaryStl(surface);
    const parsed = readBinaryStl(buffer, 1);
    if (parsed.degenerate) throw new CutPrecisionError('The cut produced a collapsed facet. Move the plane slightly and try again.');
    const source: Source = {
      file: stlFile(`${name}-${i === 0 ? 'positive' : 'negative'}.stl`, buffer), millimetersPerUnit: 1,
      caps: outputCaps,
    };
    const asset = await inspect(kernel, source, parsed, 0);
    if (asset.inspection.problem) source.openCut = true;
    pieces.push(asset);
  }
  const result: SplitResult = { id, pieces: [pieces[0], pieces[1]],
    seam: split.seam, detached: split.detached, partial: split.partial };
  return { result, plane: split.plane, cutMs, exportMs: performance.now() - exportStarted };
}

/** Materialize one candidate without rereading or rebuilding its source. */
async function prepareSolidCut(kernel: ManifoldToplevel, source: Solid, mesh: IndexedMesh, originals: Set<number>, plane: Plane,
  { id, name, caps, connector, shape }: CutOutput & { connector?: ConnectorSettings; shape?: ShapeCut }, stage: CutProgress) {
  let halves: [Manifold, Manifold] | null = null;
  let joint: [Manifold, Manifold] | undefined;
  let connectorIssue: string | undefined;
  let connectorFit: ConnectorFit | undefined;
  try {
    stage('Splitting and capping full mesh…', 0.55);
    const started = performance.now();
    let local;
    if (plane.region) {
      const draft = { ...plane, region: plane.region };
      const matches = draft.region.snap && trackedSections(mesh, draft).matches;
      local = splitLocal(kernel, source, draft, originals, matches);
    }
    halves = local?.halves ?? (shape ? splitShape(kernel, source, shape) : splitIntersected(source, plane));
    if (!halves) return null;
    const face = cutFace(halves[local?.detached === 'negative' ? 1 : 0], plane, originals);
    if (connector) {
      stage('Checking the peg seat and socket walls…', 0.68);
      try {
        if (!face) throw new Error('The connector needs a new shared cut face. Move the plane through solid material.');
        const { placeConnector } = await import('./connectors.ts');
        const placed = placeConnector(kernel, halves, plane, face, connector);
        joint = placed.pair;
        connectorFit = placed.fit;
      } catch (error) {
        connectorIssue = messageOf(error);
      }
    }
    const cutMs = performance.now() - started;
    stage('Preparing both STL downloads…', 0.8);
    const exportStarted = performance.now();
    const outputCaps = [...caps, ...(shape ? shapePlanes(shape) : [{ normal: planeFrame(plane).n, offset: plane.offset }])];
    async function encode([positive, negative]: [Manifold, Manifold]): Promise<[MeshAsset, MeshAsset]> {
      const first = kernelOutput(positive, kernel), second = kernelOutput(negative, kernel);
      return [await encodeKernel(first, name + '-positive.stl', outputCaps),
        await encodeKernel(second, name + '-negative.stl', outputCaps)];
    }
    let pieces: [MeshAsset, MeshAsset];
    if (joint) {
      try {
        pieces = await encode(joint);
      } catch (error) {
        connectorFit = undefined;
        connectorIssue = messageOf(error) + ' Try a smaller connector or different offsets.';
        pieces = await encode(halves);
      }
    } else pieces = await encode(halves);
    const result: SplitResult = { id, pieces, seam: face?.seam, detached: shape ? 'positive' : local?.detached, partial: local?.partial };
    if (face && !shape) {
      const [left, bottom, right, top] = face.footprint;
      result.connectorOrigin = [(left + right) / 2, (bottom + top) / 2];
    }
    return { result, plane, shape, cutMs, exportMs: performance.now() - exportStarted, connectorIssue, connectorFit };
  } finally {
    halves?.forEach((half) => half.delete());
    joint?.forEach((half) => half.delete());
  }
}

/** A Global batch either verifies at one shared plane or keeps the whole scene. */
async function prepareCutJob(kernel: ManifoldToplevel, job: Extract<Job, { kind: 'cut' }>): Promise<CutResult> {
  const batch = job.targets.length > 1;
  async function attempt(plane: Plane, stage: CutProgress) {
    const cut: CutResult = { kind: 'cut', results: [], plane, cutMs: 0, exportMs: 0 };
    const intersected = new Set<string>();
    let resultBytes = 0;
    let precisionError: CutPrecisionError | undefined;
    for (const [index, target] of job.targets.entries()) {
      const report: CutProgress = (label, fraction) => stage(label, (index + fraction) / job.targets.length);
      report('Reading geometry for part ' + (index + 1) + ' of ' + job.targets.length + '…', 0);
      try {
        const split = await splitTarget(kernel, target, plane, job.allowOpen, job.connector, job.shape, report, !batch);
        if (!split) continue;
        intersected.add(target.id);
        resultBytes += split.result.pieces.reduce((size, asset) => size + assetBytes(asset), 0);
        if (resultBytes > SCENE_BYTES) throw new Error('The combined cut outputs exceed the scene memory budget.');
        cut.results.push(split.result);
        cut.plane = split.plane;
        cut.shape = split.shape;
        cut.connectorIssue = split.connectorIssue;
        cut.connectorFit = split.connectorFit;
        cut.cutMs += split.cutMs;
        cut.exportMs += split.exportMs;
      } catch (error) {
        if (!batch || !(error instanceof CutPrecisionError)) throw error;
        intersected.add(target.id);
        precisionError ??= error;
      }
    }
    return { cut, intersected, precisionError };
  }
  const initial = await attempt(job.plane, (label, fraction) =>
    reply({ kind: 'progress', label, fraction: 0.05 + fraction * 0.8 }));
  if (initial.precisionError) {
    initial.cut.results.length = 0;
    const candidates = precisionCutPlanes(job.plane, Math.max(100, Math.abs(job.plane.offset)));
    for (const [index, plane] of candidates.entries()) {
      const next = await attempt(plane, (_, fraction) => reply({ kind: 'progress',
        label: 'Checking a shared plane at STL precision…', fraction: 0.85 + (index + fraction) * 0.14 / candidates.length,
      }));
      if (!next.precisionError && next.intersected.size === initial.intersected.size &&
        [...next.intersected].every((id) => initial.intersected.has(id))) return next.cut;
    }
    throw initial.precisionError;
  }
  if (!initial.cut.results.length) throw new Error('Move the plane so it crosses at least one selected part.');
  return initial.cut;
}

/** Bake an XYZ pose into a worker-owned copy in world millimeters. Keep source bounds as pivot. */
function applyPose(mesh: ParsedStl, target: PartPose): ParsedStl {
  if (target.rotation.some(Boolean) || target.translation.some(Boolean)) {
    transformPositions(mesh.positions, rotationMatrix(mesh.bounds, target.rotation, target.translation));
  }
  return mesh;
}

async function posedMesh(target: Target): Promise<ParsedStl> {
  return applyPose(await decode(target.source), target);
}

/** Compare a bounded set of actual routes, then keep each chosen pose and tree as a scene obstacle. */
async function previewSupports(data: Extract<Job, { kind: 'support' }>): Promise<void> {
  validateSupportConfiguration(data);
  reply({ kind: 'progress', label: data.autoPlace ? 'Comparing plate orientations…' : 'Reading full-resolution geometry…', fraction: 0.03 });
  const { indexSupportSurface, surfacesTooClose, supportCollisionFromSurfaces } = await import('./supportCollision.ts');
  const { buildSupportSolid, compareSupportPlans, planSupports, SupportGeometryError, verifySupportGrounding } = await import('./supports.ts');
  const planOrganic = data.style === 'organic' ? (await import('./organicSupports.ts')).planOrganicSupports : undefined;
  const rankPoses = data.autoPlace ? (await import('./supportPlacement.ts')).supportPoseCandidates : undefined;
  type Neighbor = { name: string; surface: ReturnType<typeof indexSupportSurface> };
  const neighbors: Neighbor[] = [];
  const results: SupportResult[] = [];
  let kernel: ManifoldToplevel | undefined;
  let bytes = 0;

  function mount(source: ParsedStl, closed: boolean, pose: PartPose, copy: boolean) {
    const mesh = applyPose(copy ? { ...source, positions: source.positions.slice() } : source, pose);
    const surface = indexSupportSurface(mesh, closed);
    return { mesh, pose, surface };
  }

  function plateProblem({ surface }: { surface: Neighbor['surface'] }, name: string): string | undefined {
    if ([...surface.bounds.min, ...surface.bounds.max].some((value) => Math.abs(value) > MAX_COORDINATE_MM)) {
      return 'Move the model closer to the origin before preparing supports.';
    }
    if (surface.bounds.min.z < -0.001) return 'Drop "' + name + '" to the plate before generating supports.';
  }

  const targets = [];
  for (const target of data.targets) {
    const source = await decode(target.source);
    const poses = rankPoses?.(source, target, data.settings) ??
      [{ id: target.id, rotation: target.rotation, translation: target.translation }];
    let current = mount(source, target.closed, poses[0], data.autoPlace);
    for (let i = 1; i < poses.length && plateProblem(current, target.name); i++) {
      current = mount(source, target.closed, poses[i], true);
    }
    const problem = plateProblem(current, target.name);
    if (problem) throw new Error(problem);
    targets.push({ source, poses, current, name: target.name, closed: target.closed });
  }
  for (const target of data.obstacles) {
    neighbors.push({ name: target.name, surface: indexSupportSurface(await posedMesh(target), target.closed) });
  }

  const tooClose = (a: Neighbor['surface'], b: Neighbor['surface']) => surfacesTooClose(a, b, data.settings.clearance);
  const spacingError = (a: string, b: string) =>
    new Error('“' + a + '” and “' + b + '” overlap or are too close. Move the models apart and preview supports again.');
  if (!data.autoPlace) {
    reply({ kind: 'progress', label: 'Checking space between models and existing supports…', fraction: 0.08 });
    for (const [i, target] of targets.entries()) {
      const others = targets.slice(i + 1).map(({ name, current }) => ({ name, surface: current.surface }));
      for (const other of [...others, ...neighbors]) {
        if (tooClose(target.current.surface, other.surface)) throw spacingError(target.name, other.name);
      }
    }
  }

  for (const [i, target] of targets.entries()) {
    const obstacles = [...targets.filter((other) => other !== target)
      .map(({ name, current }) => ({ name, surface: current.surface })), ...neighbors];
    const stage = (label: string, fraction: number) => reply({
      kind: 'progress', label, fraction: 0.1 + 0.9 * (i + fraction) / targets.length,
    });
    const routing = (data.autoPlace ? 'Comparing support routes for part ' : 'Routing supports for part ') +
      (i + 1) + ' of ' + targets.length + '…';
    stage(routing, 0);
    let best: { placed: typeof target.current; plan: ReturnType<typeof planSupports> } | undefined;
    let rejected: Error | undefined;
    for (const [index, pose] of target.poses.entries()) {
      if (index) stage(routing, 0.7 * index / target.poses.length);
      const placed = pose === target.current.pose ? target.current : mount(target.source, target.closed, pose, true);
      const problem = plateProblem(placed, target.name);
      if (problem) { rejected = new Error(problem); continue; }
      if (data.autoPlace) {
        const conflict = obstacles.find((other) => tooClose(placed.surface, other.surface));
        if (conflict) { rejected = spacingError(target.name, conflict.name); continue; }
      }
      const collision = supportCollisionFromSurfaces([placed.surface, ...obstacles.map(({ surface }) => surface)]);
      const plan = data.style === 'organic'
        ? planOrganic!(placed.mesh, [], data.settings, collision)
        : planSupports(placed.mesh, [], data.settings, collision);
      if (!best || compareSupportPlans(plan, best.plan) < 0) best = { placed, plan };
      if (!plan.stats.candidates) break;
    }
    if (!best) throw rejected ?? new Error('No eligible plate pose was found.');
    target.current = best.placed;
    const { pose, mesh } = best.placed;
    const { plan } = best;
    stage('Building the support preview for part ' + (i + 1) + ' of ' + targets.length + '…', 0.8);

    // Replay the original checked routes once if consolidated geometry fails. Then try
    // the largest subsets first and mark every contact whose tree is omitted.
    let candidateTrees = plan.trees;
    const pending = candidateTrees.length ? [candidateTrees] : [];
    let kept: typeof plan.trees = [];
    let asset: MeshAsset | undefined;
    let finalSurface: Neighbor['surface'] | undefined;
    const name = (modelStem(target.name) || 'Part') + '-supports.stl';
    for (let attempt = 0; pending.length && attempt < 16; attempt++) {
      const group = pending.shift()!;
      const trees = [...kept, ...group];
      kernel ??= await loadKernel(wasmUrl);
      let body: Manifold | undefined;
      try {
        body = buildSupportSolid(kernel, trees.flatMap(({ spans }) => spans));
        const bounds = body.boundingBox();
        if ([...bounds.min, ...bounds.max].some((value) => Math.abs(value) > MAX_COORDINATE_MM)) {
          throw new SupportGeometryError('The support extends beyond the usable coordinate range.');
        }
        const draft = await encodeKernel(kernelOutput(body, kernel), name, []);
        const exact = await decode(draft.source);
        const saved = createSolid(kernel, exact).body;
        try { verifySupportGrounding(saved); } finally { saved.delete(); }
        const surface = indexSupportSurface(exact, true);
        if (obstacles.some((other) => tooClose(surface, other.surface)) || bytes + assetBytes(draft) > SCENE_BYTES) {
          throw new SupportGeometryError('The tree conflicts with scene spacing or the preview memory budget.');
        }
        asset = draft;
        kept = trees;
        finalSurface = surface;
      } catch (error) {
        if (!(error instanceof SupportGeometryError || error instanceof MeshTopologyError || error instanceof CutPrecisionError)) throw error;
        if (attempt === 0 && plan.originalTrees) {
          candidateTrees = plan.originalTrees;
          pending.push(candidateTrees);
        } else if (group.length > 1) {
          const middle = Math.ceil(group.length / 2);
          pending.push(group.slice(0, middle), group.slice(middle));
          const count = (list: typeof trees) => list.reduce((sum, tree) => sum + tree.contacts.length, 0);
          pending.sort((a, b) => count(b) - count(a));
        }
      } finally {
        body?.delete();
      }
    }
    if (asset && finalSurface) {
      bytes += assetBytes(asset);
      neighbors.push({ name, surface: finalSurface });
    }
    const accepted = new Set(kept);
    const missed = [...plan.missed, ...candidateTrees.filter((tree) => !accepted.has(tree)).flatMap(({ contacts }) => contacts)];
    const stats = { ...plan.stats, supported: plan.stats.candidates - missed.length, blocked: missed.length,
      roots: kept.length, hollowRoots: kept.filter(({ spans }) => spans.some((span) => 'rings' in span && span.bore)).length,
      volume: asset?.inspection.volume ?? 0 };
    results.push({ pose, stats, overhang: measureOverhangs(mesh, data.settings.overhangAngle), missed, asset });
  }
  reply({ kind: 'supported', results, autoPlaced: data.autoPlace }, results.flatMap(({ asset }) => asset ? [asset] : []));
}

/** Original mm STL bytes are reusable. Scene packages stream posed parts through one writer. */
async function exportTargets({ targets, format = 'stl', layout = 'pairs', stlZip }: Extract<Job, { kind: 'export' }>): Promise<File[]> {
  if (format === 'stl') {
    const files: File[] = [];
    for (const target of targets) {
      const { source, rotation, translation, name } = target;
      if (!rotation.some(Boolean) && !translation.some(Boolean) && source.millimetersPerUnit === 1) {
        files.push(new File([source.file], name, { type: 'model/stl' }));
      } else {
        files.push(stlFile(name, writeBinaryStl(await posedMesh(target))));
      }
    }
    return stlZip ? [await (await import('./stlArchive.ts')).writeStlArchive(files)] : files;
  }
  async function* namedParts() {
    for (const group of exportAssemblies(targets, layout)) {
      const assembly = group.assembly ? { id: group.id, name: modelStem(group.name) || 'Part' } : undefined;
      for (const target of group.parts) {
        yield { name: modelStem(target.name) || 'Part', mesh: await posedMesh(target), assembly };
      }
    }
  }
  const content = await writeThreeMf(namedParts());
  const stem = targets.length === 1 ? modelStem(targets[0].name) || 'part' : 'piece-out-parts';
  return [new File([content], stem + '.' + format, { type: content.type })];
}

/** Keep job errors readable across the worker boundary. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A worker handles one transaction. Termination discards all temporary geometry. */
worker.onmessage = async ({ data }: MessageEvent<Job>) => {
  try {
    if (data.kind === 'nearby') {
      reply({ kind: 'progress', label: 'Looking for a nearby closed contour…' });
      reply({ kind: 'guided', plane: findNearbySection(await posedMesh(data.target), data.plane) });
      return;
    }
    if (data.kind === 'guide') {
      reply({ kind: 'progress', label: data.localSide ? 'Finding the selected seams…' : 'Checking the drawn Global plane…' });
      const mesh = await posedMesh(data.target);
      const plane = data.localSide
        ? { ...data.plane, region: suggestCutRegion(mesh, data.plane, data.hits, data.localSide, data.contour) }
        : suggestGlobalCut(mesh, data.plane, data.surfaceCut);
      reply({ kind: 'guided', plane });
      return;
    }
    if (data.kind === 'overhang') {
      reply({ kind: 'progress', label: 'Measuring overhangs on the full mesh…' });
      reply({ kind: 'overhang', stats: measureOverhangs(await posedMesh(data.target), data.angle) });
      return;
    }
    if (data.kind === 'support') {
      await previewSupports(data);
      return;
    }
    if (data.kind === 'export') {
      const format = data.format ?? 'stl';
      reply({ kind: 'progress', label: 'Preparing ' + format.toUpperCase() + ' download…' });
      reply({ kind: 'exported', files: await exportTargets(data) });
      return;
    }
    if (data.kind === 'place') {
      reply({ kind: 'progress', label: 'Measuring build plate contact…' });
      const placed = [];
      let lowest = Infinity;
      for (const target of data.targets) {
        const result = platePose(await decode(target.source), target, data.face?.id === target.id ? data.face : undefined);
        placed.push(result.pose);
        lowest = Math.min(lowest, result.minZ);
      }
      // The group moves vertically as a unit. XY placement and relative spacing stay intact.
      const poses = placed.map((pose) => ({
        ...pose, translation: [pose.translation[0], pose.translation[1], pose.translation[2] - lowest] as typeof pose.translation,
      }));
      reply({ kind: 'placed', poses });
      return;
    }
    const kernel = await loadKernel(wasmUrl);
    if (data.kind === 'cut') {
      if (data.shape) {
        if (data.targets.length !== 1 || data.allowOpen || data.connector || data.plane.region) {
          throw new Error('Select one closed model for an outline cut.');
        }
        const issue = shapeProblem(data.shape);
        if (issue) throw new Error(issue);
      }
      if (data.plane.region && data.targets.length !== 1) throw new Error('Select one part for a local cut.');
      if (data.connector && (data.targets.length !== 1 || data.allowOpen)) {
        throw new Error('Select one closed model to cut with a connector.');
      }
      if (data.allowOpen && data.targets.length !== 1) {
        throw new Error('Choose one part for an open-mesh cut.');
      }
      const cut = await prepareCutJob(kernel, data);
      reply(cut, cut.results.flatMap(({ pieces }) => pieces));
      return;
    }
    if (data.kind === 'repair') {
      reply({ kind: 'progress', label: data.seal ? 'Checking and sealing local openings…' : 'Checking winding, seams and small boundary loops…' });
      const original = await decode(data.target.source);
      const { mesh, report } = repairMesh(kernel, original, data.seal);
      if (!mesh.indices.length) throw new Error('The mesh has no usable faces after cleanup.');
      if (!Object.values(report).some(Boolean)) {
        throw new Error(data.seal ? 'No sealable openings were found. Try a cut away from the damage, or repair the source in your slicer and reopen it.' :
          'No small repairs were found. Try Seal openings for a wider repair preview.');
      }
      const imported = data.target.source.imported;
      const source: Source = {
        file: stlFile(data.target.name, writeBinaryStl(mesh)), millimetersPerUnit: 1,
        imported: imported && { ...imported, unitsFile: undefined },
        caps: data.target.source.caps,
        openCut: data.target.source.openCut,
      };
      // Decode the proposed STL so the bounds, pivot, and vertex buffers match future jobs.
      const asset = await inspect(kernel, source, await decode(source), 0);
      if (!asset.inspection.problem) delete source.openCut;
      reply({ kind: 'repaired', id: data.target.id, asset, report, seal: Boolean(data.seal) }, [asset]);
      return;
    }
    reply({ kind: 'progress', label: 'Reading model geometry…' });
    const started = performance.now();
    const file = data.kind !== 'sample' ? data.file
      : __SERGEANT_SAMPLE__ && data.model === 'sergeant' ? await sergeantSampleStl() : sampleStl();
    const { parts, notice } = await importModel(file, data.kind === 'sample' ? 1 : data.millimetersPerUnit);
    const assets: MeshAsset[] = [];
    let bytes = 0, readMs = performance.now() - started;
    for (const { source, mesh } of parts) {
      reply({ kind: 'progress', label: 'Checking mesh topology and building previews…' });
      const asset = await inspect(kernel, source, mesh, readMs);
      bytes += assetBytes(asset);
      if (bytes > SCENE_BYTES) throw new Error('The imported parts exceed the scene memory budget.');
      assets.push(asset);
      readMs = 0;
    }
    const replaceId = data.kind === 'open' ? data.replaceId : undefined;
    if (replaceId && assets.length !== 1) throw new Error('Unit correction applies to one STL part.');
    reply({ kind: 'opened', assets, replaceId, notice }, assets);
  } catch (error) {
    if (error instanceof ContourAttachmentError) reply({ kind: 'cut-attached', suggestions: error.suggestions });
    else reply({ kind: 'error', message: messageOf(error) });
  }
};
