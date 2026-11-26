import { MeshoptSimplifier } from 'meshoptimizer';
import type { Detail, IndexedMesh, Preview } from './types.ts';

const PREVIEW_TRIANGLES = 24_000;

/**
 * Build transferable display geometry within the viewport's triangle budget.
 * Dense meshes use a simplified surface or a bounded point sample if simplification
 * cannot preserve a useful surface within budget. The authoritative mesh is untouched.
 */
export async function createPreview(mesh: IndexedMesh, stride = 3): Promise<Preview> {
  await MeshoptSimplifier.ready;
  const limit = PREVIEW_TRIANGLES * 3;
  let indices = mesh.indices;
  if (indices.length > limit && MeshoptSimplifier.supported) {
    // The JS wrapper takes a float count per vertex and converts it to bytes for WASM.
    [indices] = MeshoptSimplifier.simplifySloppy(indices, mesh.positions, stride, null, limit, 0.02);
  }
  if (!indices.length || indices.length > limit) {
    const count = Math.min(PREVIEW_TRIANGLES, mesh.positions.length / stride);
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const start = Math.floor(i * (mesh.positions.length / stride) / count) * stride;
      positions.set(mesh.positions.subarray(start, start + 3), i * 3);
    }
    return { positions, indices: new Uint32Array(), mode: 'points' };
  }

  // Compact even a small surface so we only transfer referenced vertices and own the buffers.
  const remap = new Map<number, number>();
  const positions = new Float32Array(indices.length * 3);
  const compactIndices = new Uint32Array(indices.length);
  for (let i = 0; i < indices.length; i++) {
    const original = indices[i];
    let compact = remap.get(original);
    if (compact === undefined) {
      compact = remap.size;
      remap.set(original, compact);
      const start = original * stride;
      positions.set(mesh.positions.subarray(start, start + 3), compact * 3);
    }
    compactIndices[i] = compact;
  }
  return { positions: positions.slice(0, remap.size * 3), indices: compactIndices, mode: 'surface' };
}

/** Retain every vertex/index and calculate area-weighted shading normals in the worker. */
export function createDetail(mesh: IndexedMesh, stride = 3): Detail {
  let positions = mesh.positions;
  if (stride !== 3) {
    positions = new Float32Array(mesh.positions.length / stride * 3);
    for (let i = 0; i < positions.length / 3; i++) {
      positions.set(mesh.positions.subarray(i * stride, i * stride + 3), i * 3);
    }
  }
  const normals = new Float32Array(positions.length);
  const indices = mesh.indices;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    normals[a] += nx; normals[a + 1] += ny; normals[a + 2] += nz;
    normals[b] += nx; normals[b + 1] += ny; normals[b + 2] += nz;
    normals[c] += nx; normals[c + 1] += ny; normals[c + 2] += nz;
  }
  for (let i = 0; i < normals.length; i += 3) {
    const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
    if (length === 0) continue;
    normals[i] /= length;
    normals[i + 1] /= length;
    normals[i + 2] /= length;
  }
  return { positions, indices, normals };
}
