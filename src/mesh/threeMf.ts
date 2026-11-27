import { unzipSync, Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { SaxesParser } from 'saxes';
import type { SaxesTagNS } from 'saxes';
import type { Mat4 } from 'manifold-3d';
import { MAX_MODEL_FILE_BYTES, MODEL_FILE_LIMIT } from './budget.ts';
import { decimal } from './asciiStl.ts';
import { indexMesh, MeshValues } from './meshData.ts';
import { MAX_OUTPUT_TRIANGLES, millimeterCoordinate } from './stl.ts';
import type { ParsedStl } from './stl.ts';
import type { IndexedMesh } from './types.ts';

const PRODUCTION = 'http://schemas.microsoft.com/3dmanufacturing/production/2015/06';
const CORE = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02';
const RELS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const MODEL_REL = 'http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel';
const CONTENT_TYPES = 'http://schemas.openxmlformats.org/package/2006/content-types';
const MODEL_TYPE = 'application/vnd.ms-package.3dmanufacturing-3dmodel+xml';
const MODEL_PATH = '3D/3dmodel.model';
const ROOT_RELS = '_rels/.rels';
const TYPES_PATH = '[Content_Types].xml';
const SLICER_NAMES_PATH = 'Metadata/model_settings.config';
const MAX_EXPANDED_BYTES = 512 * 1024 ** 2;
const MAX_XML_CHUNK = 64 * 1024;
const MAX_PARTS = 512;
const MAX_REFERENCES = 16_384;
const IDENTITY: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const UNIT_MM = new Map([
  ['micron', 0.001], ['millimeter', 1], ['centimeter', 10], ['inch', 25.4], ['foot', 304.8], ['meter', 1000],
]);

type Reference = { path?: string; id: number; matrix: Mat4 };
type Resource = { name: string; geometry?: { positions: Float64Array; triangles: Uint32Array }; components?: Reference[] };
type PlacedMesh = { scale: number; name: string; geometry: NonNullable<Resource['geometry']>; matrix: Mat4 };
export type NamedMesh = { name: string; mesh: IndexedMesh; assembly?: { id: string; name: string } };

/** Resolve only internal package parts. Canonical paths forbid traversal and case aliases. */
function packagePath(name: string): string {
  const path = decodeURIComponent(name).replace(/^\/|\/$/g, '');
  const segments = path.split('/');
  if (segments.length > 16 || segments.some((segment) => !segment || segment === '.' || segment === '..' || /[\\:?#\x00-\x1f]/.test(segment))) {
    throw new Error('Invalid internal 3MF package path.');
  }
  return path.toLowerCase();
}

/** Parse XML as events in a worker. Never resolve DTDs or build a per-vertex DOM. */
function readXml(bytes: Uint8Array, open: (tag: SaxesTagNS, path: string[]) => string, close?: (node: string) => void): void {
  const parser = new SaxesParser({ xmlns: true });
  const ancestors: string[] = [];
  parser.on('doctype', () => { throw new Error('3MF XML must omit document type declarations.'); });
  parser.on('opentag', (tag) => {
    if (ancestors.length >= 32) throw new Error('3MF XML is nested too deeply.');
    ancestors.push(open(tag, ancestors));
  });
  parser.on('closetag', () => {
    const node = ancestors.pop();
    if (node) close?.(node);
  });
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (let i = 0; i < bytes.length; i += MAX_XML_CHUNK) {
    parser.write(decoder.decode(bytes.subarray(i, i + MAX_XML_CHUNK), { stream: true }));
  }
  parser.write(decoder.decode()).close();
}

const attribute = (tag: SaxesTagNS, name: string) => tag.attributes[name]?.value;

/** Check declared sizes before extraction. Inflate headers first, then only model parts referenced by the build. */
function packageModel(bytes: Uint8Array): { start: string; read: (path: string) => Uint8Array; omitted: boolean } {
  if (bytes.byteLength > MAX_MODEL_FILE_BYTES) throw new Error(`3MF exceeds the ${MODEL_FILE_LIMIT} import limit.`);
  const entries = new Map<string, { name: string; size: number }>();
  let unpacked = 0, packed = 0;
  const headers = unzipSync(bytes, { filter: ({ name, size, originalSize }) => {
    const path = packagePath(name);
    unpacked += originalSize;
    packed += size;
    if (entries.has(path)) throw new Error('3MF contains duplicate package paths.');
    if (entries.size >= 4096 || unpacked > MAX_EXPANDED_BYTES || packed > bytes.length) {
      throw new Error('3MF exceeds the package expansion or entry limit.');
    }
    entries.set(path, { name, size: originalSize });
    const metadata = path === ROOT_RELS || path === TYPES_PATH.toLowerCase();
    if (metadata && originalSize > 1024 * 1024) throw new Error('3MF package headers are too large.');
    return metadata;
  } });
  const readPart = (path: string, extracted: Record<string, Uint8Array>) => {
    const entry = entries.get(path);
    const content = entry && extracted[entry.name];
    if (!entry || !content?.length || content.length !== entry.size) throw new Error('3MF package is missing or has a malformed ' + path + ' part.');
    return content;
  };
  let modelPath: string | undefined;
  readXml(readPart(ROOT_RELS, headers), (tag, path) => {
    if (!path.length && (tag.uri !== RELS || tag.local !== 'Relationships')) throw new Error('Invalid 3MF package relationships.');
    if (path.length === 1 && tag.uri === RELS && tag.local === 'Relationship' && attribute(tag, 'Type') === MODEL_REL) {
      const target = attribute(tag, 'Target');
      if (!target || modelPath || attribute(tag, 'TargetMode')?.toLowerCase() === 'external') {
        throw new Error('3MF needs one internal start model.');
      }
      modelPath = packagePath(target);
    }
    return tag.local;
  });
  if (!modelPath || !entries.has(modelPath)) throw new Error('3MF start model is missing.');
  let modelType = false;
  readXml(readPart(TYPES_PATH.toLowerCase(), headers), (tag, path) => {
    if (!path.length && (tag.uri !== CONTENT_TYPES || tag.local !== 'Types')) throw new Error('Invalid 3MF content types.');
    if (tag.uri === CONTENT_TYPES && path.length === 1 && attribute(tag, 'ContentType') === MODEL_TYPE) {
      const part = attribute(tag, 'PartName');
      if (tag.local === 'Override' && part && packagePath(part) === modelPath) modelType = true;
      const extension = attribute(tag, 'Extension');
      if (tag.local === 'Default' && extension && modelPath?.endsWith('.' + extension.toLowerCase())) modelType = true;
    }
    return tag.local;
  });
  if (!modelType) throw new Error('3MF start model has no 3D model content type.');
  function read(path: string): Uint8Array {
    if (!path.endsWith('.model')) throw new Error('A 3MF mesh reference must point to a package model part.');
    const name = entries.get(path)?.name;
    return readPart(path, unzipSync(bytes, { filter: (file) => file.name === name }));
  }
  const omitted = [...entries].some(([path, entry]) => !path.endsWith('.model') && path !== ROOT_RELS &&
    path !== TYPES_PATH.toLowerCase() && !entry.name.endsWith('/'));
  return { start: modelPath, read, omitted };
}

function natural(value: string | undefined, minimum: number): number {
  const number = value && /^\+?\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(number) || number < minimum || number > 0x7fffffff) throw new Error('Invalid 3MF resource or vertex index.');
  return number;
}

/** 3MF stores twelve row-vector coefficients. Their order matches our column-major affine matrix
 * with the implicit last column added. The last three values are translation in file units. */
function reference(tag: SaxesTagNS): Reference {
  const external = Object.values(tag.attributes).find((attr) => attr.uri === PRODUCTION && attr.local === 'path');
  if (external && !external.value.startsWith('/')) throw new Error('Expected an absolute internal 3MF model path.');
  const path = external ? packagePath(external.value) : undefined;
  const id = natural(attribute(tag, 'objectid'), 1);
  const value = attribute(tag, 'transform');
  if (!value) return { path, id, matrix: IDENTITY };
  const numbers = value.trim().split(/\s+/).map(decimal);
  if (numbers.length !== 12) throw new Error('A 3MF transform must contain twelve values.');
  const [a, b, c, d, e, f, g, h, i, x, y, z] = numbers;
  const matrix: Mat4 = [a, b, c, 0, d, e, f, 0, g, h, i, 0, x, y, z, 1];
  if (!determinant(matrix)) throw new Error('A 3MF transform must be nonsingular and finite.');
  return { path, id, matrix };
}

function determinant(m: Mat4): number {
  const det = m[0] * (m[5] * m[10] - m[6] * m[9])
    - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
  return Number.isFinite(det) ? det : 0;
}

/** Apply the component transform first, then its enclosing component or build transform. */
function compose(parent: Mat4, child: Mat4): Mat4 {
  if (parent === IDENTITY) return child;
  if (child === IDENTITY) return parent;
  const result = [...IDENTITY] as Mat4;
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 3; row++) {
      result[col * 4 + row] = parent[row] * child[col * 4] + parent[row + 4] * child[col * 4 + 1]
        + parent[row + 8] * child[col * 4 + 2] + (col === 3 ? parent[row + 12] : 0);
    }
  }
  return result;
}

/** Parse one model part. IDs are local to this part, including in Production projects. */
function readModel(xml: Uint8Array) {
  const resources = new Map<number, Resource>();
  const build: Reference[] = [];
  let scale = 1, omitted = false, references = 0;
  let resource: Resource | undefined;
  let positions: MeshValues<Float64Array> | undefined;
  let triangles: MeshValues<Uint32Array> | undefined;

  /** Associate each recognized tag with its expected parent so optional extension trees stay opaque. */
  readXml(xml, (tag, path) => {
    const parent = path.at(-1);
    const local = tag.local;
    if (!parent) {
      if (tag.uri !== CORE || local !== 'model') throw new Error('Expected a 3MF Core model.');
      const required = attribute(tag, 'requiredextensions')?.trim();
      const unsupported = required?.split(/\s+/).find((prefix) => tag.ns[prefix] !== PRODUCTION);
      if (unsupported) throw new Error('Unsupported required 3MF extension (' + unsupported.slice(0, 120) + '). Export geometry from the slicer as STL.');
      const unit = attribute(tag, 'unit') ?? 'millimeter';
      const factor = UNIT_MM.get(unit);
      if (factor === undefined) throw new Error('Unsupported 3MF model unit.');
      scale = factor;
      return local;
    }
    if (parent === 'ignored' || tag.uri !== CORE) { omitted = true; return 'ignored'; }
    if (!omitted) for (const key in tag.attributes) {
      const { prefix, uri } = tag.attributes[key];
      if (prefix && prefix !== 'xmlns' && prefix !== 'xml' && uri !== PRODUCTION) { omitted = true; break; }
    }
    if ((local === 'resources' || local === 'build') && parent === 'model') return local;

    if (local === 'object' && parent === 'resources') {
      const id = natural(attribute(tag, 'id'), 1);
      if (resources.has(id) || resources.size >= MAX_PARTS * 4) throw new Error('Duplicate or too many 3MF object resources.');
      resource = { name: attribute(tag, 'name')?.trim() || '' };
      resources.set(id, resource);
      if (attribute(tag, 'pid') || (attribute(tag, 'type') ?? 'model') !== 'model') omitted = true;
      return local;
    }
    if (local === 'mesh' && parent === 'object' && resource && !resource.geometry && !resource.components) {
      positions = new MeshValues((n) => new Float64Array(n), Infinity, '3MF vertices');
      triangles = new MeshValues((n) => new Uint32Array(n), Infinity, '3MF triangles');
      return local;
    }
    if (local === 'components' && parent === 'object' && resource && !resource.geometry && !resource.components) {
      resource.components = [];
      return local;
    }
    if ((local === 'vertices' || local === 'triangles') && parent === 'mesh') return local;
    if (local === 'vertex' && parent === 'vertices' && positions) {
      positions.push(decimal(attribute(tag, 'x')), decimal(attribute(tag, 'y')), decimal(attribute(tag, 'z')));
      return local;
    }
    if (local === 'triangle' && parent === 'triangles' && triangles) {
      triangles.push(natural(attribute(tag, 'v1'), 0), natural(attribute(tag, 'v2'), 0), natural(attribute(tag, 'v3'), 0));
      if (attribute(tag, 'pid') || attribute(tag, 'p1') || attribute(tag, 'p2') || attribute(tag, 'p3')) omitted = true;
      return local;
    }
    if (local === 'item' && parent === 'build' || local === 'component' && parent === 'components') {
      if (++references > MAX_REFERENCES) throw new Error('3MF contains too many component references.');
      if (attribute(tag, 'printable') !== undefined) omitted = true;
      const list = local === 'item' ? build : resource!.components!;
      list.push(reference(tag));
      return local;
    }
    if (['mesh', 'components', 'vertex', 'triangle', 'item', 'component'].includes(local)) {
      throw new Error('Malformed 3MF geometry structure.');
    }
    omitted = true;
    return 'ignored';
  }, (node) => {
    if (node === 'mesh') {
      resource!.geometry = { positions: positions!.view(), triangles: triangles!.view() };
      positions = undefined;
      triangles = undefined;
    } else if (node === 'object') {
      resource = undefined;
    }
  });

  return { resources, build, omitted, scale };
}

/** Expand only the start build. Cache referenced model parts and compose placements in mm. */
export function readThreeMf(bytes: Uint8Array) {
  const archive = packageModel(bytes);
  const models = new Map<string, ReturnType<typeof readModel>>();
  let omitted = archive.omitted;
  function modelAt(path: string) {
    let model = models.get(path);
    if (!model) {
      model = readModel(archive.read(path));
      models.set(path, model);
      omitted ||= model.omitted;
    }
    return model;
  }
  const root = modelAt(archive.start);
  const leaves: PlacedMesh[] = [];
  const ancestors = new Set<string>();
  let visits = 0;
  function place(item: Reference, owner: string, parent: Mat4, fallback: string): void {
    const path = item.path ?? owner;
    const key = path + '#' + item.id;
    if (++visits > MAX_REFERENCES || ancestors.size >= 32 || ancestors.has(key)) {
      throw new Error('3MF component tree is cyclic, too deep, or has too many instances.');
    }
    const model = modelAt(path);
    const object = model.resources.get(item.id);
    if (!object) throw new Error('3MF references a missing object in ' + path + '.');
    const transform = [...item.matrix] as Mat4;
    for (let i = 12; i < 15; i++) transform[i] *= modelAt(owner).scale;
    const matrix = compose(parent, transform);
    if (!determinant(matrix)) throw new Error('Invalid combined 3MF transform.');
    const name = object.name || fallback || 'Object ' + item.id;
    const geometry = object.geometry;
    if (geometry) {
      if (!geometry.positions.length || !geometry.triangles.length) throw new Error('3MF contains an empty mesh.');
      if (leaves.length >= MAX_PARTS) throw new Error('Placed 3MF meshes exceed the 512-part scene limit.');
      leaves.push({ name, matrix, geometry, scale: model.scale });
      return;
    }
    if (!object.components?.length) throw new Error('3MF object has no mesh or components.');
    ancestors.add(key);
    for (const child of object.components) place(child, path, matrix, name);
    ancestors.delete(key);
  }
  for (const item of root.build) place(item, archive.start, IDENTITY, '');
  if (!leaves.length) throw new Error('3MF build has no placed meshes.');

  function* meshes() {
    for (const { name, matrix: m, geometry, scale } of leaves) {
      const positions = new Float32Array(geometry.positions.length);
      const transformed = new Uint8Array(positions.length / 3);
      for (const vertex of geometry.triangles) {
        if (vertex >= transformed.length) throw new Error('A 3MF triangle references a missing vertex.');
        if (transformed[vertex]) continue;
        transformed[vertex] = 1;
        const i = vertex * 3;
        const x = geometry.positions[i], y = geometry.positions[i + 1], z = geometry.positions[i + 2];
        for (let axis = 0; axis < 3; axis++) {
          positions[i + axis] = millimeterCoordinate((m[axis] * x + m[axis + 4] * y + m[axis + 8] * z) * scale + m[axis + 12]);
        }
      }
      yield { name, mesh: indexMesh(positions, geometry.triangles, determinant(m) < 0) };
    }
  }
  return { parts: meshes(), omitted, scale: root.scale };
}

/** Escape attribute values and strip characters XML 1.0 cannot encode. */
function xmlName(value: string): string {
  return value.replace(/[\x00-\x1f\x7f\ufffe\uffff]/g, ' ').replace(/[&<>"']/g, (char) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]!);
}

/** Encode named meshes in world millimeters in one Core build. ZIP compression and text batching
 * run in the worker. Only one decoded part and a small XML chunk need to be live at a time. */
export async function writeThreeMf(parts: Iterable<NamedMesh> | AsyncIterable<NamedMesh>): Promise<Blob> {
  const encoder = new TextEncoder();
  const chunks: BlobPart[] = [];
  let zipBytes = 0;
  const zip = new Zip((error, data) => {
    if (error) throw error;
    zipBytes += data.byteLength;
    if (zipBytes > 256_000_000) throw new Error('3MF download exceeds the 256 MB file limit. Export fewer parts.');
    chunks.push(data);
  });
  function header(name: string, xml: string): void {
    const file = new ZipPassThrough(name);
    zip.add(file);
    file.push(encoder.encode(xml), true);
  }
  header(TYPES_PATH, '<?xml version="1.0" encoding="UTF-8"?>' +
    '<Types xmlns="' + CONTENT_TYPES + '"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="model" ContentType="' + MODEL_TYPE + '"/><Default Extension="config" ContentType="application/xml"/></Types>');
  header(ROOT_RELS, '<?xml version="1.0" encoding="UTF-8"?>' +
    '<Relationships xmlns="' + RELS + '"><Relationship Target="/' + MODEL_PATH + '" Id="rel0" Type="' + MODEL_REL + '"/></Relationships>');
  const model = new ZipDeflate(MODEL_PATH, { level: 3 });
  zip.add(model);
  let batch = '', expanded = 0, triangleCount = 0, count = 0;
  const assemblies = new Map<string, { name: string; components: { id: number; name: string }[] }>();
  const build: (number | string)[] = [];
  function append(line: string, end = false): void {
    batch += line;
    if (batch.length < MAX_XML_CHUNK && !end) return;
    const bytes = encoder.encode(batch);
    expanded += bytes.length;
    if (expanded > MAX_EXPANDED_BYTES - 1024 * 1024) throw new Error('3MF download exceeds the expanded package limit. Export fewer parts.');
    model.push(bytes, end);
    batch = '';
  }
  append('<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xmlns="' + CORE + '"><resources>\n');
  for await (const { name, mesh: { positions, indices }, assembly } of parts) {
    triangleCount += indices.length / 3;
    if (++count > MAX_PARTS || triangleCount > MAX_OUTPUT_TRIANGLES) throw new Error('3MF export is too large. Export fewer parts.');
    if (assembly) {
      let group = assemblies.get(assembly.id);
      if (!group) {
        group = { name: assembly.name, components: [] };
        assemblies.set(assembly.id, group);
        build.push(assembly.id);
      }
      group.components.push({ id: count, name });
    } else build.push(count);
    append('<object id="' + count + '" type="model" name="' + xmlName(name) + '"><mesh><vertices>\n');
    for (let i = 0; i < positions.length; i += 3) {
      append('<vertex x="' + positions[i] + '" y="' + positions[i + 1] + '" z="' + positions[i + 2] + '"/>\n');
    }
    append('</vertices><triangles>\n');
    for (let i = 0; i < indices.length; i += 3) {
      append('<triangle v1="' + indices[i] + '" v2="' + indices[i + 1] + '" v3="' + indices[i + 2] + '"/>\n');
    }
    append('</triangles></mesh></object>\n');
  }
  if (!count) throw new Error('Select parts to export.');
  // Members already share world mm coordinates. Identity components preserve
  // their relative placement when the slicer moves an assembly as one object.
  const assemblyIds = new Map<string, number>();
  for (const [key, group] of assemblies) {
    assemblyIds.set(key, ++count);
    append('<object id="' + count + '" type="model" name="' + xmlName(group.name) + '"><components>\n');
    for (const { id } of group.components) append('<component objectid="' + id + '"/>\n');
    append('</components></object>\n');
  }
  append('</resources><build>\n');
  for (const item of build) append('<item objectid="' + (typeof item === 'number' ? item : assemblyIds.get(item)) + '"/>\n');
  append('</build></model>\n', true);
  if (assemblies.size) {
    // OrcaSlicer uses these optional labels for volumes in a component object.
    // Keep both as printable model parts so each can take slicer-side settings.
    const names = ['<?xml version="1.0" encoding="UTF-8"?><config>'];
    for (const [key, group] of assemblies) {
      names.push('<object id="' + assemblyIds.get(key) + '"><metadata key="name" value="' + xmlName(group.name) + '"/>');
      for (const { id, name } of group.components) {
        names.push('<part id="' + id + '" subtype="normal_part"><metadata key="name" value="' + xmlName(name) + '"/></part>');
      }
      names.push('</object>');
    }
    names.push('</config>');
    header(SLICER_NAMES_PATH, names.join(''));
  }
  zip.end();
  return new Blob(chunks, { type: MODEL_TYPE });
}
