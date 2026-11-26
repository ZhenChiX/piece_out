import { Earcut } from 'three/src/extras/Earcut.js';
import { MAX_MODEL_FILE_BYTES } from './budget.ts';
import { decimal, modelLines } from './asciiStl.ts';
import { indexMesh, MeshValues } from './meshData.ts';
import { checkScale, MAX_INPUT_TRIANGLES, MAX_OUTPUT_TRIANGLES, millimeterCoordinate } from './stl.ts';
import type { ParsedStl } from './stl.ts';
import type { NamedMesh } from './threeMf.ts';

const MAX_FACE_CORNERS = 4096;
const MAX_OBJ_PARTS = 512;

/** Project a planar polygon into 2D for triangulation. Keep the face's source winding. */
function triangulate(positions: Float64Array, face: number[], indices: MeshValues<Uint32Array>): void {
  const origin = face[0] * 3;
  const points = face.map((vertex) => [0, 1, 2].map((axis) => positions[vertex * 3 + axis] - positions[origin + axis]));
  const normal = [0, 0, 0];
  for (let i = 0; i < points.length; i++) {
    const [x, y, z] = points[i], [a, b, c] = points[(i + 1) % points.length];
    normal[0] += y * c - z * b;
    normal[1] += z * a - x * c;
    normal[2] += x * b - y * a;
  }
  const main = normal.reduce((axis, value, i) => Math.abs(value) > Math.abs(normal[axis]) ? i : axis, 0);
  const length = Math.hypot(...normal);
  const extent = Math.max(...points.map((point) => Math.hypot(...point)));
  if (!length || points.some((point) => Math.abs(point.reduce((sum, coordinate, axis) =>
    sum + coordinate * normal[axis], 0) / length) > Math.max(1e-6, extent * 2e-7))) {
    throw new Error('OBJ faces with more than three vertices must be planar and nondegenerate.');
  }
  const u = (main + 1) % 3, v = (main + 2) % 3;
  const flat = points.flatMap((point) => [point[u], point[v]]);
  const triangles = Earcut.triangulate(flat, [], 2);
  if (triangles.length !== 3 * (face.length - 2)) throw new Error('Could not triangulate an OBJ polygon. Check its boundary.');
  let area = 0;
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i], b = triangles[i + 1], c = triangles[i + 2];
    const twiceArea = (flat[2 * b] - flat[2 * a]) * (flat[2 * c + 1] - flat[2 * a + 1])
      - (flat[2 * b + 1] - flat[2 * a + 1]) * (flat[2 * c] - flat[2 * a]);
    area += Math.abs(twiceArea);
    if (twiceArea * normal[main] > 0) indices.push(face[a], face[b], face[c]);
    else indices.push(face[a], face[c], face[b]);
  }
  if (Math.abs(area - Math.abs(normal[main])) > Math.abs(normal[main]) * 1e-8) {
    throw new Error('Could not triangulate an OBJ polygon. Check for crossing edges.');
  }
}

/** Read OBJ positions and polygon faces using the chosen millimeters per unit. Named objects
 * become separate editable parts. Groups, materials, and shading attributes are omitted. */
export function readObj(text: string, scale: number): {
  parts: Iterable<{ name: string; mesh: ParsedStl }>; count: number; omitted: boolean;
} {
  checkScale(scale);
  const positions = new MeshValues((size) => new Float64Array(size), MAX_INPUT_TRIANGLES * 9, 'OBJ vertices');
  const faces = new MeshValues((size) => new Uint32Array(size), MAX_INPUT_TRIANGLES * 3, 'OBJ triangles');
  const objects: { name: string; start: number; end: number }[] = [];
  let omitted = false;
  let continuation = '', name = '', start = 0;
  function finishObject(): void {
    if (faces.length === start) return;
    if (objects.length >= MAX_OBJ_PARTS) throw new Error('OBJ exceeds the 512-part import limit.');
    objects.push({ name, start, end: faces.length });
    start = faces.length;
  }
  for (const raw of modelLines(text)) {
    const line = continuation + raw.split('#', 1)[0].trimEnd();
    if (line.length > 512 * 1024) throw new Error('An OBJ line is too long.');
    if (line.endsWith('\\')) { continuation = line.slice(0, -1) + ' '; continue; }
    continuation = '';
    const [keyword, ...values] = line.trim().split(/\s+/);
    if (keyword === 'v') {
      if (values.length < 3) throw new Error('An OBJ vertex needs XYZ coordinates.');
      // The fourth value alone is the optional homogeneous weight. RGB extensions have extra values.
      const weight = values.length === 4 ? decimal(values[3]) : 1;
      if (values.length > 4) omitted = true;
      positions.push(...values.slice(0, 3).map((value) => millimeterCoordinate(decimal(value) * scale / weight)) as [number, number, number]);
    } else if (keyword === 'o') {
      finishObject();
      name = line.trim().slice(1).trim();
    } else if (keyword === 'f') {
      if (values.length < 3 || values.length > MAX_FACE_CORNERS) throw new Error('An OBJ face must have 3 to 4,096 corners.');
      const count = positions.length / 3;
      if (values.some((value) => value.includes('/'))) omitted = true;
      const face = values.map((value) => {
        if (!/^[+-]?\d+(?:\/[+-]?\d*(?:\/[+-]?\d+)?)?$/.test(value)) throw new Error('Invalid OBJ face index.');
        const parsed = Number(value.split('/', 1)[0]);
        const index = parsed > 0 ? parsed - 1 : count + parsed;
        if (!parsed || !Number.isSafeInteger(index) || index < 0 || index >= count) throw new Error('An OBJ face references a missing vertex.');
        return index;
      });
      if (face.length === 3) faces.push(face[0], face[1], face[2]);
      else {
        if (new Set(face).size !== face.length) throw new Error('An OBJ polygon repeats a vertex.');
        triangulate(positions.view(), face, faces);
      }
    } else if (keyword) omitted = true;
  }
  if (continuation) throw new Error('Incomplete OBJ line continuation.');
  finishObject();
  if (!objects.length) throw new Error('The OBJ has no polygon faces.');
  const coords = Float32Array.from(positions.view());
  const indices = faces.view();
  function* parts() {
    for (const { name, start, end } of objects) yield { name, mesh: indexMesh(coords, indices.subarray(start, end)) };
  }
  return { parts: parts(), count: objects.length, omitted };
}

/** Write named OBJ objects with a shared one-based index space and millimeter coordinates. */
export async function writeObj(parts: Iterable<NamedMesh> | AsyncIterable<NamedMesh>): Promise<Blob> {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const encoder = new TextEncoder();
  let bytes = 0, triangles = 0, vertexOffset = 1;
  let text = '# Piece Out OBJ. Coordinates are in millimeters.\n';
  function append(line: string, end = false): void {
    text += line;
    if (!end && text.length < 64 * 1024) return;
    const encoded = encoder.encode(text);
    bytes += encoded.length;
    if (bytes > MAX_MODEL_FILE_BYTES) throw new Error('OBJ export exceeds 256 MB. Export fewer parts.');
    chunks.push(encoded);
    text = '';
  }
  for await (const { name, mesh: { positions, indices } } of parts) {
    triangles += indices.length / 3;
    if (triangles > MAX_OUTPUT_TRIANGLES) throw new Error('OBJ export exceeds the geometry limit. Export fewer parts.');
    append('o ' + name.replace(/[\x00-\x1f\x7f#\\]/g, ' ') + '\n');
    for (let i = 0; i < positions.length; i += 3) append('v ' + positions[i] + ' ' + positions[i + 1] + ' ' + positions[i + 2] + '\n');
    for (let i = 0; i < indices.length; i += 3) {
      append('f ' + (indices[i] + vertexOffset) + ' ' + (indices[i + 1] + vertexOffset) + ' ' + (indices[i + 2] + vertexOffset) + '\n');
    }
    vertexOffset += positions.length / 3;
  }
  if (!triangles) throw new Error('Select parts to export.');
  append('', true);
  return new Blob(chunks, { type: 'model/obj' });
}
