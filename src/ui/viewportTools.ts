import { Euler, Group, MathUtils, Matrix4, PerspectiveCamera, Plane as RayPlane, Quaternion, Raycaster, Vector2, Vector3 } from 'three';
import type { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { TransformControls } from 'three/addons/controls/TransformControls.js';
import { dot, placePlane, planeFrame, pointOnPlane, projectedRange } from '../mesh/plane.ts';
import { outlineMargin } from '../mesh/cutOutline.ts';
import { MAX_SHAPE_POINTS, setShapeAnchor } from '../mesh/shapeDraft.ts';
import type { SurfacePickResult } from '../mesh/surfacePick.worker.ts';
import { centerOf, xyzDegrees } from '../mesh/transform.ts';
import type { FaceAnchor, PartPose, Plane, ShapeCut, Vec2, Vec3 } from '../mesh/types.ts';
import { sceneBounds } from './scene.ts';
import type { ViewportPart } from './scene.ts';

export type Tool = 'move' | 'rotate' | 'size' | 'draw';
export type Pose = PartPose;
export type CutStroke = { plane: Plane; hits: Vec3[] };
export type CutAction = 'seam' | 'add-seam' | 'connector' | 'shape';
export type ToolProps = {
  parts: ViewportPart[]; selection: string[]; cutter: boolean; tool: Tool; plane: Plane | null; snap: boolean; locked: boolean;
  pickingFace: boolean;
  onFace: (face: FaceAnchor) => void;
  onSelect: (id: string | null, toggle: boolean) => void;
  onPose: (poses: Pose[]) => void;
  onPlane: (plane: Plane) => void;
  onPlaneDrag: (dragging: boolean) => void;
  onStroke: (stroke: CutStroke | null) => void;
  cutAction: CutAction | null;
  shape: ShapeCut | null;
  contourMargin: number;
  onMargin: (value: number) => void;
  onSeam: (hit: Vec3 | null) => void;
  onConnector: (position: Vec2) => void;
  onShape: (shape: ShapeCut) => void;
  onCloseShape: () => void;
  onShapeMiss: (reason: 'background' | 'occluded' | 'unavailable') => void;
  surfaceStatus: 'idle' | 'preparing' | 'ready' | 'error';
  pickSurface: (ray: Raycaster) => Promise<SurfacePickResult>;
};

type Bindings = {
  canvas: HTMLCanvasElement; camera: PerspectiveCamera; orbit: OrbitControls; gizmo: TransformControls; pivot: Group;
  props: () => ToolProps; corners: () => Vector3[]; pick: (ray: Raycaster, exact: boolean) => string | null;
  pickFace: (ray: Raycaster | null) => FaceAnchor | null;
  pickStroke: (ray: Raycaster) => Vector3 | null;
  previewConnector: (position: Vec2 | null) => void;
  trace: (points: Vector2[]) => void;
  hover: (id: string | null) => void; preview: (poses: Pose[]) => void; render: () => void;
};

/** Convert stored XYZ degrees to the render transform without changing the worker data. */
export function xyzQuaternion(degrees: Vec3): Quaternion {
  return new Quaternion().setFromEuler(new Euler(...degrees.map(MathUtils.degToRad) as Vec3, 'XYZ'));
}

/** The worker consumes XYZ angles in degrees, independently of the current camera. */
function degreesOf(quaternion: Quaternion): Vec3 {
  return xyzDegrees(new Matrix4().makeRotationFromQuaternion(quaternion).elements);
}

/** Rotate each source pivot around the selection center and translate the group as a rigid body. */
function groupPoses(parts: ViewportPart[], start: Vector3, position: Vector3, turn: Quaternion): Pose[] {
  return parts.map((part) => {
    const center = new Vector3(...centerOf(part.asset.inspection.bounds));
    const pivot = center.clone().add(new Vector3(...part.translation));
    const translation = pivot.sub(start).applyQuaternion(turn).add(position).sub(center);
    return { id: part.id, translation: translation.toArray(),
      rotation: degreesOf(turn.clone().multiply(xyzQuaternion(part.rotation))) };
  });
}

type Gesture = {
  pointer: number; start: Vector2; origin: Vector3; rotation: Quaternion;
  parts: ViewportPart[]; plane: Plane | null; tool: Tool; kind: 'gizmo' | 'direct' | 'corner';
  opposite?: Vector3; screenPlane: RayPlane; point: Vector3; moved: boolean; poses?: Pose[];
  margin: number;
};

export type ShapeHandle = { key: number | 'near' | 'far'; point: Vector3 };
/** Vertex handles follow real surface hits. Depth handles follow the cutter ends. */
export function shapeHandles(shape: ShapeCut): ShapeHandle[] {
  const { plane, points, near, far, closed } = shape;
  const frame = planeFrame(plane);
  const handle = (key: ShapeHandle['key'], point: Vec2, depth = 0) =>
    ({ key, point: new Vector3(...pointOnPlane(frame, point, plane.offset + depth)) });
  const handles = points.map((point, i) => shape.anchors?.[i]
    ? { key: i, point: new Vector3(...shape.anchors[i]) } : handle(i, point));
  if (closed) {
    const x = points.map(([u]) => u), y = points.map(([, v]) => v);
    const mid = (Math.min(...y) + Math.max(...y)) / 2;
    const gap = Math.max(0.15, (Math.max(...x) - Math.min(...x)) * 0.06);
    handles.push(handle('near', [Math.min(...x) - gap, mid], near), handle('far', [Math.max(...x) + gap, mid], far));
  }
  return handles;
}

/** Route one pointer to one owner. Camera gestures fall through to OrbitControls.
 * Model poses are drawn live and committed once on release. Cutter poses are reversible drafts. */
export function bindTools(binding: Bindings) {
  const { canvas, camera, orbit, pivot, gizmo } = binding;
  const ray = new Raycaster();
  let drag: Gesture | null = null;
  let stroke: { pointer: number; points: Vector2[] } | null = null;
  let click: { pointer: number; start: Vector2; toggle: boolean; moved: boolean } | null = null;
  let cutPick: { pointer: number; action: CutAction; start: Vector2; shape: ShapeCut | null; handle?: ShapeHandle; moved: boolean } | null = null;
  let placingPoint: object | null = null;
  let checkingHover = false;
  let frame = 0;
  let hoverEvent: PointerEvent | null = null;
  const listeners = new AbortController();
  const options = { capture: true, signal: listeners.signal };

  /** Camera and gizmo raycasters receive identical canvas-relative coordinates. */
  function pointRay(event: PointerEvent): void {
    const box = canvas.getBoundingClientRect();
    const ndc = new Vector2(2 * (event.clientX - box.left) / box.width - 1, 1 - 2 * (event.clientY - box.top) / box.height);
    camera.updateMatrixWorld();
    ray.setFromCamera(ndc, camera);
    // Camera clips are view-space depths. The surface worker uses distance along the ray.
    const alongView = ray.ray.direction.dot(camera.getWorldDirection(new Vector3()));
    ray.near = camera.near / alongView;
    ray.far = camera.far / alongView;
    gizmo.getRaycaster().setFromCamera(ndc, camera);
  }

  /** Local corners take precedence even where they overlap a model or gizmo in projection. */
  function cornerAt(event: PointerEvent): number {
    const box = canvas.getBoundingClientRect();
    return binding.corners().findIndex((corner) => {
      const p = corner.clone().project(camera);
      return Math.abs(p.z) <= 1 && Math.hypot(box.left + (p.x + 1) * box.width / 2 - event.clientX,
        box.top + (1 - p.y) * box.height / 2 - event.clientY) <= 12;
    });
  }

  function shapeHandleAt(event: PointerEvent, shape: ShapeCut): ShapeHandle | undefined {
    const box = canvas.getBoundingClientRect();
    return shapeHandles(shape).find(({ point }) => {
      const p = point.clone().project(camera);
      return Math.abs(p.z) <= 1 && Math.hypot(box.left + (p.x + 1) * box.width / 2 - event.clientX,
        box.top + (1 - p.y) * box.height / 2 - event.clientY) <= 11;
    });
  }

  /** The first confirmed hit fixes the sketch frame. Each later hit is projected
   * into that frame while retaining its original world point for the handle. */
  function startShape(props: ToolProps, hit: Vec3, u: Vector3, normal: Vector3): void {
    const bounds = sceneBounds(props.parts.filter(({ id }) => props.selection.includes(id)));
    if (!bounds) return;
    const v = normal.clone().cross(u);
    const [low, high] = projectedRange(bounds, normal.toArray());
    const offset = dot(hit, normal.toArray());
    const plane: Plane = { axis: 'Z', offset, rotation: xyzDegrees(new Matrix4().makeBasis(u, v, normal).elements) };
    const span = high - low;
    props.onShape(setShapeAnchor({ plane, points: [], near: -Math.max(0.25, span * 0.025),
      far: Math.max(0.5, Math.min(span * 0.26, high - offset + 0.1)), closed: false, fitDepth: true }, hit));
  }

  function pickOnPlane(plane: Plane): Vec2 | null {
    const { n, u, v } = planeFrame(plane);
    const hit = ray.ray.intersectPlane(new RayPlane(new Vector3(...n), -plane.offset), new Vector3());
    return hit ? [dot(hit.toArray(), u), dot(hit.toArray(), v)] : null;
  }

  /** Resolve modifier, corner, gizmo, part, and camera hits before the browser starts a drag. */
  function down(event: PointerEvent): void {
    if (event.button !== 0 || !event.isPrimary || drag || stroke || cutPick) return;
    const props = binding.props();
    if (props.locked) return;
    if (props.cutAction) {
      if (props.cutAction === 'shape' && placingPoint) return;
      const handle = props.cutAction === 'shape' && props.shape ? shapeHandleAt(event, props.shape) : undefined;
      if (props.cutAction === 'shape' && props.shape?.closed && !handle) return;
      cutPick = { action: props.cutAction, pointer: event.pointerId, start: new Vector2(event.clientX, event.clientY),
        shape: props.shape, handle, moved: false };
      click = null;
      event.stopImmediatePropagation();
      canvas.setPointerCapture(event.pointerId);
      orbit.enabled = false;
      return;
    }
    if (props.cutter && props.tool === 'draw') {
      const box = canvas.getBoundingClientRect();
      stroke = { pointer: event.pointerId, points: [new Vector2(event.clientX - box.left, event.clientY - box.top)] };
      click = null;
      event.stopImmediatePropagation();
      canvas.setPointerCapture(event.pointerId);
      orbit.enabled = false;
      canvas.style.cursor = 'crosshair';
      return;
    }
    pointRay(event);
    const start = new Vector2(event.clientX, event.clientY);
    const toggle = event.shiftKey && !props.cutter;
    click = { pointer: event.pointerId, start, toggle, moved: false };
    // Shift always reaches the mesh beneath the handles, including at the pivot.
    if (toggle || !props.selection.length || props.pickingFace) return;
    const plane = props.cutter ? props.plane : null;
    if (props.cutter && !plane) return;
    const freeTurn = Boolean(plane && event.shiftKey);
    const corner = plane?.region && !freeTurn ? cornerAt(event) : -1;
    if (gizmo.object && corner < 0 && !freeTurn) {
      gizmo.getHelper().updateMatrixWorld(true);
      gizmo.pointerHover(null);
    }
    const handle = Boolean(gizmo.object && gizmo.axis && corner < 0 && !freeTurn);
    const hit = !plane && !handle ? binding.pick(ray, true) : null;
    if (!plane && !handle && (!hit || !props.selection.includes(hit))) return;
    const origin = pivot.position.clone();
    const screenPlane = new RayPlane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new Vector3()), origin);
    const point = ray.ray.intersectPlane(screenPlane, new Vector3());
    if (!point) return;
    drag = { pointer: event.pointerId, start, origin, rotation: pivot.quaternion.clone(), plane, tool: freeTurn ? 'rotate' : props.tool,
      kind: corner >= 0 ? 'corner' : handle ? 'gizmo' : 'direct',
      opposite: corner >= 0 ? binding.corners()[(corner + 2) % 4].clone() : undefined,
      screenPlane, point, parts: props.parts.filter((part) => props.selection.includes(part.id)), moved: false,
      margin: props.contourMargin };
    click = null;
    event.stopImmediatePropagation();
    canvas.setPointerCapture(event.pointerId);
    orbit.enabled = false;
    binding.hover(null);
    if (handle) gizmo.pointerDown(null);
    canvas.style.cursor = 'grabbing';
  }

  /** Project a dragged corner onto the tilted physical plane and keep its opposite corner fixed. */
  function resize(gesture: Gesture, snap: boolean): void {
    const plane = gesture.plane!, region = plane.region!;
    const { n, u, v } = planeFrame(plane);
    const point = ray.ray.intersectPlane(new RayPlane(new Vector3(...n), -plane.offset), new Vector3());
    if (!point || point.distanceTo(gesture.opposite!) > 2_000_000) return;
    const a = gesture.opposite!.toArray(), b = point.toArray();
    const fromU = dot(a, u), fromV = dot(a, v);
    const step = (value: number) => snap ? Math.round(value) : value;
    const toU = fromU + step(dot(b, u) - fromU), toV = fromV + step(dot(b, v) - fromV);
    binding.props().onPlane({ ...plane, region: { ...region, u: (fromU + toU) / 2, v: (fromV + toV) / 2,
      width: Math.max(0.001, Math.abs(toU - fromU)), height: Math.max(0.001, Math.abs(toV - fromV)) } });
  }

  /** A face drag uses the camera plane for movement or the camera's right/up axes for free rotation. */
  function move(event: PointerEvent): void {
    if (cutPick?.pointer === event.pointerId) {
      event.stopImmediatePropagation();
      const { shape, handle, start } = cutPick;
      const dx = event.clientX - start.x, dy = event.clientY - start.y;
      if (!cutPick.moved && Math.hypot(dx, dy) < 4) return;
      const props = binding.props();
      if (!cutPick.moved && shape && handle && typeof handle.key !== 'number') props.onPlaneDrag(true);
      cutPick.moved = true;
      if (shape && handle) {
        pointRay(event);
        if (typeof handle.key !== 'number') {
          const normal = new Vector3(...planeFrame(shape.plane).n);
          const screen = handle.point.clone().add(normal).project(camera).sub(handle.point.clone().project(camera));
          const direction = new Vector2(screen.x * canvas.clientWidth / 2, -screen.y * canvas.clientHeight / 2);
          const step = direction.lengthSq() >= 9 ? new Vector2(dx, dy).dot(direction) / direction.lengthSq()
            : -dy * 2 * handle.point.distanceTo(camera.position) * Math.tan(MathUtils.degToRad(camera.fov / 2)) / canvas.clientHeight;
          const depth = shape[handle.key] + step;
          if (Number.isFinite(depth)) props.onShape({ ...shape, fitDepth: false,
            [handle.key]: handle.key === 'near' ? Math.min(depth, shape.far - 0.02) : Math.max(depth, shape.near + 0.02) });
        } else canvas.style.cursor = 'grabbing';
      } else if (cutPick.action === 'connector' && props.plane) {
        pointRay(event);
        binding.previewConnector(pickOnPlane(props.plane));
      }
      return;
    }
    if (stroke?.pointer === event.pointerId) {
      event.stopImmediatePropagation();
      const box = canvas.getBoundingClientRect();
      const point = new Vector2(event.clientX - box.left, event.clientY - box.top);
      if (point.distanceTo(stroke.points.at(-1)!) >= 3) {
        if (stroke.points.length >= 256) stroke.points = stroke.points.filter((_, i) => i % 2 === 0);
        stroke.points.push(point);
        binding.trace(stroke.points);
      }
      return;
    }
    const gesture = drag;
    if (!gesture || gesture.pointer !== event.pointerId) {
      if (click && Math.hypot(event.clientX - click.start.x, event.clientY - click.start.y) > 4) click.moved = true;
      if (!event.buttons) scheduleHover(event);
      else if (binding.props().pickingFace) binding.pickFace(null);
      return;
    }
    event.stopImmediatePropagation();
    const dx = event.clientX - gesture.start.x, dy = event.clientY - gesture.start.y;
    if (!gesture.moved && Math.hypot(dx, dy) < 3) return;
    const marginOnly = gesture.tool === 'size' && gesture.plane?.region?.snap;
    if (!gesture.moved && gesture.plane && !marginOnly) binding.props().onPlaneDrag(true);
    gesture.moved = true;
    pointRay(event);
    const { snap, onPlane } = binding.props();
    if (gesture.kind === 'corner') { resize(gesture, snap); return; }
    if (gesture.kind === 'gizmo') gizmo.pointerMove(null);
    else if (gesture.tool === 'size' && gesture.plane?.region) {
      const region = gesture.plane.region;
      if (region.snap) {
        const scale = Math.max(region.width, region.height) / 220;
        binding.props().onMargin(MathUtils.clamp(gesture.margin + (dx - dy) * scale, outlineMargin.min, outlineMargin.max));
        return;
      }
      const scale = Math.exp(MathUtils.clamp((dx - dy) / 160, -7, 7));
      const size = (value: number) => Math.max(0.001, snap ? Math.round(value * scale) : value * scale);
      onPlane({ ...gesture.plane, region: { ...region, width: size(region.width), height: size(region.height) } });
      return;
    } else if (gesture.tool === 'rotate') {
      const axis = new Vector3(dy, dx, 0).normalize().applyQuaternion(camera.quaternion);
      const angle = Math.hypot(dx, dy) * Math.PI / Math.max(150, canvas.clientHeight / 2);
      const step = Math.PI / 12;
      pivot.quaternion.setFromAxisAngle(axis, snap ? Math.round(angle / step) * step : angle).multiply(gesture.rotation);
    } else {
      const point = ray.ray.intersectPlane(gesture.screenPlane, new Vector3());
      if (!point) return;
      const delta = point.sub(gesture.point);
      if (gesture.plane?.region?.snap) {
        const normal = new Vector3(...planeFrame(gesture.plane).n);
        const headOn = Math.abs(normal.dot(camera.getWorldDirection(new Vector3()))) > 0.94;
        const vertical = -dy * 2 * gesture.origin.distanceTo(camera.position) * Math.tan(MathUtils.degToRad(camera.fov / 2)) / canvas.clientHeight;
        const distance = headOn ? vertical : delta.dot(normal);
        delta.copy(normal).multiplyScalar(snap ? Math.round(distance) : distance);
      } else if (snap) delta.round();
      pivot.position.copy(gesture.origin).add(delta);
    }
    if (gesture.plane) {
      onPlane(placePlane(gesture.plane, pivot.position.toArray(), degreesOf(pivot.quaternion)));
    } else {
      if (gesture.tool === 'move') {
        const delta = pivot.position.clone().sub(gesture.origin);
        gesture.poses = gesture.parts.map((part) => ({ id: part.id, rotation: part.rotation,
          translation: new Vector3(...part.translation).add(delta).toArray() }));
      } else {
        const turn = pivot.quaternion.clone().multiply(gesture.rotation.clone().invert());
        gesture.poses = groupPoses(gesture.parts, gesture.origin, pivot.position, turn);
      }
      binding.preview(gesture.poses);
    }
    binding.render();
  }

  /** Release capture, then either publish one gesture or restore its exact starting pose. */
  function finish(cancelled: boolean): void {
    const gesture = drag;
    if (!gesture) return;
    drag = null;
    if (gesture.kind === 'gizmo') gizmo.pointerUp(null);
    if (canvas.hasPointerCapture(gesture.pointer)) canvas.releasePointerCapture(gesture.pointer);
    orbit.enabled = true;
    canvas.style.cursor = '';
    if (cancelled) {
      pivot.position.copy(gesture.origin);
      pivot.quaternion.copy(gesture.rotation);
      if (gesture.plane) {
        if (gesture.moved) binding.props().onPlane(gesture.plane);
        if (gesture.tool === 'size' && gesture.plane.region?.snap) binding.props().onMargin(gesture.margin);
      } else binding.preview(gesture.parts);
    } else if (gesture.poses) binding.props().onPose(gesture.poses);
    if (gesture.plane && gesture.moved) binding.props().onPlaneDrag(false);
    binding.render();
  }

  /** Resolve the release against the original surface even through a cut preview.
   * A miss leaves the existing sketch and depth intact. */
  function placePoint(shape: ShapeCut | null, index?: number): void {
    const props = binding.props();
    const normal = camera.getWorldDirection(new Vector3());
    const u = new Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    const pending = {};
    placingPoint = pending;
    void props.pickSurface(ray).then((hit) => {
      if (placingPoint !== pending || listeners.signal.aborted) return;
      placingPoint = null;
      const current = binding.props();
      if (current.cutAction === 'shape' && current.shape === shape) {
        if (hit.kind === 'surface') {
          if (shape) current.onShape(setShapeAnchor(shape, hit.point, index));
          else startShape(current, hit.point, u, normal);
        } else current.onShapeMiss(hit.kind);
      }
      if (hoverEvent) scheduleHover(hoverEvent);
    });
  }

  /** Resolve cut-specific clicks before selection or orbit shortcuts. */
  function finishCutPick(event?: PointerEvent): void {
    const gesture = cutPick;
    if (!gesture) return;
    cutPick = null;
    if (canvas.hasPointerCapture(gesture.pointer)) canvas.releasePointerCapture(gesture.pointer);
    orbit.enabled = true;
    const props = binding.props();
    const vertexDrag = gesture.moved && typeof gesture.handle?.key === 'number';
    if (gesture.action === 'connector') binding.previewConnector(null);
    if (gesture.shape && gesture.handle && gesture.moved && !vertexDrag) {
      if (!event) props.onShape(gesture.shape);
      props.onPlaneDrag(false);
    }
    if (!event || props.cutAction !== gesture.action) return;
    pointRay(event);
    if (gesture.action === 'seam' || gesture.action === 'add-seam') {
      if (!gesture.moved) props.onSeam(binding.pickStroke(ray)?.toArray() ?? null);
    } else if (gesture.action === 'connector') {
      const uv = props.plane && pickOnPlane(props.plane);
      if (uv) props.onConnector(uv);
    } else if (gesture.moved && gesture.shape && typeof gesture.handle?.key === 'number') {
      placePoint(gesture.shape, gesture.handle.key);
    } else if (!gesture.moved) {
      const shape = props.shape;
      if (!shape) placePoint(null);
      else if (!shape.closed) {
        if (gesture.handle?.key === 0 && shape.points.length >= 3) props.onCloseShape();
        else if (!gesture.handle && shape.points.length < MAX_SHAPE_POINTS) placePoint(shape);
      }
    }
  }

  /** Pick a bounded number of points along the drawn path. The view direction supplies
   * depth for a straight stroke. The worker fits the region from the authoritative mesh. */
  function finishStroke(cancelled: boolean): void {
    const gesture = stroke;
    if (!gesture) return;
    stroke = null;
    binding.trace([]);
    if (canvas.hasPointerCapture(gesture.pointer)) canvas.releasePointerCapture(gesture.pointer);
    orbit.enabled = true;
    if (cancelled || !binding.props().cutter || binding.props().tool !== 'draw') return;
    const { points } = gesture;
    if (points[0].distanceTo(points.at(-1)!) < 12) { binding.props().onStroke(null); return; }
    const cumulative = [0];
    for (let i = 1; i < points.length; i++) cumulative.push(cumulative[i - 1] + points[i].distanceTo(points[i - 1]));
    const length = cumulative.at(-1)!;
    const hits: Vector3[] = [];
    let segment = 1;
    const box = canvas.getBoundingClientRect();
    for (let i = 0; i <= 16; i++) {
      const distance = length * i / 16;
      while (segment < points.length - 1 && cumulative[segment] < distance) segment++;
      const fraction = (distance - cumulative[segment - 1]) / (cumulative[segment] - cumulative[segment - 1]);
      const p = points[segment - 1].clone().lerp(points[segment], fraction);
      ray.setFromCamera(new Vector2(2 * p.x / box.width - 1, 1 - 2 * p.y / box.height), camera);
      const hit = binding.pickStroke(ray);
      if (hit) hits.push(hit);
    }
    if (hits.length < 2) { binding.props().onStroke(null); return; }
    const u = hits.at(-1)!.clone().sub(hits[0]).normalize();
    const normal = u.clone().cross(camera.getWorldDirection(new Vector3())).normalize();
    if (normal.lengthSq() < 0.5) { binding.props().onStroke(null); return; }
    const v = normal.clone().cross(u);
    const center = hits.reduce((sum, point) => sum.add(point), new Vector3()).multiplyScalar(1 / hits.length);
    const rotation = xyzDegrees(new Matrix4().makeBasis(u, v, normal).elements);
    binding.props().onStroke({ plane: { axis: 'Z', rotation, offset: normal.dot(center) }, hits: hits.map((point) => point.toArray()) });
  }

  /** A short click on one member of a multi-selection makes that part the single target. */
  function up(event: PointerEvent): void {
    if (cutPick?.pointer === event.pointerId) {
      event.stopImmediatePropagation();
      finishCutPick(event);
    } else if (stroke?.pointer === event.pointerId) {
      event.stopImmediatePropagation();
      finishStroke(false);
    } else if (drag?.pointer === event.pointerId) {
      event.stopImmediatePropagation();
      const single = !drag.moved && drag.kind === 'direct' && !drag.plane && drag.parts.length > 1;
      finish(false);
      if (single) {
        pointRay(event);
        binding.props().onSelect(binding.pick(ray, true), false);
      }
    } else if (click?.pointer === event.pointerId) {
      const candidate = click;
      click = null;
      const props = binding.props();
      if (!candidate.moved && !props.locked && !props.cutter) {
        pointRay(event);
        if (props.pickingFace) {
          const face = binding.pickFace(ray);
          if (face && props.selection.includes(face.id)) props.onFace(face);
        } else props.onSelect(binding.pick(ray, true), candidate.toggle);
      }
    }
  }

  /** Hover uses the bounded preview and is coalesced to at most one raycast per animation frame. */
  function scheduleHover(event: PointerEvent): void {
    hoverEvent = event;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (drag || stroke || cutPick || placingPoint || !hoverEvent || binding.props().locked) return;
      pointRay(hoverEvent);
      if (gizmo.object) gizmo.pointerHover(null);
      const { cutter, pickingFace, tool, cutAction, shape } = binding.props();
      if (cutAction) {
        if (cutAction !== 'shape') canvas.style.cursor = 'crosshair';
        else if (shape && shapeHandleAt(hoverEvent, shape)) canvas.style.cursor = 'grab';
        else if (shape?.closed) canvas.style.cursor = '';
        else if (binding.props().surfaceStatus !== 'ready') canvas.style.cursor = 'progress';
        else if (!checkingHover) {
          const current = hoverEvent;
          checkingHover = true;
          void binding.props().pickSurface(ray).then((hit) => {
            checkingHover = false;
            if (listeners.signal.aborted || binding.props().cutAction !== 'shape') return;
            if (current === hoverEvent && !cutPick && !placingPoint) canvas.style.cursor = hit.kind === 'surface' ? 'crosshair' : 'not-allowed';
            else if (hoverEvent) scheduleHover(hoverEvent);
          });
        }
        return;
      }
      if (cutter && tool === 'draw') {
        canvas.style.cursor = 'crosshair';
        return;
      }
      if (pickingFace) {
        canvas.style.cursor = binding.pickFace(ray) ? 'crosshair' : 'grab';
        return;
      }
      const id = cutter ? null : binding.pick(ray, false);
      binding.hover(id);
      canvas.style.cursor = cutter || gizmo.object && gizmo.axis ? 'grab' : id ? 'pointer' : '';
    });
  }

  canvas.addEventListener('pointerdown', down, options);
  canvas.addEventListener('pointermove', move, options);
  canvas.addEventListener('pointerup', up, options);
  function cancel(): void {
    click = null;
    placingPoint = null;
    finishCutPick();
    finishStroke(true);
    finish(true);
  }
  canvas.addEventListener('pointercancel', cancel, options);
  canvas.addEventListener('lostpointercapture', (event) => {
    if (drag?.pointer === event.pointerId || stroke?.pointer === event.pointerId || cutPick?.pointer === event.pointerId) cancel();
  }, options);
  canvas.addEventListener('pointerleave', () => { hoverEvent = null; binding.hover(null); binding.pickFace(null); }, options);
  window.addEventListener('blur', cancel, { signal: listeners.signal });
  window.addEventListener('keydown', (event) => {
    if (!drag && !stroke && !cutPick && !placingPoint) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); cancel(); }
    // Keep the gesture's target and tool stable until pointer release.
    else if (['g', 'r', 's', 'k', 'q', 'l', 'c', 'm', 't', 'f', 'p', 'o', 'e', 'i', 'home', 'enter', 'delete', 'backspace', 'z', 'y'].includes(event.key.toLowerCase())) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, options);
  return { dragging: () => Boolean(drag || stroke || cutPick), dispose() { listeners.abort(); cancelAnimationFrame(frame); } };
}
