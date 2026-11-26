import { facetNormal, MAX_INPUT_TRIANGLES, VertexIndex } from './stl.ts';
import type { ParsedStl } from './stl.ts';
import type { Vec3 } from './types.ts';

type NumericArray = Uint32Array | Float64Array;

/** Retain compact typed buffers while a streamed parser discovers its vertex or index count. */
export class MeshValues<T extends NumericArray> {
  private data: T;
  private readonly allocate: (size: number) => T;
  private readonly limit: number;
  private readonly label: string;
  length = 0;

  constructor(allocate: (size: number) => T, limit: number, label: string) {
    this.allocate = allocate;
    this.limit = limit;
    this.label = label;
    this.data = allocate(Math.min(3072, limit));
  }

  /** Append one XYZ coordinate or triangle and enforce the limit before resizing. */
  push(a: number, b: number, c: number): void {
    if (this.length + 3 > this.limit) throw new Error(this.label + ' exceeds the decoded geometry limit.');
    if (this.length + 3 > this.data.length) {
      const grown = this.allocate(Math.min(this.limit, this.data.length * 2));
      grown.set(this.data);
      this.data = grown;
    }
    this.data[this.length++] = a;
    this.data[this.length++] = b;
    this.data[this.length++] = c;
  }

  view(): T {
    return this.data.subarray(0, this.length) as T;
  }
}

/** Weld exact float32 coincidences while building the canonical mesh. All inputs are in mm.
 * The bounds and indices use only vertices referenced by faces. */
export class TriangleBuilder {
  private vertices = new VertexIndex();
  private indices: MeshValues<Uint32Array>;
  private min: Vec3 = [Infinity, Infinity, Infinity];
  private max: Vec3 = [-Infinity, -Infinity, -Infinity];
  private zeroArea = 0;

  constructor(limit = MAX_INPUT_TRIANGLES) {
    this.indices = new MeshValues((size) => new Uint32Array(size), limit * 3, 'Triangle table');
  }

  /** Read three vertices from an XYZ array, using scalar offsets, and keep face winding. */
  add(positions: Float32Array, a: number, b: number, c: number): void {
    const ia = this.index(positions, a), ib = this.index(positions, b), ic = this.index(positions, c);
    this.indices.push(ia, ib, ic);
    const normal = facetNormal(positions, a, b, c);
    if (normal[0] === 0 && normal[1] === 0 && normal[2] === 0) this.zeroArea++;
  }

  private index(positions: Float32Array, offset: number): number {
    for (let axis = 0; axis < 3; axis++) {
      const value = positions[offset + axis];
      this.min[axis] = Math.min(this.min[axis], value);
      this.max[axis] = Math.max(this.max[axis], value);
    }
    return this.vertices.add(positions[offset], positions[offset + 1], positions[offset + 2]);
  }

  finish(): ParsedStl {
    if (!this.indices.length) throw new Error('The model has no triangles.');
    return {
      positions: this.vertices.positions(), indices: this.indices.view(), bounds: { min: this.min, max: this.max },
      degenerate: this.zeroArea > 0, zeroArea: this.zeroArea,
    };
  }
}

/** Validate source triangle indices and convert an already scaled indexed mesh. */
export function indexMesh(positions: Float32Array, triangles: Uint32Array, mirrored = false): ParsedStl {
  const builder = new TriangleBuilder(triangles.length / 3);
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i] * 3, b = triangles[i + 1] * 3, c = triangles[i + 2] * 3;
    if (Math.max(a, b, c) >= positions.length) throw new Error('A triangle references a missing vertex.');
    builder.add(positions, a, mirrored ? c : b, mirrored ? b : c);
  }
  return builder.finish();
}
