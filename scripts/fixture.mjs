import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Generate binary STL without external assets. Six square face grids contribute
 * 12 * divisions² triangles. Projection to a sphere keeps dense faces curved.
 * Values are written as little-endian float32 in the caller's selected STL units.
 */
export function makeFixture({
  divisions = 1, curved = false, size = 40, units = 1, omitLast = false, reverse = false,
} = {}) {
  if (!Number.isSafeInteger(divisions) || divisions < 1 || divisions > 516) {
    throw new Error('Divisions must be an integer from 1 through 516.');
  }
  const triangles = 12 * divisions ** 2 - Number(omitLast);
  const bytes = Buffer.alloc(84 + triangles * 50);
  bytes.write('Piece Out synthetic fixture');
  bytes.writeUInt32LE(triangles, 80);
  let triangle = 0;

  /** Write one directed triangle. Importers reconstruct the optional zero normal. */
  function facet(points, a, b, c) {
    if (triangle === triangles) return;
    const offset = 84 + triangle++ * 50 + 12;
    for (const [corner, index] of (reverse ? [a, c, b] : [a, b, c]).entries()) {
      for (let axis = 0; axis < 3; axis++) {
        bytes.writeFloatLE(points[index * 3 + axis], offset + (corner * 3 + axis) * 4);
      }
    }
  }

  const row = divisions + 1;
  const points = new Float32Array(row ** 2 * 3);
  const coordinates = new Int32Array(3);
  for (let axis = 0; axis < 3; axis++) {
    const u = (axis + 1) % 3;
    const v = (axis + 2) % 3;
    for (const sign of [-1, 1]) {
      coordinates[axis] = divisions * sign;
      for (let j = 0; j <= divisions; j++) {
        coordinates[v] = (j * 2 - divisions) * sign;
        for (let i = 0; i <= divisions; i++) {
          coordinates[u] = i * 2 - divisions;
          const length = curved ? Math.hypot(...coordinates) : divisions;
          const scale = size / (2 * length * units);
          const offset = (j * row + i) * 3;
          for (let index = 0; index < 3; index++) points[offset + index] = coordinates[index] * scale;
        }
      }
      for (let j = 0; j < divisions; j++) {
        for (let i = 0; i < divisions; i++) {
          const a = j * row + i;
          facet(points, a, a + 1, a + row + 1);
          facet(points, a, a + row + 1, a + row);
        }
      }
    }
  }
  return bytes;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const variants = {
    cube: {},
    open: { omitLast: true },
    '2m': { divisions: 408, curved: true },
    '3m': { divisions: 499, curved: true },
  };
  const kind = process.argv[2] ?? 'cube';
  if (!Object.hasOwn(variants, kind)) throw new Error('Usage: npm run fixture -- cube|open|2m|3m [file.stl]');
  const output = resolve(process.argv[3] ?? `fixtures/${kind}.stl`);
  await mkdir(dirname(output), { recursive: true });
  const bytes = makeFixture(variants[kind]);
  await writeFile(output, bytes);
  console.log(`Wrote ${bytes.readUInt32LE(80).toLocaleString('en-US')} triangles to ${output}`);
}

/** Replace one cube facet with a split edge and a zero-area bridge.
 * Dropping the bridge leaves a three-edge T-junction, matching the reported topology counts. */
export function makeStitchFixture(options) {
  const original = makeFixture(options);
  const first = [0, 1, 2].map((i) => [0, 1, 2].map((axis) => original.readFloatLE(96 + i * 12 + axis * 4)));
  const [a, b, c] = first;
  const midpoint = a.map((value, i) => (value + b[i]) / 2);
  const output = Buffer.alloc(original.length + 100);
  original.copy(output, 0, 0, 84);
  output.writeUInt32LE(original.readUInt32LE(80) + 2, 80);
  original.copy(output, 84, 84 + 50);
  const replacement = [[a, midpoint, c], [midpoint, b, c], [a, b, midpoint]];
  for (const [index, vertices] of replacement.entries()) {
    const offset = original.length - 50 + index * 50 + 12;
    for (const [corner, vertex] of vertices.entries()) {
      for (const [axis, value] of vertex.entries()) output.writeFloatLE(value, offset + corner * 12 + axis * 4);
    }
  }
  return output;
}
