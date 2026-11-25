import { MeshoptSimplifier } from 'meshoptimizer';
import type { IndexedMesh, Preview } from './types.ts';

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
