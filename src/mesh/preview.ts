import { MeshoptSimplifier } from 'meshoptimizer';
import type { CapPlane, Detail, IndexedMesh, Preview } from './types.ts';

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

/** Identify a flat cap by both its face direction and its three world-space vertices.
 * Signed tags distinguish the outward normals on two sides of the same plane. */
function capTag(caps: CapPlane[], p: Float32Array, a: number, b: number, c: number,
  nx: number, ny: number, nz: number, lengthSquared: number): number {
  for (let i = 0; i < caps.length; i++) {
    const { normal: [x, y, z], offset } = caps[i];
    const alignment = nx * x + ny * y + nz * z;
    if (alignment * alignment < 0.98 * lengthSquared) continue;
    // The worker serializes float32 XYZ. Scale the plane-distance tolerance to those coordinates.
    const onPlane = (k: number) => {
      const dx = p[k] * x, dy = p[k + 1] * y, dz = p[k + 2] * z;
      return Math.abs(dx + dy + dz - offset) <= 1e-7 + (Math.abs(dx) + Math.abs(dy) + Math.abs(dz)) * 2e-7;
    };
    if (onPlane(a) && onPlane(b) && onPlane(c)) return alignment > 0 ? i + 1 : -i - 1;
  }
  return 0;
}

/** Build read-only display buffers from all facets. Stride counts float properties per vertex.
 * Split display vertices at creases and on cap planes given in asset millimeters. If supplied,
 * usedCaps receives the indices of surviving planes. The input positions and indices stay immutable. */
export function createDetail(mesh: IndexedMesh, stride = 3, caps: CapPlane[] = [], usedCaps?: Set<number>): Detail {
  let positions = mesh.positions;
  if (stride !== 3) {
    positions = new Float32Array(mesh.positions.length / stride * 3);
    for (let i = 0; i < positions.length / 3; i++) {
      positions.set(mesh.positions.subarray(i * stride, i * stride + 3), i * 3);
    }
  }
  let normals = new Float32Array(positions.length);
  let indices = mesh.indices;
  let vertices = positions.length / 3;
  let groups = caps.length ? new Int32Array(vertices) : null;
  // Most organic meshes share one normal per vertex. Allocate smoothing groups only at a crease.
  let next: Uint32Array | undefined;
  /** Extend the smoothing-group chain of an original vertex without touching its source position. */
  function splitVertex(source: number, previous: number): number {
    if (indices === mesh.indices) indices = indices.slice();
    if (vertices * 3 === positions.length) {
      const grown = Math.max(vertices + 32, Math.ceil(vertices * 1.25));
      // A sparse indexed mesh may retain unused vertices in addition to its referenced corners.
      const capacity = vertices < indices.length ? Math.min(indices.length, grown) : grown;
      const coords = new Float32Array(capacity * 3), sums = new Float32Array(capacity * 3);
      coords.set(positions);
      sums.set(normals);
      const links = new Uint32Array(capacity);
      if (next) links.set(next);
      positions = coords;
      normals = sums;
      next = links;
      if (groups) {
        const expanded = new Int32Array(capacity);
        expanded.set(groups);
        groups = expanded;
      }
    }
    const index = vertices++;
    positions.copyWithin(index * 3, source * 3, source * 3 + 3);
    next![previous] = index;
    return index;
  }
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const lengthSquared = nx * nx + ny * ny + nz * nz;
    if (!lengthSquared) continue;
    const tag = caps.length ? capTag(caps, positions, a, b, c, nx, ny, nz, lengthSquared) : 0;
    const capIndex = Math.abs(tag) - 1;
    if (tag) usedCaps?.add(capIndex);
    for (let j = i; j < i + 3; j++) {
      const original = indices[j];
      let index = original;
      while (true) {
        const x = normals[3 * index], y = normals[3 * index + 1], z = normals[3 * index + 2];
        const alignment = x * nx + y * ny + z * nz;
        // cos(45°) squared is 0.5. The area-weighted sum need not be normalized here.
        if (x === 0 && y === 0 && z === 0) break;
        if (!groups || groups[index] === tag) {
          if (tag || alignment >= 0 && alignment * alignment >= 0.5 * lengthSquared * (x * x + y * y + z * z)) break;
        }
        const sibling = next?.[index];
        if (!sibling) { index = splitVertex(original, index); break; }
        index = sibling;
      }
      if (index !== original) indices[j] = index;
      if (groups) groups[index] = tag;
      if (tag) {
        const direction = Math.sign(tag), { normal } = caps[capIndex];
        for (let axis = 0; axis < 3; axis++) normals[3 * index + axis] = direction * normal[axis];
      } else {
        normals[3 * index] += nx; normals[3 * index + 1] += ny; normals[3 * index + 2] += nz;
      }
    }
  }
  if (next) {
    positions = positions.slice(0, vertices * 3);
    normals = normals.slice(0, vertices * 3);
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
