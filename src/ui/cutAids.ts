import {
  BufferAttribute, BufferGeometry, DoubleSide, Group, LineBasicMaterial, LineSegments, Matrix4, Mesh,
  MeshBasicMaterial, Points, PointsMaterial, ShapeUtils, Vector2, Vector3,
} from 'three';
import { dot, planeFrame, pointOnPlane } from '../mesh/plane.ts';
import { outlineProblem } from '../mesh/shapeDraft.ts';
import type { OutlinePreview } from '../mesh/contour.worker.ts';
import type { IndexedMesh, Plane, ShapeCut, SuggestedSeam, Vec2, Vec3 } from '../mesh/types.ts';
import { shapeHandles } from './viewportTools.ts';

export type ConnectorMarker = { plane: Plane; uv: Vec2; width: number; valid: boolean | null; square: boolean };
const outlineColor = 0xa4d6ff, seamColor = 0xffedb6, nearColor = 0x9bdfff, farColor = 0xf9b77b;

function wires(group: Group, vertices: Float32Array | number[], color: number, opacity: number): void {
  if (!vertices.length) return;
  const positions = vertices instanceof Float32Array ? vertices : Float32Array.from(vertices);
  const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(positions, 3));
  const line = new LineSegments(geometry, new LineBasicMaterial({ color, opacity, transparent: true, depthWrite: false, depthTest: false }));
  line.renderOrder = 2;
  group.add(line);
}

function fill(group: Group, mesh: IndexedMesh, color: number, opacity: number): void {
  if (!mesh.indices.length) return;
  const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(mesh.positions, 3))
    .setIndex(new BufferAttribute(mesh.indices, 1));
  const panel = new Mesh(geometry, new MeshBasicMaterial({ color, opacity, transparent: true, side: DoubleSide, depthWrite: false }));
  group.add(panel);
}

function marker(group: Group, point: Vec3, color: number, size: number): void {
  const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(Float32Array.from(point), 3));
  const object = new Points(geometry, new PointsMaterial({ color, size, sizeAttenuation: false, depthWrite: false, depthTest: false }));
  object.renderOrder = 3;
  group.add(object);
}

/** This translucent overlay uses world millimeters, just like the worker's cut. */
export function addContour(group: Group, outline: OutlinePreview, showSeam: boolean): void {
  if (outline.fill) fill(group, outline.fill, outlineColor, 0.16);
  if (outline.edge) wires(group, outline.edge, outlineColor, 0.8);
  if (showSeam) wires(group, outline.seam, seamColor, 0.95);
}

/** Move cached draw geometry with the plane while the worker traces its next seam. */
export function moveContour(group: Group, from: Plane, to: Plane | null): void {
  const anchor = to?.region?.snap?.anchor;
  if (!to || !anchor || from === to) {
    group.matrix.identity();
    group.matrixWorldNeedsUpdate = true;
    return;
  }
  const at = (plane: Plane) => {
    const { u, v, n } = planeFrame(plane);
    const lift = plane.offset - dot(anchor, n);
    const normal = new Vector3(...n);
    return new Matrix4().makeBasis(new Vector3(...u), new Vector3(...v), normal)
      .setPosition(new Vector3(...anchor).addScaledVector(normal, lift));
  };
  group.matrix.multiplyMatrices(at(to), at(from).invert());
  group.matrixWorldNeedsUpdate = true;
}

export function addSuggestedSeams(group: Group, suggestions: SuggestedSeam[]): void {
  for (const { seam } of suggestions) wires(group, seam, 0xff988b, 1);
}

function chain(points: Vec3[], closed: boolean): number[] {
  const count = Math.max(0, points.length - Number(!closed));
  return Array.from({ length: count }, (_, i) => [...points[i], ...points[(i + 1) % points.length]]).flat();
}

/** Draw the surface anchors and the projected cutter volume in world millimeters. */
export function addShape(group: Group, shape: ShapeCut): void {
  const { plane, points, closed, near, far } = shape;
  const frame = planeFrame(plane);
  const at = (depth: number) => points.map((p) => pointOnPlane(frame, p, plane.offset + depth));
  wires(group, chain(shape.anchors ?? at(0), closed), seamColor, 0.95);
  for (const { key, point } of shapeHandles(shape)) {
    marker(group, point.toArray(), key === 'near' ? nearColor : key === 'far' ? farColor : key === 0 ? seamColor : 0xffffff,
      key === 0 || typeof key !== 'number' ? 11 : 8);
  }
  if (!closed || !Number.isFinite(near) || !Number.isFinite(far) || near >= far || outlineProblem(points)) return;
  const front = at(near), back = at(far);
  const indices = Uint32Array.from(ShapeUtils.triangulateShape(points.map(([x, y]) => new Vector2(x, y)), []).flat());
  fill(group, { positions: Float32Array.from(front.flat()), indices }, nearColor, 0.13);
  fill(group, { positions: Float32Array.from(back.flat()), indices }, farColor, 0.09);
  wires(group, chain(front, true), nearColor, 0.9);
  wires(group, chain(back, true), farColor, 0.75);
  wires(group, front.flatMap((p, i) => [...p, ...back[i]]), outlineColor, 0.4);
}

export function addConnectorMarker(group: Group, { plane, uv, width, valid, square }: ConnectorMarker): void {
  if (!Number.isFinite(width) || width <= 0) return;
  const frame = planeFrame(plane);
  const radius = width / 2 * (square ? Math.SQRT2 : 1), count = square ? 4 : 32;
  const points = Array.from({ length: count }, (_, i) => {
    const angle = Math.PI * 2 * i / count + (square ? Math.PI / 4 : 0);
    return pointOnPlane(frame, [uv[0] + radius * Math.cos(angle), uv[1] + radius * Math.sin(angle)], plane.offset);
  });
  const color = valid === false ? 0xff8276 : valid ? 0xa5ebba : seamColor;
  wires(group, chain(points, true), color, 1);
  marker(group, pointOnPlane(frame, uv, plane.offset), color, 8);
}
