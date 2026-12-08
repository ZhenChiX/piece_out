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
  power = 2, stretch = [1, 1, 1], center = [0, 0, 0],
} = {}) {
  if (!Number.isSafeInteger(divisions) || divisions < 1 || divisions > 707) {
    throw new Error('Divisions must be an integer from 1 through 707.');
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
          const length = !curved ? divisions : power === 2 ? Math.hypot(...coordinates) :
            (Math.abs(coordinates[0]) ** power + Math.abs(coordinates[1]) ** power + Math.abs(coordinates[2]) ** power) ** (1 / power);
          const scale = size / (2 * length * units);
          const offset = (j * row + i) * 3;
          for (let index = 0; index < 3; index++) {
            points[offset + index] = coordinates[index] * scale * stretch[index] + center[index] / units;
          }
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

/** Five distinct full-resolution binary STLs near 300,000,000 bytes. */
export const largeCases = {
  '300-sphere': [{ divisions: 707, curved: true }],
  '300-box': [{ divisions: 707 }],
  '300-ellipsoid': [{ divisions: 707, curved: true, stretch: [1.4, 0.68, 1.1] }],
  '300-rounded': [{ divisions: 707, curved: true, power: 4, stretch: [0.75, 1.3, 1] }],
  '300-shells': [
    { divisions: 499, curved: true, center: [-24, 0, 0] },
    { divisions: 499, curved: true, center: [24, 0, 0], stretch: [0.75, 1.15, 1] },
  ],
};

/** Combine independent shells under one binary header. */
function makeLargeCase(options) {
  const [first, ...others] = options.map(makeFixture);
  if (others.length === 0) return first;
  const file = Buffer.concat([first, ...others.map((piece) => piece.subarray(84))]);
  file.writeUInt32LE((file.length - 84) / 50, 80);
  return file;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const variants = {
    cube: {},
    open: { omitLast: true },
    '2m': { divisions: 408, curved: true },
    '3m': { divisions: 499, curved: true },
  };
  const kind = process.argv[2] ?? 'cube';
  if (kind === '300mb') {
    await mkdir('fixtures', { recursive: true });
    for (const [name, options] of Object.entries(largeCases)) {
      const bytes = makeLargeCase(options);
      await writeFile(`fixtures/${name}.stl`, bytes);
      console.log(`Wrote ${name}.stl · ${bytes.length.toLocaleString('en-US')} bytes`);
    }
  } else {
    if (!Object.hasOwn(variants, kind)) throw new Error('Usage: npm run fixture -- cube|open|2m|3m [file.stl], or npm run fixture -- 300mb');
    const output = resolve(process.argv[3] ?? `fixtures/${kind}.stl`);
    await mkdir(dirname(output), { recursive: true });
    const bytes = makeFixture(variants[kind]);
    await writeFile(output, bytes);
    console.log(`Wrote ${bytes.readUInt32LE(80).toLocaleString('en-US')} triangles to ${output}`);
  }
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

/** A two-prong solid. Add a bridge above Z = 6 to require both seams, or leave a far-prong opening. */
export function makeProngsFixture(open = false, bridge = false) {
  const coordinates = [[0, 2, 6, 14, 18, 20], [0, 1, 7, 8], bridge ? [0, 4, 13, 15] : [0, 4, 14]];
  const cells = [];
  for (let x = 0; x < 5; x++) for (let y = 0; y < 3; y++) cells.push([x, y, 0]);
  cells.push([1, 1, 1], [3, 1, 1]);
  if (bridge) cells.push([1, 1, 2], [2, 1, 2], [3, 1, 2]);
  return cellMesh(coordinates, cells, (cell, axis, sign, triangle) =>
    open && cell[0] === 3 && cell[2] === 1 && sign > 0 && axis === triangle);
}

/** Three crossings at Z = 6. The middle seam separates two pieces that each wrap across the plane. */
export function makeReturningBranchesFixture() {
  return cellMesh([[0, 4, 10, 14, 20, 24], [0, 6], [0, 3, 13, 16]], [
    [0, 0, 0], [1, 0, 0], [2, 0, 0], [4, 0, 0],
    [0, 0, 1], [2, 0, 1], [4, 0, 1],
    [2, 0, 2], [3, 0, 2], [4, 0, 2],
  ]);
}

/** A torso with two hanging arms. Z = 8 crosses all three, but the arms join the torso only above it. */
export function makeWaistFixture() {
  const cells = [];
  for (let z = 0; z < 5; z++) cells.push([2, 0, z]);
  for (const x of [0, 4]) for (let z = 1; z < 5; z++) cells.push([x, 0, z]);
  cells.push([1, 0, 4], [3, 0, 4]);
  return cellMesh([[-14, -10, -5, 5, 10, 14], [-3, 3], [0, 3, 5, 10, 14, 18]], cells);
}

/** Two tips on opposite sides of Z = 6. The right stem reconnects their main body
 * outside the rectangle enclosing the two tip seams. */
export function makeOpposingTipsFixture(open = false) {
  const cells = [[3, 0, 3]];
  for (let z = 0; z < 4; z++) {
    cells.push([4, 0, z]);
    if (z < 3) cells.push([0, 0, z]);
    if (z >= 2) cells.push([2, 0, z]);
  }
  for (let x = 0; x < 5; x++) cells.push([x, 1, 0]);
  return cellMesh([[0, 4, 10, 14, 20, 24], [0, 6, 10], [0, 2.5, 3, 13, 16]], cells,
    ([x, y, z], axis, sign, triangle) => open && x === 4 && y === 0 && z === 3 && axis === 0 && sign > 0 && triangle === 0);
}

function cellMesh(coordinates, cells, omitted = () => false) {
  const occupied = new Set(cells.map((cell) => cell.join(',')));
  const faces = [];
  for (const cell of cells) for (let axis = 0; axis < 3; axis++) for (const sign of [-1, 1]) {
    const neighbor = cell.slice();
    neighbor[axis] += sign;
    if (occupied.has(neighbor.join(','))) continue;
    const u = (axis + 1) % 3, v = (axis + 2) % 3;
    const corners = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([i, j]) => {
      const vertex = [];
      vertex[axis] = coordinates[axis][cell[axis] + Number(sign > 0)];
      vertex[u] = coordinates[u][cell[u] + i];
      vertex[v] = coordinates[v][cell[v] + j];
      return vertex;
    });
    for (const [triangle, face] of [[0, [0, 1, 2]], [1, [0, 2, 3]]]) {
      if (omitted(cell, axis, sign, triangle)) continue;
      faces.push((sign < 0 ? face.slice().reverse() : face).map((i) => corners[i]));
    }
  }
  const bytes = Buffer.alloc(84 + faces.length * 50);
  bytes.writeUInt32LE(faces.length, 80);
  for (const [i, face] of faces.entries()) for (const [j, value] of face.flat().entries()) {
    bytes.writeFloatLE(value, 96 + i * 50 + j * 4);
  }
  return bytes;
}

export function makeOpenProngsFixture() { return makeProngsFixture(true); }
