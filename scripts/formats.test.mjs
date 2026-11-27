import assert from 'node:assert/strict';
import test from 'node:test';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { createSolid, loadKernel } from '../src/mesh/kernel.ts';
import { importModel } from '../src/mesh/modelFiles.ts';
import { readObj, writeObj } from '../src/mesh/obj.ts';
import { readThreeMf, writeThreeMf } from '../src/mesh/threeMf.ts';
import { readBinaryStl, writeBinaryStl } from '../src/mesh/stl.ts';
import { productionFixture } from './production-fixture.mjs';
import { MAX_MODEL_FILE_BYTES } from '../src/mesh/budget.ts';
import { makeFixture } from './fixture.mjs';
import { inspectStl } from './stl-evidence.mjs';

const core = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02';
const rels = 'http://schemas.openxmlformats.org/package/2006/relationships';
const modelRel = 'http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel';
const types = 'http://schemas.openxmlformats.org/package/2006/content-types';
const modelType = 'application/vnd.ms-package.3dmanufacturing-3dmodel+xml';
const kernel = await loadKernel();

function cube(scale = 1) {
  const bytes = makeFixture({ size: 2 });
  return readBinaryStl(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), scale);
}

/** An OPC fixture at a non-default model path. Parent rotation and placement follow the
 * child reflection and translation, so composition order affects the expected bounds. */
function packageFixture({ required = false, overlap = false, metadata = true, cycle = false } = {}) {
  const { positions, indices } = cube();
  const vertices = [];
  const triangles = [];
  for (let i = 0; i < positions.length; i += 3) vertices.push('<vertex x="' + positions[i] + '" y="' + positions[i + 1] + '" z="' + positions[i + 2] + '"/>');
  for (let i = 0; i < indices.length; i += 3) triangles.push('<triangle v1="' + indices[i] + '" v2="' + indices[i + 1] + '" v3="' + indices[i + 2] + '"/>');
  const files = {
    '[Content_Types].xml': strToU8('<Types xmlns="' + types + '"><Default Extension="model" ContentType="' + modelType + '"/></Types>'),
    '_rels/.rels': strToU8('<Relationships xmlns="' + rels + '"><Relationship Id="r1" Type="' + modelRel + '" Target="/Mesh/job.model"/></Relationships>'),
    'Mesh/job.model': strToU8('<model xmlns="' + core + '" xmlns:p="urn:example" unit="inch"' + (required ? ' requiredextensions="p"' : '') + '>' +
      (metadata ? '<metadata name="Title">Package fixture</metadata>' : '') + '<resources>' +
      '<object id="1" name="Plate &amp; base"><mesh><vertices>' + vertices.join('') + '</vertices><triangles>' + triangles.join('') + '</triangles></mesh></object>' +
      '<object id="2"><components><component objectid="' + (cycle ? 2 : 1) + '" transform="-1 0 0 0 1 0 0 0 1 3 0 0"/></components></object>' +
      '<object id="3"><components><component objectid="2" transform="0 1 0 -1 0 0 0 0 1 4 0 0"/></components></object>' +
      '</resources><build><item objectid="1"/><item objectid="3" transform="1 0 0 0 1 0 0 0 1 0 1 2"/></build></model>'),
  };
  if (overlap) files['mesh/JOB.model'] = files['Mesh/job.model'];
  if (metadata) files['Metadata/config.txt'] = strToU8('optional');
  return zipSync(files);
}

function approx(values, expected) {
  values.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < 1e-4, value + ' vs ' + expected[i]));
}

test('ASCII STL imports with chosen units and binary STL with a solid-prefixed header stays byte exact', async () => {
  const { positions, indices } = cube();
  let text = 'solid cube\r\n';
  for (let i = 0; i < indices.length; i += 3) {
    text += 'facet normal 0 0 0\r\n outer loop\r\n';
    for (const vertex of indices.slice(i, i + 3)) text += '  vertex ' + positions.slice(vertex * 3, vertex * 3 + 3).join(' ') + '\r\n';
    text += ' endloop\r\nendfacet\r\n';
  }
  text += 'endsolid cube\r\n';
  const ascii = await importModel(new File([text], 'cube.STL'), 25.4);
  const [{ source, mesh }] = [...ascii.parts];
  assert.equal(source.imported.format, 'ASCII STL');
  approx(mesh.bounds.max, [25.4, 25.4, 25.4]);
  const volume = inspectStl(Buffer.from(await source.file.arrayBuffer())).volume;
  assert.ok(Math.abs(volume - 50.8 ** 3) < 0.02);
  await assert.rejects(importModel(new File([text.replace('endloop', 'endfacet')], 'bad.stl'), 1), /Malformed ASCII STL/);

  const binary = makeFixture();
  binary.write('solid binary header');
  const native = await importModel(new File([binary], 'native.stl'), 1);
  const [{ source: nativeSource }] = [...native.parts];
  assert.equal(nativeSource.imported.format, 'Binary STL');
  assert.deepEqual(Buffer.from(await nativeSource.file.arrayBuffer()), binary);
});

test('3MF applies declared inches, nested transforms, and mirrored winding before creating parts', async () => {
  const file = new File([packageFixture()], 'assembly.3mf');
  const { parts, notice } = await importModel(file, 1000);
  const [first, second] = [...parts];
  assert.match(notice, /metadata/);
  assert.equal(first.source.file.name, 'Plate & base.stl');
  assert.equal(second.source.file.name, 'Plate & base (2).stl');
  assert.equal(first.source.imported.millimetersPerUnit, 25.4);
  assert.equal(first.source.imported.unitsFile, undefined);
  approx(first.mesh.bounds.min, [-25.4, -25.4, -25.4]);
  approx(second.mesh.bounds.min, [76.2, 76.2, 25.4]);
  approx(second.mesh.bounds.max, [127, 127, 76.2]);
  for (const item of [first, second]) {
    const solid = createSolid(kernel, item.mesh);
    try {
      assert.ok(Math.abs(solid.volume - 50.8 ** 3) < 0.02);
      assert.ok(inspectStl(Buffer.from(await item.source.file.arrayBuffer())).volume > 130_000);
    } finally { solid.body.delete(); }
  }
});

test('3MF rejects unsupported required extensions, duplicate paths, cycles and oversized expansion', () => {
  assert.throws(() => readThreeMf(packageFixture({ required: true })), /Unsupported required 3MF extension/);
  assert.throws(() => readThreeMf(packageFixture({ overlap: true })), /duplicate package paths/);
  assert.throws(() => readThreeMf(packageFixture({ cycle: true })), /cyclic/);
  const bytes = Buffer.from(packageFixture({ metadata: false }));
  const central = bytes.readUInt32LE(bytes.length - 6);
  bytes.writeUInt32LE(512 * 1024 ** 2 + 1, central + 24);
  assert.throws(() => readThreeMf(bytes), /expansion or entry limit/);
});

test('3MF exports explicit millimeters and one named build item per part', async () => {
  const one = cube();
  const two = { ...one, positions: one.positions.map((value, i) => i % 3 === 2 ? value + 5 : value) };
  const out = await writeThreeMf([{ name: 'Cut <positive>', mesh: one }, { name: 'Cut "negative"', mesh: two }]);
  const bytes = new Uint8Array(await out.arrayBuffer());
  const files = unzipSync(bytes);
  const xml = new TextDecoder().decode(files['3D/3dmodel.model']);
  assert.match(xml, /unit="millimeter"/);
  assert.match(xml, /name="Cut &lt;positive&gt;"/);
  assert.deepEqual([...xml.matchAll(/<item objectid="(\d+)"/g)].map((match) => match[1]), ['1', '2']);
  const { parts } = readThreeMf(bytes);
  const [first, second] = [...parts];
  assert.deepEqual([first.name, second.name], ['Cut <positive>', 'Cut "negative"']);
  assert.deepEqual(second.mesh.bounds, { min: [-1, -1, 4], max: [1, 1, 6] });
  assert.equal(inspectStl(Buffer.from(writeBinaryStl(first.mesh))).triangles, 12);
});

test('OBJ reads relative indices and concave polygons, and exports named objects in millimeters', async () => {
  const obj = 'v 0 0 0\nv 2 0 0\nv 2 1 0\nv 1 1 0\nv 1 2 0\nv 0 2 0\n' +
    'mtllib unused.mtl\nf -6/1 -5/2 -4/3 -3/4 -2/5 -1/6\n';
  const { parts, omitted } = readObj(obj, 2);
  const [{ mesh }] = [...parts];
  assert.equal(mesh.indices.length, 12);
  assert.deepEqual(mesh.bounds.max, [4, 4, 0]);
  assert.equal(omitted, true);
  let area = 0;
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const [a, b, c] = [...mesh.indices.subarray(i, i + 3)].map((index) => mesh.positions.subarray(index * 3, index * 3 + 3));
    const twiceArea = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    assert.ok(twiceArea > 0);
    area += twiceArea / 2;
  }
  assert.equal(area, 12);
  assert.throws(() => readObj('v 0 0 0\nf 1 2 1\n', 1), /missing vertex/);
  const first = cube();
  const second = { ...first, positions: first.positions.map((value, i) => i % 3 === 0 ? value + 5 : value) };
  const out = await writeObj([{ name: 'First', mesh: first }, { name: 'Second', mesh: second }]);
  const text = await out.text();
  assert.match(text, /^o First$/m);
  assert.match(text, /^o Second$/m);
  const decoded = [...readObj(text, 1).parts];
  assert.deepEqual(decoded.map(({ name }) => name), ['First', 'Second']);
  assert.deepEqual(decoded[1].mesh.bounds, { min: [4, -1, -1], max: [6, 1, 1] });
  for (const { mesh } of decoded) {
    assert.equal(mesh.indices.length, 36);
    assert.ok(Math.abs(inspectStl(Buffer.from(writeBinaryStl(mesh))).volume - 8) < 1e-8);
  }
});

test('3MF Production opens package-local components, and rejects missing and external paths', async () => {
  const packed = new Uint8Array(await (await writeThreeMf([{ name: 'Slicer part', mesh: cube() }])).arrayBuffer());
  const file = new File([productionFixture(packed)], 'project.3mf');
  const { parts, notice } = await importModel(file, 25.4);
  const [{ source, mesh }] = [...parts];
  assert.equal(source.file.name, 'Slicer part.stl');
  assert.deepEqual(mesh.bounds, cube().bounds);
  assert.match(notice, /slicer settings were omitted/);
  assert.throws(() => readThreeMf(productionFixture(packed, '/3D/missing.model')), /missing or has a malformed/);
  assert.throws(() => readThreeMf(productionFixture(packed, '/3D/../outside.model')), /Invalid internal/);
  assert.throws(() => readThreeMf(productionFixture(packed, 'https://example.com/object.model')), /absolute internal/);
});

test('upload uses the same 150 MB byte ceiling regardless of STL or 3MF format', async () => {
  for (const name of ['mesh.stl', 'project.3mf']) {
    const file = { name, size: MAX_MODEL_FILE_BYTES + 1 };
    await assert.rejects(importModel(file, 1), /150 MB import limit/);
  }
  assert.equal(MAX_MODEL_FILE_BYTES, 150_000_000);
});

test('small 3MF packages can place more than the former triangle cutoff', async () => {
  const bytes = makeFixture({ divisions: 23 });
  const mesh = readBinaryStl(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), 1);
  const packageBytes = new Uint8Array(await (await writeThreeMf([{ name: 'Instance', mesh }])).arrayBuffer());
  const entries = unzipSync(packageBytes);
  const path = '3D/3dmodel.model';
  const xml = new TextDecoder().decode(entries[path]);
  entries[path] = strToU8(xml.replace('<item objectid="1"/>', '<item objectid="1"/>'.repeat(500)));
  assert.ok(mesh.indices.length / 3 * 500 > 3_000_000);
  const { parts } = readThreeMf(zipSync(entries));
  assert.equal([...parts].length, 500);
});
