import { readAsciiStl } from './asciiStl.ts';
import { MAX_MODEL_FILE_BYTES } from './budget.ts';
import { readObj } from './obj.ts';
import { MAX_INPUT_TRIANGLES, MAX_STL_BYTES, readBinaryStl, stlBytes, writeBinaryStl } from './stl.ts';
import type { ParsedStl } from './stl.ts';
import { readThreeMf } from './threeMf.ts';
import type { ImportedModel, Source } from './types.ts';

type ImportPart = { source: Source; mesh: ParsedStl };

/** Use portable filenames for imported objects and all subsequent downloads. */
export function modelStem(name: string): string {
  return name.replace(/[\/\\:*?"<>|\x00-\x1f\x7f]/g, '-').trim().replace(/\.(stl|3mf|obj)$/i, '').trim().slice(0, 160);
}

export function stlFile(name: string, bytes: ArrayBuffer): File {
  return new File([bytes], name, { type: 'model/stl' });
}

/** Route by the user's filename and distinguish binary STL by its exact length, including
 * binary files whose header starts with "solid". Only format adapters read the original bytes. */
export async function importModel(file: File, scale: number): Promise<{ parts: Iterable<ImportPart>; notice?: string }> {
  if (file.size > MAX_MODEL_FILE_BYTES) throw new Error('The model exceeds the 256 MB file limit.');
  const stem = modelStem(file.name) || 'Model';
  if (/\.3mf$/i.test(file.name)) {
    const { parts, omitted, scale: declaredScale } = readThreeMf(new Uint8Array(await file.arrayBuffer()));
    const imported: ImportedModel = { filename: file.name, format: '3MF Core', millimetersPerUnit: declaredScale };
    return { parts: namedParts(parts, stem, imported),
      notice: omitted ? 'Imported 3MF geometry and placement. Optional metadata, materials, or slicer settings were omitted.' : undefined };
  }
  if (/\.obj$/i.test(file.name)) {
    const { parts, count, omitted } = readObj(await file.text(), scale);
    const imported: ImportedModel = { filename: file.name, format: 'OBJ', millimetersPerUnit: scale,
      unitsFile: count === 1 ? file : undefined };
    return { parts: namedParts(parts, stem, imported),
      notice: omitted ? 'Imported OBJ geometry. Groups, materials, textures, and shading attributes were omitted.' : undefined };
  }
  if (!/\.stl$/i.test(file.name)) throw new Error('Choose an STL, 3MF Core, or OBJ file.');
  const header = new Uint8Array(await file.slice(0, 84).arrayBuffer());
  const exactBinary = header.length === 84 && file.size === stlBytes(new DataView(header.buffer).getUint32(80, true));
  if (!exactBinary && /^\s*solid(?:\s|$)/i.test(new TextDecoder().decode(header))) {
    const mesh = readAsciiStl(await file.text(), scale);
    return { parts: [canonical(mesh, stem, { filename: file.name, format: 'ASCII STL', millimetersPerUnit: scale, unitsFile: file })] };
  }
  if (file.size > MAX_STL_BYTES) throw new Error('Binary STL exceeds the 150 MB import limit (3,000,000 triangles).');
  const mesh = readBinaryStl(await file.arrayBuffer(), scale, MAX_INPUT_TRIANGLES);
  const imported: ImportedModel = { filename: file.name, format: 'Binary STL', millimetersPerUnit: scale, unitsFile: file };
  return { parts: [{ mesh, source: { file, millimetersPerUnit: scale, imported } }] };
}

/** Assign distinct download names to repeated instances from one geometry file. */
function* namedParts(parts: Iterable<{ name: string; mesh: ParsedStl }>, stem: string, imported: ImportedModel): Generator<ImportPart> {
  const names = new Set<string>();
  for (const { name, mesh } of parts) {
    const base = modelStem(name) || stem;
    let unique = base;
    for (let i = 2; names.has(unique.toLowerCase()); i++) unique = base + ' (' + i + ')';
    names.add(unique.toLowerCase());
    yield canonical(mesh, unique, imported);
  }
}

/** Serialize a transformed part once in mm. Future cuts and exports use these immutable bytes. */
function canonical(mesh: ParsedStl, stem: string, imported: ImportedModel): ImportPart {
  return { mesh, source: { file: stlFile(stem + '.stl', writeBinaryStl(mesh)), millimetersPerUnit: 1, imported } };
}
