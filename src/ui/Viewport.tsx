import { useEffect, useRef, useState } from 'react';
import {
  AmbientLight, Box3, BufferAttribute, BufferGeometry, Color, DirectionalLight, DoubleSide, EdgesGeometry,
  GridHelper, Group, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  PerspectiveCamera, Plane as MathPlane, Points, PointsMaterial, Raycaster, Scene, Sphere, Vector2, Vector3, WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { centerOf } from '../mesh/transform.ts';
import { axisIndex, planeAxes } from '../mesh/types.ts';
import type { Bounds, CutRegion, Detail, MeshAsset, Plane, Preview, ScenePart, Vec3 } from '../mesh/types.ts';
import { sceneBounds } from './scene.ts';

export type Quality = 'Auto' | 'Full' | 'Fast';
const FULL_PREVIEW_TRIANGLES = 3_000_000;
const FAST_ORBIT_TRIANGLES = 1_000_000;
const NEUTRAL = 0xbabdb3, POSITIVE = 0xeeb17a, NEGATIVE = 0x81c8b8, SELECTED = 0xffc37f;

type Props = {
  parts: ScenePart[];
  selection: string[];
  plane: Plane | null;
  quality: Quality;
  rotating: boolean;
  locked: boolean;
  frame: number;
  onSelect: (id: string | null, toggle: boolean) => void;
  onRotate: (id: string, degrees: Vec3) => void;
  onResizeRegion: (region: CutRegion) => void;
};
type Display = Mesh<BufferGeometry, MeshStandardMaterial> | Points<BufferGeometry, PointsMaterial>;
type ViewPart = { group: Group; fast: Display; full: Display; asset: MeshAsset };
type ViewState = {
  renderer: WebGLRenderer;
  camera: PerspectiveCamera;
  controls: OrbitControls;
  rotation: TransformControls;
  models: Group;
  parts: Map<string, ViewPart>;
  plane: Group;
  floor: GridHelper | null;
  corners: Vector3[];
  orbiting: boolean;
  render: () => void;
};

/** Release individual GPU buffers when a part leaves the scene. */
function disposeDisplay(display: Display): void {
  display.geometry.dispose();
  display.material.dispose();
}

/** Remove the old plane and its outline before drawing the current cut rectangle. */
function clearPlane(group: Group): void {
  group.traverse((object) => {
    if (object instanceof Mesh || object instanceof LineSegments || object instanceof Points) {
      object.geometry.dispose();
      object.material.dispose();
    }
  });
  group.clear();
}

/** Create draw buffers from transferred data and reuse the worker's model bounds. */
function display(mesh: Preview | Detail, bounds: Bounds, size: number): Display {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(mesh.positions, 3));
  geometry.boundingBox = new Box3(new Vector3(...bounds.min), new Vector3(...bounds.max));
  geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new Sphere());
  if ('mode' in mesh && mesh.mode === 'points') {
    return new Points(geometry, new PointsMaterial({ size: size / 170 }));
  }
  geometry.setIndex(new BufferAttribute(mesh.indices, 1));
  if ('normals' in mesh) geometry.setAttribute('normal', new BufferAttribute(mesh.normals, 3));
  return new Mesh(geometry, new MeshStandardMaterial({
    flatShading: !('normals' in mesh), side: DoubleSide, roughness: 0.82,
  }));
}

/** Draw fast and full representations around the same source pivot. */
function createView(part: ScenePart): ViewPart {
  const { inspection } = part.asset;
  const { bounds } = inspection;
  const size = Math.max(...bounds.max.map((value, axis) => value - bounds.min[axis]), 0.001);
  const fast = display(inspection.preview, bounds, size);
  const full = display(inspection.detail, bounds, size);
  const group = new Group();
  const center = new Vector3(...centerOf(bounds));
  group.position.copy(center);
  fast.position.copy(center).negate();
  full.position.copy(center).negate();
  group.add(fast, full);
  return { group, fast, full, asset: part.asset };
}

/** Auto mode favors selected parts when the full scene exceeds the draw budget. */
function applyQuality(state: ViewState, { parts, selection, quality }: Props): void {
  const orbitIsDense = state.orbiting &&
    parts.reduce((sum, part) => sum + part.asset.inspection.triangles, 0) > FAST_ORBIT_TRIANGLES;
  let trianglesLeft = FULL_PREVIEW_TRIANGLES;
  const ordered = [...parts].sort((a, b) => Number(selection.includes(b.id)) - Number(selection.includes(a.id)));
  for (const part of ordered) {
    const view = state.parts.get(part.id);
    if (!view) continue;
    const triangles = part.asset.inspection.triangles;
    const full = quality === 'Full' || (quality === 'Auto' && !orbitIsDense && triangles <= trianglesLeft);
    view.full.visible = full;
    view.fast.visible = !full;
    if (full) trianglesLeft -= triangles;
  }
}

/** Draw the physical plane in world millimeters. Zooming the camera leaves its scope unchanged. */
function drawPlane(group: Group, plane: Plane | null, bounds: Bounds | null): Vector3[] {
  clearPlane(group);
  if (!plane || !bounds || !Number.isFinite(plane.offset)) return [];
  const [u, v] = planeAxes[plane.axis];
  const normal = axisIndex[plane.axis];
  const center = centerOf(bounds);
  const local = plane.region;
  if (local) {
    center[u] = local.u;
    center[v] = local.v;
  }
  center[normal] = plane.offset;
  const size = Math.max(...bounds.max.map((value, i) => value - bounds.min[i]), 0.001);
  const width = local?.width ?? size * 1.32;
  const height = local?.height ?? size * 1.32;
  if (![...center, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return [];
  const vertices = new Float32Array(12);
  for (let i = 0; i < 4; i++) {
    vertices.set(center, i * 3);
    vertices[i * 3 + u] += (i === 0 || i === 3 ? -1 : 1) * width / 2;
    vertices[i * 3 + v] += (i < 2 ? -1 : 1) * height / 2;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(vertices, 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const panel = new Mesh(geometry, new MeshBasicMaterial({
    color: local ? 0xa4d6ff : 0xf5a45d, transparent: true, opacity: 0.23, depthWrite: false, side: DoubleSide,
  }));
  panel.add(new LineSegments(new EdgesGeometry(geometry), new LineBasicMaterial({ color: local ? 0xa4d6ff : 0xf5a45d })));
  group.add(panel);
  if (!local) return [];
  const handles = new BufferGeometry();
  handles.setAttribute('position', new BufferAttribute(vertices, 3));
  const dots = new Points(handles, new PointsMaterial({
    color: 0xb5e1ff, size: 10, sizeAttenuation: false, depthTest: false, transparent: true,
  }));
  dots.renderOrder = 3;
  group.add(dots);
  return Array.from({ length: 4 }, (_, i) => new Vector3().fromArray(vertices, i * 3));
}

/** Reset the camera to a framed isometric view, including narrow window layouts. */
function frameBounds(state: ViewState, bounds: Bounds | null): void {
  const center = new Vector3(...(bounds ? centerOf(bounds) : [0, 0, 0]));
  const size = bounds ? Math.max(...bounds.max.map((value, i) => value - bounds.min[i]), 0.001) : 40;
  const distance = Math.max(1, 0.9 / state.camera.aspect) * size;
  state.camera.near = size / 10_000;
  state.camera.far = size * 1_000;
  state.camera.updateProjectionMatrix();
  state.controls.target.copy(center);
  state.camera.position.copy(center).add(new Vector3(1.27, -1.82, 1.25).multiplyScalar(distance));
  state.controls.minDistance = size * 0.03;
  state.controls.maxDistance = size * 80;
  state.controls.update();
}

/** Render one scene with independent camera controls, picking, and object rotation. */
export function Viewport(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const graph = useRef<ViewState | null>(null);
  const latest = useRef(props);
  const [unavailable, setUnavailable] = useState(false);
  latest.current = props;

  useEffect(() => {
    const element = host.current!;
    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({ antialias: true });
    } catch {
      setUnavailable(true);
      return;
    }
    const scene = new Scene();
    scene.background = new Color(0x1b1e1a);
    const camera = new PerspectiveCamera(40, 1, 0.01, 10_000);
    camera.up.set(0, 0, 1);
    const controls = new OrbitControls(camera, renderer.domElement);
    const rotation = new TransformControls(camera, renderer.domElement);
    rotation.setMode('rotate');
    rotation.setSize(0.75);
    const models = new Group();
    const plane = new Group();
    const key = new DirectionalLight(0xfff4df, 2.5);
    const fill = new DirectionalLight(0xc7d5ee, 1.1);
    key.position.set(3, -5, 7);
    fill.position.set(-5, 5, 1);
    scene.add(new AmbientLight(0xe0e8db, 1.15), key, fill, models, plane, rotation.getHelper());
    const state: ViewState = {
      renderer, camera, controls, rotation, models, plane, parts: new Map(), floor: null, corners: [], orbiting: false,
      render: () => renderer.render(scene, camera),
    };
    graph.current = state;
    let pointer: Vector2 | null = null;
    let usedGizmo = false;
    let restoreDetail: ReturnType<typeof setTimeout> | undefined;
    let cameraGesture = false;
    let draggedCorner: { pointer: number; opposite: Vector3 } | null = null;

    /** Claim the pointer before OrbitControls when a visible local corner is grabbed. */
    function beginResize(event: PointerEvent): void {
      if (event.button !== 0 || latest.current.locked || !latest.current.plane?.region) return;
      const box = renderer.domElement.getBoundingClientRect();
      const index = state.corners.findIndex((corner) => {
        const point = corner.clone().project(camera);
        return Math.abs(point.z) <= 1 &&
          Math.hypot(box.left + (1 + point.x) * box.width / 2 - event.clientX,
            box.top + (1 - point.y) * box.height / 2 - event.clientY) <= 13;
      });
      if (index < 0) return;
      event.stopImmediatePropagation();
      renderer.domElement.setPointerCapture(event.pointerId);
      draggedCorner = { pointer: event.pointerId, opposite: state.corners[(index + 2) % 4].clone() };
      renderer.domElement.style.cursor = 'crosshair';
    }

    /** Intersect the pointer ray with the cut plane while keeping the far corner fixed. */
    function resizeRegion(event: PointerEvent): void {
      const plane = latest.current.plane;
      if (!draggedCorner || draggedCorner.pointer !== event.pointerId || !plane?.region) return;
      event.stopImmediatePropagation();
      const { opposite } = draggedCorner;
      const box = renderer.domElement.getBoundingClientRect();
      const ray = new Raycaster();
      ray.setFromCamera(new Vector2((event.clientX - box.left) / box.width * 2 - 1,
        1 - (event.clientY - box.top) / box.height * 2), camera);
      const normal = new Vector3().setComponent(axisIndex[plane.axis], 1);
      const point = ray.ray.intersectPlane(new MathPlane(normal, -plane.offset), new Vector3());
      if (!point || point.distanceTo(opposite) > 2_000_000) return;
      const [u, v] = planeAxes[plane.axis];
      const fromU = opposite.getComponent(u), fromV = opposite.getComponent(v);
      const toU = point.getComponent(u), toV = point.getComponent(v);
      latest.current.onResizeRegion({
        ...plane.region,
        u: Number(((fromU + toU) / 2).toPrecision(7)),
        v: Number(((fromV + toV) / 2).toPrecision(7)),
        width: Number(Math.max(0.001, Math.abs(fromU - toU)).toPrecision(7)),
        height: Number(Math.max(0.001, Math.abs(fromV - toV)).toPrecision(7)),
      });
    }

    /** Leave camera picking untouched after relinquishing a captured corner drag. */
    function endResize(event: PointerEvent): void {
      if (!draggedCorner || event.pointerId !== draggedCorner.pointer) return;
      event.stopImmediatePropagation();
      draggedCorner = null;
      if (renderer.domElement.hasPointerCapture(event.pointerId)) renderer.domElement.releasePointerCapture(event.pointerId);
      renderer.domElement.style.cursor = '';
    }

    /** Distinguish clicks from camera gestures. Raycast visible meshes only on click. */
    function pointerDown(event: PointerEvent): void {
      usedGizmo = rotation.dragging;
      pointer = event.button === 0 ? new Vector2(event.clientX, event.clientY) : null;
    }
    function pick(event: PointerEvent): void {
      const origin = pointer;
      pointer = null;
      if (!origin || usedGizmo || latest.current.locked || event.button !== 0 ||
          origin.distanceTo(new Vector2(event.clientX, event.clientY)) > 5) return;
      const box = renderer.domElement.getBoundingClientRect();
      const ray = new Raycaster();
      ray.params.Points = { threshold: state.controls.target.distanceTo(camera.position) / 450 };
      ray.setFromCamera(new Vector2((event.clientX - box.left) / box.width * 2 - 1,
        1 - (event.clientY - box.top) / box.height * 2), camera);
      // Pick from the visible quality so the hit matches the shown silhouette.
      const hit = ray.intersectObjects([...state.parts.values()].map(({ full, fast }) => full.visible ? full : fast))[0];
      latest.current.onSelect(hit?.object.parent?.userData.id ?? null, event.shiftKey);
    }
    /** Apply the alternative draw mode only while orbiting a dense scene. */
    function orbit(active: boolean): void {
      state.orbiting = active;
      applyQuality(state, latest.current);
      state.render();
    }
    controls.addEventListener('start', () => {
      cameraGesture = true;
      clearTimeout(restoreDetail);
    });
    controls.addEventListener('end', () => {
      cameraGesture = false;
      if (!state.orbiting) return;
      // Treat successive wheel events as one gesture and restore full detail after it settles.
      restoreDetail = setTimeout(() => orbit(false), 140);
    });
    controls.addEventListener('change', () => {
      // OrbitControls also starts on a plain click. Keep detail until the camera actually moves.
      if (cameraGesture && !rotation.dragging && !state.orbiting) orbit(true);
      else state.render();
    });
    rotation.addEventListener('change', state.render);
    rotation.addEventListener('dragging-changed', (event) => {
      controls.enabled = !event.value;
      if (event.value) usedGizmo = true;
    });
    rotation.addEventListener('mouseUp', () => {
      const object = rotation.object;
      if (!object || latest.current.locked) return;
      const { x, y, z } = object.rotation;
      const degrees = [x, y, z].map((angle) => angle * 180 / Math.PI) as Vec3;
      latest.current.onRotate(object.userData.id, degrees);
    });
    renderer.domElement.addEventListener('pointerdown', beginResize, true);
    renderer.domElement.addEventListener('pointermove', resizeRegion, true);
    renderer.domElement.addEventListener('pointerup', endResize, true);
    renderer.domElement.addEventListener('pointercancel', endResize, true);
    renderer.domElement.addEventListener('pointerdown', pointerDown);
    renderer.domElement.addEventListener('pointerup', pick);
    renderer.domElement.setAttribute('aria-label', 'Interactive 3D mesh preview');
    element.append(renderer.domElement);
    const resize = new ResizeObserver(() => {
      const { clientWidth, clientHeight } = element;
      if (!clientWidth || !clientHeight) return;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setSize(clientWidth, clientHeight);
      camera.aspect = clientWidth / clientHeight;
      camera.updateProjectionMatrix();
      state.render();
    });
    resize.observe(element);
    frameBounds(state, null);
    return () => {
      clearTimeout(restoreDetail);
      resize.disconnect();
      controls.dispose();
      rotation.dispose();
      for (const part of state.parts.values()) {
        disposeDisplay(part.fast);
        disposeDisplay(part.full);
      }
      state.floor?.dispose();
      clearPlane(plane);
      renderer.dispose();
      renderer.domElement.remove();
      graph.current = null;
    };
  }, []);

  useEffect(() => {
    const state = graph.current;
    if (!state) return;
    for (const [id, view] of state.parts) {
      if (props.parts.some((part) => part.id === id && part.asset === view.asset)) continue;
      state.models.remove(view.group);
      disposeDisplay(view.fast);
      disposeDisplay(view.full);
      state.parts.delete(id);
    }
    for (const part of props.parts) {
      let view = state.parts.get(part.id);
      if (!view) {
        view = createView(part);
        view.group.userData.id = part.id;
        state.parts.set(part.id, view);
        state.models.add(view.group);
      }
      const [x, y, z] = part.rotation.map((value) => value * Math.PI / 180);
      view.group.rotation.set(x, y, z, 'XYZ');
    }
    if (state.floor) {
      state.floor.removeFromParent();
      state.floor.dispose();
    }
    const bounds = sceneBounds(props.parts);
    const size = bounds ? Math.max(...bounds.max.map((value, i) => value - bounds.min[i]), 0.001) : 38;
    const center = bounds ? centerOf(bounds) : [0, 0, 0];
    state.floor = new GridHelper(size * 5, 40, 0x51584e, 0x343a32);
    state.floor.rotation.x = Math.PI / 2;
    state.floor.position.set(center[0], center[1], (bounds?.min[2] ?? -12) - size * 0.03);
    state.models.parent?.add(state.floor);
  }, [props.parts]);

  useEffect(() => {
    const state = graph.current;
    if (!state) return;
    for (const part of props.parts) {
      const view = state.parts.get(part.id);
      const selected = props.selection.includes(part.id);
      const baseColor = part.side === 'positive' ? POSITIVE : part.side === 'negative' ? NEGATIVE : NEUTRAL;
      const highlighted = part.side === 'negative' ? 0x9be3cc : SELECTED;
      const color = selected ? highlighted : baseColor;
      view?.fast.material.color.setHex(color);
      view?.full.material.color.setHex(color);
    }
    const attached = props.rotating && !props.locked && props.selection.length === 1
      ? state.parts.get(props.selection[0]) : undefined;
    if (attached) state.rotation.attach(attached.group);
    else state.rotation.detach();
    applyQuality(state, props);
    state.corners = drawPlane(state.plane, props.plane, sceneBounds(props.parts.filter((part) => props.selection.includes(part.id))));
    state.render();
  }, [props.parts, props.selection, props.plane, props.quality, props.rotating, props.locked]);

  useEffect(() => {
    const state = graph.current;
    if (!state) return;
    const current = latest.current;
    frameBounds(state, sceneBounds(current.parts.filter((part) => current.selection.includes(part.id))) ?? sceneBounds(current.parts));
    state.render();
  }, [props.frame]);

  return <div ref={host} className="viewport-canvas">{unavailable && <p>WebGL 2 is unavailable. Mesh tools still work.</p>}</div>;
}
