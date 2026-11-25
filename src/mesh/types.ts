/** All geometry and plane values use millimeters in STL model coordinates. */
export type Vec3 = [number, number, number];
export type Axis = 'X' | 'Y' | 'Z';
export type Bounds = { min: Vec3; max: Vec3 };
export type Plane = { axis: Axis; offset: number };
export type IndexedMesh = { positions: Float32Array; indices: Uint32Array };
export type Preview = IndexedMesh & { mode: 'surface' | 'points' };

export const axisIndex = { X: 0, Y: 1, Z: 2 } as const;

export type Source = {
  file: File;
  millimetersPerUnit: number;
};

export type Inspection = {
  name: string;
  triangles: number;
  bounds: Bounds;
  preview: Preview;
  /** Null means inspection succeeded but the kernel did not accept the solid. */
  volume: number | null;
  problem: string | null;
  readMs: number;
  prepareMs: number;
};

export type Piece = {
  side: 'positive' | 'negative';
  triangles: number;
  volume: number;
  preview: Preview;
  stl: Blob;
};

export type Cut = {
  plane: Plane;
  pieces: [Piece, Piece];
  cutMs: number;
  exportMs: number;
};

export type Job =
  | { kind: 'open'; source: Source }
  // Send a reload source only when the previous worker was cancelled or crashed.
  | { kind: 'cut'; plane: Plane; reload?: Source }
  | { kind: 'sample' };

export type WorkerReply =
  | { kind: 'progress'; label: string }
  | { kind: 'opened'; inspection: Inspection; source: Source }
  | { kind: 'cut'; cut: Cut }
  | { kind: 'error'; message: string; fatal?: boolean };
