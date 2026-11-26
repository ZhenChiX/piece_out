import assert from 'node:assert/strict';

/**
 * Independently inspect serialized bytes. Check exact directed edge incidence
 * on small fixtures. Large runs measure bounds, signed volume, and cap facets
 * without building a multi-million-entry JavaScript edge map.
 */
export function inspectStl(bytes, { axis = 0, normal, offset = 5, topology = true } = {}) {
  const triangles = bytes.readUInt32LE(80);
  assert.equal(bytes.length, 84 + triangles * 50);
  const edges = topology ? new Map() : null;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const vertices = Array.from({ length: 3 }, () => [0, 0, 0]);
  let volume = 0;
  let capFacets = 0;
  let minDistance = Infinity, maxDistance = -Infinity;
  let degenerateFacets = 0;

  for (let facet = 0; facet < triangles; facet++) {
    for (let corner = 0; corner < 3; corner++) {
      for (let i = 0; i < 3; i++) {
        const value = bytes.readFloatLE(84 + facet * 50 + 12 + (corner * 3 + i) * 4);
        assert.ok(Number.isFinite(value));
        vertices[corner][i] = value;
        min[i] = Math.min(min[i], value);
        max[i] = Math.max(max[i], value);
      }
    }
    const [a, b, c] = vertices;
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    volume += (a[0] * nx + a[1] * ny + a[2] * nz) / 6;
    if (nx === 0 && ny === 0 && nz === 0) degenerateFacets++;
    let onPlane = true;
    for (const point of vertices) {
      const distance = (normal ? normal[0] * point[0] + normal[1] * point[1] + normal[2] * point[2] : point[axis]) - offset;
      minDistance = Math.min(minDistance, distance);
      maxDistance = Math.max(maxDistance, distance);
      if (Math.abs(distance) >= 1e-5) onPlane = false;
    }
    if (onPlane) capFacets++;

    if (edges) {
      const keys = vertices.map((vertex) => vertex.join(','));
      for (let i = 0; i < 3; i++) {
        const from = keys[i];
        const to = keys[(i + 1) % 3];
        assert.notEqual(from, to, 'triangle has a collapsed edge');
        const edge = from < to ? `${from}|${to}` : `${to}|${from}`;
        const count = edges.get(edge) ?? { uses: 0, winding: 0 };
        count.uses++;
        count.winding += from < to ? 1 : -1;
        edges.set(edge, count);
      }
    }
  }
  if (edges) for (const count of edges.values()) assert.deepEqual(count, { uses: 2, winding: 0 });
  return { triangles, volume, min, max, capFacets, degenerateFacets, minDistance, maxDistance };
}
