/** Mesh geometry and cuts use millimeters. Scene rotations use degrees. */
export type Vec3 = [number, number, number];
export type Axis = 'X' | 'Y' | 'Z';
export type Bounds = { min: Vec3; max: Vec3 };
/** A known flat cut surface in the immutable asset coordinate system. */
export type CapPlane = { normal: Vec3; offset: number };
export type CutRegion = { u: number; v: number; width: number; height: number; side: 'positive' | 'negative' };
/** Offset is dot(normal, point) in world mm. Rotation is XYZ degrees from the axis preset.
 * A global handle may be moved tangentially. A local rectangle supplies its own U/V center. */
export type Plane = { axis: Axis; offset: number; rotation?: Vec3; center?: [number, number]; region?: CutRegion };
export type IndexedMesh = { positions: Float32Array; indices: Uint32Array };
export type Detail = IndexedMesh & { normals: Float32Array };
export type Preview = IndexedMesh & { mode: 'surface' | 'points' };

export const axisIndex = { X: 0, Y: 1, Z: 2 } as const;

/** The in-plane axes are also used by the renderer, in this order. */
export const planeAxes = { X: [1, 2], Y: [0, 2], Z: [0, 1] } as const;

export type Source = {
  file: File;
  millimetersPerUnit: number;
  /** Kernel-generated geometry has a separate, bounded output limit. */
  generated?: boolean;
  /** Only planes with surviving cap facets are carried through subsequent edits. */
  caps?: CapPlane[];
};

export type MeshHealth = { zeroArea: number; boundary: number; nonManifold: number };
export type RepairReport = {
  removedZeroArea: number;
  removedDuplicates: number;
  filledHoles: number;
};

export type Inspection = {
  name: string;
  triangles: number;
  bounds: Bounds;
  preview: Preview;
  /** Exact decoded geometry for the detailed viewport. Independent of the kernel. */
  detail: Detail;
  volume: number | null;
  problem: string | null;
  health: MeshHealth | null;
  readMs: number;
  prepareMs: number;
};

export type MeshAsset = { source: Source; inspection: Inspection };
/** Rotation is XYZ degrees about the source bounds center. Translation is a world-space mm offset. */
export type ScenePart = { id: string; asset: MeshAsset; rotation: Vec3; translation: Vec3; name: string; originalName: string; side?: 'positive' | 'negative' };
export type Target = { id: string; source: Source; rotation: Vec3; translation: Vec3; name: string };
export type SplitResult = {
  id: string;
  pieces: [MeshAsset, MeshAsset];
};

export type Job =
  | { kind: 'open'; source: Source; replaceId?: string }
  | { kind: 'sample' }
  | { kind: 'cut'; plane: Plane; targets: Target[] }
  | { kind: 'repair'; target: Target }
  | { kind: 'export'; targets: Target[] };

export type WorkerReply =
  | { kind: 'progress'; label: string }
  | { kind: 'opened'; asset: MeshAsset; replaceId?: string }
  | { kind: 'cut'; plane: Plane; results: SplitResult[]; cutMs: number; exportMs: number }
  | { kind: 'repaired'; id: string; asset: MeshAsset; report: RepairReport }
  | { kind: 'exported'; files: File[] }
  | { kind: 'error'; message: string };
