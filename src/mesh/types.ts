import type { SupportConfiguration } from './supportSettings.ts';

/** Mesh geometry and cuts use millimeters. Scene rotations use degrees. */
export type Vec3 = [number, number, number];
export type Vec2 = [number, number];
export type Axis = 'X' | 'Y' | 'Z';
export type Bounds = { min: Vec3; max: Vec3 };
/** A known flat cut surface in the immutable asset coordinate system. */
export type CapPlane = { normal: Vec3; offset: number };
export type CutSide = 'positive' | 'negative';
/** A landmark in posed world mm and the distance within which its section can be tracked. */
export type SeamAnchor = { anchor: Vec3; reach: number };
export type CutSnap = SeamAnchor & { additional?: SeamAnchor[] };
export type CutRegion = { u: number; v: number; width: number; height: number; side: CutSide | 'auto'; snap?: CutSnap };
/** Dimensions and offsets on a mating cut face are in millimeters. Clearance is per side. */
export type ConnectorSettings = { diameter: number; depth: number; clearance: number; u: number; v: number;
  shape: 'round' | 'square' | 'tapered'; pegSide: 'positive' | 'negative';
  placement?: 'auto' | 'manual'; nozzle?: '0.2' | '0.4' };
/** Offset is dot(normal, point) in world mm. Rotation is XYZ degrees from the axis preset.
 * A global handle may be moved tangentially. A local rectangle supplies its own U/V center. */
export type Plane = { axis: Axis; offset: number; rotation?: Vec3; center?: [number, number]; region?: CutRegion };
/** A polygon in a fixed plane's U/V coordinates. Depths are world mm along its normal
 * from the sketch plane. Editor anchors store the original surface hits in world mm
 * and survive Undo. The cut worker requires a closed outline. */
export type ShapeCut = { plane: Plane; points: Vec2[]; near: number; far: number; closed: boolean;
  anchors?: Vec3[]; fitDepth?: boolean };
export type IndexedMesh = { positions: Float32Array; indices: Uint32Array };
export type CutOutline = { fill: IndexedMesh; edge: Float32Array; seam: Float32Array };
export type Detail = IndexedMesh & { normals: Float32Array };
export type Preview = IndexedMesh & { mode: 'surface' | 'points' };

export const axisIndex = { X: 0, Y: 1, Z: 2 } as const;

/** The in-plane axes are also used by the renderer, in this order. */
export const planeAxes = { X: [1, 2], Y: [0, 2], Z: [0, 1] } as const;

export type ImportFormat = 'Binary STL' | 'ASCII STL' | '3MF';
export type ExportFormat = 'stl' | '3mf';
export type ThreeMfLayout = 'pairs' | 'assembly';

/** Keep the original format, filename, and unit assumption next to each canonical part. */
export type ImportedModel = {
  filename: string;
  format: ImportFormat;
  millimetersPerUnit: number;
  /** Unitless files can be reopened from their original bytes. 3MF declares its own units. */
  unitsFile?: File;
};

export type Source = {
  /** Authoritative binary STL. Native STL can keep its original units and bytes. */
  file: File;
  millimetersPerUnit: number;
  imported?: ImportedModel;
  /** Only planes with surviving cap facets are carried through subsequent edits. */
  caps?: CapPlane[];
  /** An explicit surface cut with validated caps and pre-existing topology defects. */
  openCut?: boolean;
};

export type MeshHealth = { zeroArea: number; boundary: number; nonManifold: number };
export type OverhangStats = { faces: number; area: number; surfaceArea: number };
/** Contact counts refer to the sampled grid. Spacing is in mm and fused tree volume in mm³. */
export type SupportStats = { candidates: number; supported: number; blocked: number; roots: number; spacing: number; volume: number };
export type RepairReport = {
  removedZeroArea: number;
  removedDuplicates: number;
  filledHoles: number;
  stitchedSeams: number;
  flippedFaces: number;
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
/** Draw data has no source file and cannot be committed or exported. */
export type DrawAsset = { inspection: Pick<Inspection, 'bounds' | 'triangles'> &
  ({ detail: Detail; preview?: Preview } | { detail?: undefined; preview: Preview }) };
/** Rotation is XYZ degrees about the source bounds center. Translation is a world-space mm offset. */
export type ScenePart = { id: string; asset: MeshAsset; rotation: Vec3; translation: Vec3; name: string; originalName: string;
  side?: 'positive' | 'negative'; supportFor?: string };
export type Target = { id: string; source: Source; rotation: Vec3; translation: Vec3; name: string; supportFor?: string };
export type PartPose = Pick<Target, 'id' | 'rotation' | 'translation'>;
export type SupportTarget = Target & { closed: boolean };
/** Missed positions lie on the posed source surface in world millimeters. */
export type SupportResult = { pose: PartPose; stats: SupportStats; overhang: OverhangStats; missed: Vec3[]; asset?: MeshAsset };
/** An outward placement normal and a full-resolution contact point in unposed source mm. */
export type FaceAnchor = { id: string; point: Vec3; normal: Vec3 };

export type SplitResult = {
  id: string;
  pieces: [MeshAsset, MeshAsset];
  /** The seam outline on the flat cut in world millimeters, two endpoints per segment. */
  seam?: Float32Array;
  /** The U/V origin for connector offsets on this cut. */
  connectorOrigin?: Vec2;
  detached?: CutSide;
  partial?: boolean;
};

/** A scoped split drawn from a bounded mesh while the original is checked. */
export type CutPreview = { plane: Plane; results: (Pick<SplitResult, 'id' | 'seam' | 'detached'> & {
  pieces: [DrawAsset, DrawAsset];
})[] };

export type CutJob = { kind: 'cut'; plane: Plane; targets: Target[]; allowOpen: boolean; connector?: ConnectorSettings; shape?: ShapeCut };
export type ConnectorFit = { origin: Vec2; settings: ConnectorSettings; faceLimit: number };
export type CutResult = { kind: 'cut'; plane: Plane; results: SplitResult[]; cutMs: number; exportMs: number;
  connectorIssue?: string; connectorFit?: ConnectorFit; shape?: ShapeCut };
/** A separate material section that must be picked to release the proposed piece. */
export type SuggestedSeam = { snap: SeamAnchor; seam: Float32Array };
export type AttachedCut = { kind: 'cut-attached'; suggestions: SuggestedSeam[] };

export type Job =
  | { kind: 'open'; file: File; millimetersPerUnit: number; replaceId?: string }
  | { kind: 'sample' }
  | CutJob
  | { kind: 'guide'; target: Target; plane: Plane; hits: Vec3[]; localSide?: CutRegion['side']; surfaceCut: boolean; contour?: 'pick' | 'add' }
  | { kind: 'nearby'; target: Target; plane: Plane & { region: CutRegion } }
  | { kind: 'overhang'; target: Target; angle: number }
  | ({ kind: 'support'; targets: SupportTarget[]; obstacles: SupportTarget[]; autoPlace: boolean } & SupportConfiguration)
  | { kind: 'repair'; target: Target; seal?: boolean }
  | { kind: 'place'; targets: Target[]; face?: FaceAnchor }
  | { kind: 'export'; targets: Target[]; format?: ExportFormat; layout?: ThreeMfLayout; stlZip?: boolean };

export type WorkerReply =
  | { kind: 'progress'; label: string; fraction?: number }
  | { kind: 'opened'; assets: MeshAsset[]; replaceId?: string; notice?: string }
  | CutResult
  | AttachedCut
  | { kind: 'guided'; plane: Plane }
  | { kind: 'overhang'; stats: OverhangStats }
  | { kind: 'supported'; results: SupportResult[]; autoPlaced: boolean }
  | { kind: 'repaired'; id: string; asset: MeshAsset; report: RepairReport; seal: boolean }
  | { kind: 'placed'; poses: PartPose[] }
  | { kind: 'exported'; files: File[] }
  | { kind: 'error'; message: string };
