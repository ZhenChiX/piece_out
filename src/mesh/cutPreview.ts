import type { ManifoldToplevel } from 'manifold-3d';
import { MeshoptSimplifier } from 'meshoptimizer';
import { cutFace, sourceFaceIds } from './cutFaces.ts';
import { trackedSections } from './cutGuide.ts';
import { createSolid, MeshTopologyError } from './kernel.ts';
import { splitLocal } from './localCut.ts';
import { splitOpenWithPrecisionRetry } from './openCut.ts';
import { planeFrame } from './plane.ts';
import { createDetail } from './preview.ts';
import { repairMesh } from './repair.ts';
import { shapePlanes, splitShape } from './shapeCut.ts';
import type { ParsedStl } from './stl.ts';
import type { Bounds, CapPlane, CutPreview, DrawAsset, IndexedMesh, Plane, ShapeCut, Vec3 } from './types.ts';

export type ScopedDraft = { plane: Plane; shape?: ShapeCut };
const TARGET_TRIANGLES = 32_000;
const MAX_TRIANGLES = 64_000;

/** Compact the worker's draw geometry so each reply owns only the vertices it uses. */
function compact(mesh: IndexedMesh): IndexedMesh {
  const indices = mesh.indices.slice();
  const [remap, count] = MeshoptSimplifier.compactMesh(indices);
  const positions = new Float32Array(count * 3);
  for (let from = 0; from < remap.length; from++) {
    const to = remap[from];
    if (to === 0xffffffff) continue;
    positions.set(mesh.positions.subarray(from * 3, from * 3 + 3), to * 3);
  }
  return { positions, indices };
}

function draw(mesh: IndexedMesh, caps: CapPlane[], bounds?: Bounds): DrawAsset {
  if (!bounds) {
    const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < mesh.positions.length; i += 3) for (let axis = 0; axis < 3; axis++) {
      const value = mesh.positions[i + axis];
      min[axis] = Math.min(min[axis], value);
      max[axis] = Math.max(max[axis], value);
    }
    bounds = { min, max };
  }
  return { inspection: { bounds, triangles: mesh.indices.length / 3, detail: createDetail(mesh, 3, caps) } };
}

/** Prepare once per selected pose. Error-bounded simplification locks open rims
 * and keeps disconnected shells. The full mesh still decides every committed cut. */
export async function prepareCutPreview(kernel: ManifoldToplevel, id: string, input: ParsedStl,
  caps: CapPlane[], allowOpen: boolean): Promise<((draft: ScopedDraft) => CutPreview | undefined) | undefined> {
  await MeshoptSimplifier.ready;
  if (!MeshoptSimplifier.supported) return;
  let mesh = input;
  if (mesh.indices.length > TARGET_TRIANGLES * 3) {
    const [indices] = MeshoptSimplifier.simplify(mesh.indices, mesh.positions, 3, TARGET_TRIANGLES * 3, 0.0015, ['LockBorder']);
    if (indices.length > MAX_TRIANGLES * 3) return;
    mesh = { ...mesh, ...compact({ positions: mesh.positions, indices }) };
  }
  let solid;
  try { solid = createSolid(kernel, mesh, true); }
  catch (error) {
    if (!(error instanceof MeshTopologyError) || !allowOpen) return;
    mesh = repairMesh(kernel, mesh).mesh;
  }
  if (!solid) return ({ plane }) => {
    const cut = splitOpenWithPrecisionRetry(kernel, mesh, plane);
    if (!cut) return;
    const planes = [...caps, { normal: planeFrame(cut.plane).n, offset: cut.plane.offset }];
    const pieces = cut.halves.map((half) => draw(compact(half), planes)) as [DrawAsset, DrawAsset];
    return { plane: cut.plane, results: [{ id, pieces, seam: cut.seam, detached: cut.detached }] };
  };

  // The source handle belongs to this worker until the selection or pose changes.
  const source = solid;
  const originals = sourceFaceIds(source);
  return ({ plane, shape }) => {
    const region = plane.region;
    const local = region && { ...plane, region };
    const cut = local && splitLocal(kernel, source, local, originals, region.snap && trackedSections(mesh, local).matches);
    const halves = cut ? cut.halves : shape && splitShape(kernel, source, shape);
    if (!halves) return;
    try {
      const detached = shape ? 'positive' : cut ? cut.detached : undefined;
      const face = cutFace(halves[detached === 'negative' ? 1 : 0], plane, originals);
      const planes = [...caps, ...(shape ? shapePlanes(shape) : [{ normal: planeFrame(plane).n, offset: plane.offset }])];
      const pieces = halves.map((body) => {
        const mesh = body.getMesh();
        return draw({ positions: mesh.vertProperties, indices: mesh.triVerts }, planes, body.boundingBox());
      }) as [DrawAsset, DrawAsset];
      return { plane, results: [{ id, pieces, seam: face?.seam, detached }] };
    } finally {
      halves.forEach((body) => body.delete());
    }
  };
}
