import { TriangleBuilder } from './meshData.ts';
import { checkScale, millimeterCoordinate } from './stl.ts';
import type { ParsedStl } from './stl.ts';

/** Stream lines from a decoded text file without allocating an array of all its lines. */
export function* modelLines(text: string): Generator<string> {
  for (const [line] of text.matchAll(/[^\r\n]+/g)) {
    const trimmed = line.trim();
    if (trimmed) yield trimmed;
  }
}

/** Parse finite decimal text. STL, OBJ and 3MF also allow exponent notation. */
export function decimal(value: string | undefined): number {
  if (!value || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value) || !Number.isFinite(Number(value))) {
    throw new Error('Expected a finite decimal coordinate or transform value.');
  }
  return Number(value);
}

/** Decode ASCII STL solids with their original winding and the chosen mm-per-unit scale. */
export function readAsciiStl(text: string, scale: number): ParsedStl {
  checkScale(scale);
  const builder = new TriangleBuilder();
  const coords = new Float32Array(9);
  let state: 'solid' | 'facet' | 'loop' | 'vertex' | 'endloop' | 'endfacet' = 'solid';
  let corners = 0;
  for (const line of modelLines(text)) {
    const [word, ...values] = line.split(/\s+/);
    const command = word.toLowerCase();
    if (state === 'solid' && command === 'solid') state = 'facet';
    else if (state === 'facet' && command === 'endsolid') state = 'solid';
    else if (state === 'facet' && command === 'facet' && values[0]?.toLowerCase() === 'normal' && values.length === 4) {
      values.slice(1).forEach(decimal);
      state = 'loop';
    } else if (state === 'loop' && /^outer\s+loop$/i.test(line)) {
      corners = 0;
      state = 'vertex';
    } else if (state === 'vertex' && command === 'vertex' && values.length === 3) {
      for (let axis = 0; axis < 3; axis++) coords[corners * 3 + axis] = millimeterCoordinate(decimal(values[axis]) * scale);
      if (++corners === 3) state = 'endloop';
    } else if (state === 'endloop' && command === 'endloop' && !values.length) state = 'endfacet';
    else if (state === 'endfacet' && command === 'endfacet' && !values.length) {
      builder.add(coords, 0, 3, 6);
      state = 'facet';
    } else throw new Error('Malformed ASCII STL. Expected ' + state + '.');
  }
  if (state !== 'solid') throw new Error('Incomplete ASCII STL. Close the facet and solid before importing.');
  return builder.finish();
}
