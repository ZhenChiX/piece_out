import type { MeshAsset } from './types.ts';

export const MAX_MODEL_FILE_BYTES = 300_000_000;
export const MODEL_FILE_LIMIT = MAX_MODEL_FILE_BYTES / 1_000_000 + ' MB';

export const SCENE_BYTES = 512 * 1024 ** 2;
// Keep at least one undoable edit when one full-size scene replaces another.
export const HISTORY_BYTES = 2 * SCENE_BYTES;
export const HISTORY_STEPS = 15;

/** Estimate retained file and display buffers. GPU and temporary worker allocations are separate. */
export function assetBytes({ source, inspection: { preview, detail } }: MeshAsset): number {
  const buffers = new Set([preview.positions.buffer, preview.indices.buffer, detail.positions.buffer,
    detail.indices.buffer, detail.normals.buffer]);
  const original = source.imported?.unitsFile;
  const fileBytes = source.file.size + (original && original !== source.file ? original.size : 0);
  return fileBytes + [...buffers].reduce((sum, buffer) => sum + buffer.byteLength, 0);
}
