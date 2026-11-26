import type { MeshAsset } from './types.ts';

export const SCENE_BYTES = 512 * 1024 ** 2;
export const HISTORY_BYTES = 768 * 1024 ** 2;
export const HISTORY_STEPS = 15;

/** Estimate retained file and display buffers. GPU and temporary worker allocations are separate. */
export function assetBytes({ source, inspection: { preview, detail } }: MeshAsset): number {
  const buffers = new Set([preview.positions.buffer, preview.indices.buffer, detail.positions.buffer,
    detail.indices.buffer, detail.normals.buffer]);
  return source.file.size + [...buffers].reduce((sum, buffer) => sum + buffer.byteLength, 0);
}
