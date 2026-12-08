import type { Bounds, IndexedMesh, Vec3 } from './types.ts';

const HEADER_BYTES = 84;
const FACET_BYTES = 50;
export const MAX_OUTPUT_TRIANGLES = 5_000_000;
export const LARGE_STL_BYTES = 100_000_000;

/** Each binary facet occupies 50 bytes after the fixed 84-byte header. */
export function stlBytes(triangles: number): number {
  return HEADER_BYTES + triangles * FACET_BYTES;
}

export const MAX_COORDINATE_MM = 1_000_000;

/**
 * Index exact float32 positions after unit conversion. Open addressing avoids storing
 * a JS string for each vertex of a dense triangle soup. Coincident vertices are welded
 * without moving them. Near-coincident vertices remain separate.
 */
export class VertexIndex {
  private values = new Float32Array(3072);
  private words = new Uint32Array(this.values.buffer);
  private table = new Uint32Array(2048);
  private scratch = new Float32Array(3);
  private scratchWords = new Uint32Array(this.scratch.buffer);
  private count = 0;

  /** Return the existing or newly allocated zero-based index for one position. */
  add(x: number, y: number, z: number): number {
    // Canonicalize signed zero so the exact hash agrees with geometric equality.
    this.scratch[0] = x || 0;
    this.scratch[1] = y || 0;
    this.scratch[2] = z || 0;
    if ((this.count + 1) * 4 >= this.table.length * 3) this.growTable();

    const [a, b, c] = this.scratchWords;
    let slot = this.hash(a, b, c);
    while (this.table[slot]) {
      const index = this.table[slot] - 1;
      const offset = index * 3;
      if (this.words[offset] === a && this.words[offset + 1] === b && this.words[offset + 2] === c) return index;
      slot = (slot + 1) & (this.table.length - 1);
    }

    const offset = this.count * 3;
    if (offset === this.values.length) {
      const grown = new Float32Array(this.values.length * 2);
      grown.set(this.values);
      this.values = grown;
      this.words = new Uint32Array(grown.buffer);
    }
    this.words[offset] = a;
    this.words[offset + 1] = b;
    this.words[offset + 2] = c;
    this.table[slot] = ++this.count;
    return this.count - 1;
  }

  /** A view over only the initialized coordinates, suitable for kernel upload. */
  positions(): Float32Array {
    return this.values.subarray(0, this.count * 3);
  }

  /** Mix the full bit patterns before selecting a power-of-two table slot. */
  private hash(x: number, y: number, z: number): number {
    let hash = Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77) ^ Math.imul(z, 0xc2b2ae3d);
    hash = Math.imul(hash ^ (hash >>> 16), 0x7feb352d);
    return (hash ^ (hash >>> 15)) & (this.table.length - 1);
  }

  /** Reinsert assigned indices when increasing capacity. Geometry order stays stable. */
  private growTable(): void {
    this.table = new Uint32Array(this.table.length * 2);
    for (let index = 0; index < this.count; index++) {
      const offset = index * 3;
      let slot = this.hash(this.words[offset], this.words[offset + 1], this.words[offset + 2]);
      while (this.table[slot]) slot = (slot + 1) & (this.table.length - 1);
      this.table[slot] = index + 1;
    }
  }
}

export type ParsedStl = IndexedMesh & { bounds: Bounds; degenerate: boolean; zeroArea?: number };

/**
 * Decode fixed-width binary STL records, discard advisory facet normals and attributes,
 * and keep the original winding. Bounds and degeneracy are measured after conversion.
 */
export function readBinaryStl(bytes: ArrayBuffer, millimetersPerUnit: number): ParsedStl {
  checkScale(millimetersPerUnit);
  if (bytes.byteLength < HEADER_BYTES) throw new Error('The file is too short for a binary STL header.');
  const view = new DataView(bytes);
  const triangles = view.getUint32(80, true);
  if (!triangles || stlBytes(triangles) !== bytes.byteLength) {
    throw new Error('Expected a nonempty binary STL with a complete triangle table.');
  }
  const indices = new Uint32Array(triangles * 3);
  const vertices = new VertexIndex();
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  const coordinates = new Float32Array(9);
  let zeroArea = 0;

  for (let triangle = 0; triangle < triangles; triangle++) {
    const start = HEADER_BYTES + triangle * FACET_BYTES + 12;
    for (let corner = 0; corner < 3; corner++) {
      const offset = corner * 3;
      for (let axis = 0; axis < 3; axis++) {
        const value = millimeterCoordinate(view.getFloat32(start + (offset + axis) * 4, true) * millimetersPerUnit);
        coordinates[offset + axis] = value;
        if (value < min[axis]) min[axis] = value;
        if (value > max[axis]) max[axis] = value;
      }
      indices[triangle * 3 + corner] = vertices.add(coordinates[offset], coordinates[offset + 1], coordinates[offset + 2]);
    }
    const [nx, ny, nz] = facetNormal(coordinates, 0, 3, 6);
    if (nx === 0 && ny === 0 && nz === 0) zeroArea++;
  }

  return { positions: vertices.positions(), indices, bounds: { min, max }, degenerate: zeroArea > 0, zeroArea };
}

/** Mirror the lossless millimeter STL round trip for float32 kernel output.
 * Weld each referenced vertex once and retain every output facet and its winding. */
export function weldStlOutput({ positions, indices }: IndexedMesh, stride: number) {
  const vertices = new VertexIndex();
  const remap = new Uint32Array(positions.length / stride);
  const triangles = new Uint32Array(indices.length);
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  let zeroArea = 0, referenced = 0, volumeTimesSix = 0;
  const [originX, originY, originZ] = positions.subarray(indices[0] * stride, indices[0] * stride + 3);
  for (let i = 0; i < indices.length; i += 3) {
    for (let corner = i; corner < i + 3; corner++) {
      const id = indices[corner];
      if (!remap[id]) {
        const start = id * stride;
        const x = millimeterCoordinate(positions[start]);
        const y = millimeterCoordinate(positions[start + 1]);
        const z = millimeterCoordinate(positions[start + 2]);
        min[0] = Math.min(min[0], x); max[0] = Math.max(max[0], x);
        min[1] = Math.min(min[1], y); max[1] = Math.max(max[1], y);
        min[2] = Math.min(min[2], z); max[2] = Math.max(max[2], z);
        remap[id] = vertices.add(x, y, z) + 1;
        referenced++;
      }
      triangles[corner] = remap[id] - 1;
    }
    const a = indices[i] * stride;
    const [nx, ny, nz] = facetNormal(positions, a, indices[i + 1] * stride, indices[i + 2] * stride);
    if (nx === 0 && ny === 0 && nz === 0) zeroArea++;
    volumeTimesSix += nx * (positions[a] - originX) + ny * (positions[a + 1] - originY) + nz * (positions[a + 2] - originZ);
  }
  const coordinates = vertices.positions();
  const mesh: ParsedStl = { positions: coordinates, indices: triangles, bounds: { min, max }, degenerate: zeroArea > 0, zeroArea };
  return { mesh, mergedVertices: referenced - coordinates.length / 3, volume: volumeTimesSix / 6 };
}

/** Reject invalid units before multiplying source coordinates. */
export function checkScale(scale: number): void {
  if (!Number.isFinite(scale) || scale <= 0) throw new Error('Enter a positive unit conversion.');
}

/** All editable geometry uses the same finite float32 millimeter coordinates as STL. */
export function millimeterCoordinate(value: number): number {
  const rounded = Math.fround(value);
  if (!Number.isFinite(rounded) || Math.abs(rounded) > MAX_COORDINATE_MM) {
    throw new Error('A coordinate is non-finite or exceeds the millimeter limit.');
  }
  return rounded || 0;
}

/** Return the unnormalized outward vector of a triangle from its winding. */
export function facetNormal(positions: Float32Array, a: number, b: number, c: number): Vec3 {
  const ux = positions[b] - positions[a];
  const uy = positions[b + 1] - positions[a + 1];
  const uz = positions[b + 2] - positions[a + 2];
  const vx = positions[c] - positions[a];
  const vy = positions[c + 1] - positions[a + 1];
  const vz = positions[c + 2] - positions[a + 2];
  return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
}

/** Serialize an indexed solid to binary STL. Offsets permit interleaved kernel properties. */
export function writeBinaryStl(mesh: IndexedMesh, stride = 3): ArrayBuffer {
  const triangles = mesh.indices.length / 3;
  if (!triangles || triangles > 0xffffffff) {
    throw new Error('The piece is empty or exceeds the binary STL format limit.');
  }
  const bytes = new ArrayBuffer(stlBytes(triangles));
  const view = new DataView(bytes);
  new Uint8Array(bytes).set(new TextEncoder().encode('Piece Out | binary STL | millimeters'));
  view.setUint32(80, triangles, true);
  for (let triangle = 0; triangle < triangles; triangle++) {
    const a = mesh.indices[triangle * 3] * stride;
    const b = mesh.indices[triangle * 3 + 1] * stride;
    const c = mesh.indices[triangle * 3 + 2] * stride;
    const [nx, ny, nz] = facetNormal(mesh.positions, a, b, c);
    const length = Math.hypot(nx, ny, nz) || 1;
    const facet = HEADER_BYTES + triangle * FACET_BYTES;
    view.setFloat32(facet, nx / length, true);
    view.setFloat32(facet + 4, ny / length, true);
    view.setFloat32(facet + 8, nz / length, true);
    for (let axis = 0; axis < 3; axis++) {
      view.setFloat32(facet + 12 + axis * 4, mesh.positions[a + axis], true);
      view.setFloat32(facet + 24 + axis * 4, mesh.positions[b + axis], true);
      view.setFloat32(facet + 36 + axis * 4, mesh.positions[c + axis], true);
    }
    // The final two attribute bytes are already zero.
  }
  return bytes;
}
