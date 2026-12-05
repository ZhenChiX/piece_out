import { Euler, Group, MathUtils, Matrix4, PerspectiveCamera, Plane as RayPlane, Quaternion, Raycaster, Vector2, Vector3 } from 'three';
import type { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { TransformControls } from 'three/addons/controls/TransformControls.js';
import { dot, placePlane, planeFrame } from '../mesh/plane.ts';
import { centerOf, xyzDegrees } from '../mesh/transform.ts';
import type { FaceAnchor, PartPose, Plane, ScenePart, Vec3 } from '../mesh/types.ts';

export type Tool = 'move' | 'rotate' | 'size' | 'draw';
export type Pose = PartPose;
export type CutStroke = { plane: Plane; hits: Vec3[] };
export type ToolProps = {
  parts: ScenePart[]; selection: string[]; cutter: boolean; tool: Tool; plane: Plane | null; snap: boolean; locked: boolean;
  pickingFace: boolean;
  onFace: (face: FaceAnchor) => void;
  onSelect: (id: string | null, toggle: boolean) => void;
  onPose: (poses: Pose[]) => void;
  onPlane: (plane: Plane) => void;
  onPlaneDrag: (dragging: boolean) => void;
  onStroke: (stroke: CutStroke | null) => void;
};

type Bindings = {
  canvas: HTMLCanvasElement; camera: PerspectiveCamera; orbit: OrbitControls; gizmo: TransformControls; pivot: Group;
  props: () => ToolProps; corners: () => Vector3[]; pick: (ray: Raycaster, exact: boolean) => string | null;
  pickFace: (ray: Raycaster | null) => FaceAnchor | null;
  pickStroke: (ray: Raycaster) => Vector3 | null;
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
function groupPoses(parts: ScenePart[], start: Vector3, position: Vector3, turn: Quaternion): Pose[] {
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
  parts: ScenePart[]; plane: Plane | null; tool: Tool; kind: 'gizmo' | 'direct' | 'corner';
  opposite?: Vector3; screenPlane: RayPlane; point: Vector3; moved: boolean; poses?: Pose[];
};

/** Route one pointer to one owner. Camera gestures fall through to OrbitControls.
 * Model poses are drawn live and committed once on release. Cutter poses are reversible drafts. */
export function bindTools(binding: Bindings) {
  const { canvas, camera, orbit, pivot, gizmo } = binding;
  const ray = new Raycaster();
  let drag: Gesture | null = null;
  let stroke: { pointer: number; points: Vector2[] } | null = null;
  let click: { pointer: number; start: Vector2; toggle: boolean; moved: boolean } | null = null;
  let frame = 0;
  let hoverEvent: PointerEvent | null = null;
  const listeners = new AbortController();
  const options = { capture: true, signal: listeners.signal };

  /** Camera and gizmo raycasters receive identical canvas-relative coordinates. */
  function pointRay(event: PointerEvent): void {
    const box = canvas.getBoundingClientRect();
    const ndc = new Vector2(2 * (event.clientX - box.left) / box.width - 1, 1 - 2 * (event.clientY - box.top) / box.height);
    ray.setFromCamera(ndc, camera);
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

  /** Resolve modifier, corner, gizmo, part, and camera hits before the browser starts a drag. */
  function down(event: PointerEvent): void {
    if (event.button !== 0 || !event.isPrimary || drag || stroke) return;
    const props = binding.props();
    if (props.locked) return;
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
    if (gizmo.object && corner < 0 && !freeTurn) gizmo.pointerHover(null);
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
      screenPlane, point, parts: props.parts.filter((part) => props.selection.includes(part.id)), moved: false };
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
    if (!gesture.moved && gesture.plane) binding.props().onPlaneDrag(true);
    gesture.moved = true;
    pointRay(event);
    const { snap, onPlane } = binding.props();
    if (gesture.kind === 'corner') { resize(gesture, snap); return; }
    if (gesture.kind === 'gizmo') gizmo.pointerMove(null);
    else if (gesture.tool === 'size' && gesture.plane?.region) {
      const region = gesture.plane.region;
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
      if (snap) delta.round();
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
      } else binding.preview(gesture.parts);
    } else if (gesture.poses) binding.props().onPose(gesture.poses);
    if (gesture.plane && gesture.moved) binding.props().onPlaneDrag(false);
    binding.render();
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
    if (stroke?.pointer === event.pointerId) {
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
      if (drag || stroke || !hoverEvent || binding.props().locked) return;
      pointRay(hoverEvent);
      if (gizmo.object) gizmo.pointerHover(null);
      const { cutter, pickingFace, tool } = binding.props();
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
  function cancel(): void { click = null; finishStroke(true); finish(true); }
  canvas.addEventListener('pointercancel', cancel, options);
  canvas.addEventListener('lostpointercapture', (event) => { if (drag?.pointer === event.pointerId || stroke?.pointer === event.pointerId) cancel(); }, options);
  canvas.addEventListener('pointerleave', () => { hoverEvent = null; binding.hover(null); binding.pickFace(null); }, options);
  window.addEventListener('blur', cancel, { signal: listeners.signal });
  window.addEventListener('keydown', (event) => {
    if (!drag && !stroke) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); cancel(); }
    // Keep the gesture's target and tool stable until pointer release.
    else if (['g', 'r', 's', 'k', 'l', 'c', 'm', 't', 'f', 'p', 'o', 'e', 'i', 'home', 'enter', 'delete', 'backspace', 'z', 'y'].includes(event.key.toLowerCase())) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, options);
  return { dragging: () => Boolean(drag || stroke), dispose() { listeners.abort(); cancelAnimationFrame(frame); } };
}
