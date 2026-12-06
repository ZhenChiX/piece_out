import { overhangThreshold } from './overhang.ts';
import { facetNormal } from './stl.ts';
import type { IndexedMesh, Vec3 } from './types.ts';

export function checkSupportPlate(mesh: IndexedMesh): void {
  for (let i = 2; i < mesh.positions.length; i += 3) {
    if (mesh.positions[i] < -0.001) throw new Error('Drop the part to the plate before generating supports.');
  }
}

export const MAX_SUPPORT_CONTACTS = 384;

/** A wide underside gets a coarser sampling pitch when its requested grid exceeds the routing budget. */
export function supportContacts(mesh: IndexedMesh, angle: number, pitch: number, gap: number) {
  const cutoff = overhangThreshold(angle);
  let spacing = pitch;
  while (true) {
    const contacts = sampleContacts(mesh, cutoff, spacing, gap);
    if (contacts) return { contacts, spacing };
    spacing *= 1.5;
  }
}

/** Sample the same grid on sparse and dense tessellations. A fallback on the actual triangle
 * preserves narrow details between grid centers. Null asks the caller to coarsen the pitch. */
function sampleContacts({ positions, indices }: IndexedMesh, cutoff: number, pitch: number, gap: number): Vec3[] | null {
  const samples = new Map<string, { point: Vec3; error: number }>();
  const floor = gap + 0.001;
  function keep(x: number, y: number, z: number) {
    const col = Math.floor(x / pitch), row = Math.floor(y / pitch);
    const key = col + ',' + row + ',' + Math.floor(z / pitch);
    const error = (x - (col + 0.5) * pitch) ** 2 + (y - (row + 0.5) * pitch) ** 2;
    const old = samples.get(key);
    if (!old || error < old.error || (error === old.error && z < old.point[2])) samples.set(key, { point: [x, y, z], error });
  }
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    const az = positions[a + 2], bz = positions[b + 2], cz = positions[c + 2];
    const top = Math.max(az, bz, cz);
    if (top <= floor) continue;
    const normal = facetNormal(positions, a, b, c);
    if (!(normal[2] < cutoff * Math.hypot(...normal))) continue;
    const ax = positions[a], ay = positions[a + 1], bx = positions[b], by = positions[b + 1];
    const cx = positions[c], cy = positions[c + 1];
    const firstRow = Math.ceil(Math.min(ay, by, cy) / pitch - 0.5);
    const lastRow = Math.floor(Math.max(ay, by, cy) / pitch - 0.5);
    const firstCol = Math.ceil(Math.min(ax, bx, cx) / pitch - 0.5);
    const lastCol = Math.floor(Math.max(ax, bx, cx) / pitch - 0.5);
    let sampled = false;
    if (lastRow - firstRow > 4096 && lastCol >= firstCol) return null;
    for (let row = firstRow; row <= lastRow && firstCol <= lastCol; row++) {
      const y = (row + 0.5) * pitch;
      // Intersect this row with the triangle before walking columns, including for long slivers.
      const xs = [];
      if (y >= Math.min(ay, by) && y <= Math.max(ay, by) && ay !== by) xs.push(ax + (bx - ax) * (y - ay) / (by - ay));
      if (y >= Math.min(by, cy) && y <= Math.max(by, cy) && by !== cy) xs.push(bx + (cx - bx) * (y - by) / (cy - by));
      if (y >= Math.min(cy, ay) && y <= Math.max(cy, ay) && cy !== ay) xs.push(cx + (ax - cx) * (y - cy) / (ay - cy));
      if (!xs.length) continue;
      const left = Math.ceil(Math.min(...xs) / pitch - 0.50000001);
      const right = Math.floor(Math.max(...xs) / pitch - 0.49999999);
      if (right - left > 4096) return null;
      for (let col = left; col <= right; col++) {
        const x = (col + 0.5) * pitch;
        const z = az - (normal[0] * (x - ax) + normal[1] * (y - ay)) / normal[2];
        if (z <= floor) continue;
        keep(x, y, z);
        if (samples.size > MAX_SUPPORT_CONTACTS) return null;
        sampled = true;
      }
    }
    if (!sampled) {
      const z = (az + bz + cz) / 3;
      const t = z > floor ? 0 : (floor + top - 2 * z) / (2 * (top - z));
      const x = (ax + bx + cx) / 3, y = (ay + by + cy) / 3;
      const tx = az === top ? ax : bz === top ? bx : cx;
      const ty = az === top ? ay : bz === top ? by : cy;
      keep(x + (tx - x) * t, y + (ty - y) * t, z + (top - z) * t);
      if (samples.size > MAX_SUPPORT_CONTACTS) return null;
    }
  }
  // Prefer lower surfaces in one column. A nearby upper surface may have no plate route.
  return [...samples.values()].map(({ point }) => point).sort((a, b) => a[2] - b[2] || a[0] - b[0] || a[1] - b[1]);
}
