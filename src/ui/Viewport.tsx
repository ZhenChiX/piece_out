import { useEffect, useRef, useState } from 'react';
import {
  AmbientLight, Box3, BufferAttribute, BufferGeometry, Color, DataTexture, DirectionalLight, DoubleSide, EdgesGeometry,
  GridHelper, Group, LinearFilter, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, MeshStandardMaterial, MOUSE,
  PerspectiveCamera, Points, PointsMaterial, RedFormat, Scene, Sphere, Vector3, WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { centerOf } from '../mesh/transform.ts';
import { planeCenter, planeFrame } from '../mesh/plane.ts';
import { CONTOUR_MASK_SIZE } from '../mesh/cutOutline.ts';
import type { OutlinePreview } from '../mesh/contour.worker.ts';
import { bindTools, xyzQuaternion } from './viewportTools.ts';
import type { Pose, ToolProps } from './viewportTools.ts';
import type { Bounds, Detail, DrawAsset, PartPose, Plane, Preview, SuggestedSeam, Vec3 } from '../mesh/types.ts';
import type { CutDisplay } from './cutDisplay.ts';
import { sceneBounds } from './scene.ts';
import type { ViewportPart } from './scene.ts';
import { createPlacementPreview } from './placementPreview.ts';
import { createSurfaceOverlay, installSurfaceOverlay, previewColors, updateCutGuide, updateSurfaceOverlay } from './surfaceOverlay.ts';
import { addConnectorMarker, addContour, addShape, addSuggestedSeams, moveContour } from './cutAids.ts';
import type { ConnectorMarker } from './cutAids.ts';

export type Quality = 'Auto' | 'Full' | 'Fast';
const FULL_PREVIEW_TRIANGLES = 3_000_000;
const FAST_ORBIT_TRIANGLES = 1_000_000;
const NEUTRAL = 0xa5aaa5, POSITIVE = 0xc6ad91, NEGATIVE = 0x83a59b, SELECTED = 0x76bad1, HOVER = 0xffc485;
const SUPPORT = 0x82c994;
type Props = ToolProps & { quality: Quality; frame: number; cutterBounds: Bounds | null; gridParts: ViewportPart[]; overhang: number | null;
  cutDisplay?: CutDisplay; cutOutline?: OutlinePreview; suggestedSeams?: SuggestedSeam[]; connectorMarker?: ConnectorMarker; pendingContour: boolean;
  cutGuideTargets?: ReadonlySet<string>; cutGuidePlane: Plane | null; liveCutGuide: boolean; livePieces: boolean;
  supportResults?: { pose: PartPose; missed: Vec3[] }[] };
type Display = Mesh<BufferGeometry, MeshStandardMaterial> | Points<BufferGeometry, PointsMaterial>;
type ViewPart = { group: Group; fast: Display; full: Display; asset: DrawAsset; overlay: ReturnType<typeof createSurfaceOverlay> };
type ViewState = {
  camera: PerspectiveCamera;
  controls: OrbitControls;
  gizmo: TransformControls;
  pivot: Group;
  dragging: () => boolean;
  hovered: string | null;
  models: Group;
  parts: Map<string, ViewPart>;
  plane: Group;
  contour: Group;
  contourMask: DataTexture;
  placement: ReturnType<typeof createPlacementPreview> | null;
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

function disposePart({ fast, full }: ViewPart): void {
  disposeDisplay(full);
  if (fast !== full) disposeDisplay(fast);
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
function display(mesh: Preview | Detail, bounds: Bounds, size: number, overlay: ViewPart['overlay']): Display {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(mesh.positions, 3));
  geometry.boundingBox = new Box3(new Vector3(...bounds.min), new Vector3(...bounds.max));
  geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new Sphere());
  if ('mode' in mesh && mesh.mode === 'points') {
    const material = new PointsMaterial({ size: size / 170 });
    installSurfaceOverlay(material, overlay, false);
    return new Points(geometry, material);
  }
  geometry.setIndex(new BufferAttribute(mesh.indices, 1));
  if ('normals' in mesh) geometry.setAttribute('normal', new BufferAttribute(mesh.normals, 3));
  const material = new MeshStandardMaterial({ flatShading: !('normals' in mesh), side: DoubleSide, roughness: 0.82 });
  installSurfaceOverlay(material, overlay, true);
  return new Mesh(geometry, material);
}

/** Draw fast and full representations around the same source pivot. */
function createView(part: ViewportPart): ViewPart {
  const { inspection } = part.asset;
  const { bounds } = inspection;
  const size = Math.max(...bounds.max.map((value, axis) => value - bounds.min[axis]), 0.001);
  const overlay = createSurfaceOverlay();
  const full = display(inspection.detail ?? inspection.preview, bounds, size, overlay);
  const fast = inspection.preview && inspection.detail ? display(inspection.preview, bounds, size, overlay) : full;
  const group = new Group();
  const center = new Vector3(...centerOf(bounds));
  group.position.copy(center);
  fast.position.copy(center).negate();
  full.position.copy(center).negate();
  group.add(full);
  if (fast !== full) group.add(fast);
  return { group, fast, full, asset: part.asset, overlay };
}

/** Auto mode favors selected parts when the full scene exceeds the draw budget. */
function applyQuality(state: ViewState, { parts, selection, quality, overhang, cutGuideTargets, liveCutGuide, cutGuidePlane }: Props): void {
  const orbitIsDense = state.orbiting &&
    parts.reduce((sum, part) => sum + part.asset.inspection.triangles, 0) > FAST_ORBIT_TRIANGLES;
  let trianglesLeft = FULL_PREVIEW_TRIANGLES;
  const ordered = [...parts].sort((a, b) => Number(selection.includes(b.id)) - Number(selection.includes(a.id)));
  for (const part of ordered) {
    const view = state.parts.get(part.id);
    if (!view || view.fast === view.full) continue;
    const triangles = part.asset.inspection.triangles;
    const selected = selection.includes(part.id);
    const fastGuide = liveCutGuide && selected && triangles > FAST_ORBIT_TRIANGLES && view.fast instanceof Mesh;
    const needsSurface = overhang !== null && selected || Boolean(cutGuidePlane?.region && cutGuideTargets?.has(part.id));
    const full = !fastGuide && (quality === 'Full' || (quality === 'Auto' && !orbitIsDense && triangles <= trianglesLeft)) ||
      (needsSurface && view.fast instanceof Points);
    view.full.visible = full;
    view.fast.visible = !full;
    if (full) trianglesLeft -= triangles;
  }
}

/** Keep a single GPU rectangle and move its basis vectors, center, and physical extent together. */
function drawPlane(group: Group, plane: Plane | null, bounds: Bounds | null): Vector3[] {
  group.visible = false;
  if (!plane || !bounds || plane.region?.snap) return [];
  const center = planeCenter(plane, bounds);
  const size = Math.max(0.001, ...bounds.max.map((max, i) => max - bounds.min[i])) * 1.32;
  const width = plane.region?.width ?? size, height = plane.region?.height ?? size;
  if (![...center, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return [];
  const corners = [new Vector3(-0.5, -0.5, 0), new Vector3(0.5, -0.5, 0),
    new Vector3(0.5, 0.5, 0), new Vector3(-0.5, 0.5, 0)];
  if (!group.children.length) {
    const geometry = new BufferGeometry().setFromPoints(corners);
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    const panel = new Mesh(geometry, new MeshBasicMaterial({
      transparent: true, opacity: 0.18, depthWrite: false, side: DoubleSide, forceSinglePass: true,
    }));
    const line = new LineSegments(new EdgesGeometry(geometry), new LineBasicMaterial({ depthTest: false, transparent: true }));
    const handles = new Points(new BufferGeometry().setFromPoints(corners),
      new PointsMaterial({ color: 0xc5eaff, size: 10, sizeAttenuation: false, depthTest: false, transparent: true }));
    line.renderOrder = 2;
    handles.renderOrder = 3;
    group.matrixAutoUpdate = false;
    group.add(panel, line, handles);
  }
  const color = plane.region ? 0xa4d6ff : 0xf9b77b;
  (group.children[0] as Mesh<BufferGeometry, MeshBasicMaterial>).material.color.setHex(color);
  (group.children[1] as LineSegments<BufferGeometry, LineBasicMaterial>).material.color.setHex(color);
  group.children[2].visible = Boolean(plane.region);
  const { u, v, n } = planeFrame(plane);
  group.matrix.makeBasis(new Vector3(...u).multiplyScalar(width), new Vector3(...v).multiplyScalar(height), new Vector3(...n));
  group.matrix.setPosition(...center);
  group.matrixWorldNeedsUpdate = true;
  group.visible = true;
  return plane.region ? corners.map((corner) => corner.applyMatrix4(group.matrix)) : [];
}

/** Use a stable selection color for all pieces and a separate warm hover cue. */
function highlight(state: ViewState, props: Props): void {
  for (const part of props.parts) {
    const view = state.parts.get(part.id);
    if (!view) continue;
    const selected = props.selection.includes(part.id);
    const base = part.supportFor ? SUPPORT : part.side === 'positive' ? POSITIVE : part.side === 'negative' ? NEGATIVE : NEUTRAL;
    const side = props.cutDisplay?.sides.get(part.id);
    const color = side ? previewColors[side] : selected ? SELECTED : state.hovered === part.id ? HOVER : base;
    for (const draw of [view.fast, view.full]) {
      draw.material.color.set(color);
      if (draw.material.userData.rim) draw.material.userData.rim.value = selected && !side && !props.cutGuideTargets?.has(part.id) ? 0.42 : 0;
    }
  }
}

/** Position geometry around each original pivot without changing its buffers. */
function showPoses(state: ViewState, poses: Pose[]): void {
  for (const pose of poses) {
    const view = state.parts.get(pose.id);
    if (!view) continue;
    view.group.position.fromArray(centerOf(view.asset.inspection.bounds)).add(new Vector3(...pose.translation));
    view.group.quaternion.copy(xyzQuaternion(pose.rotation));
  }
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
  const trace = useRef<SVGPolylineElement>(null);
  const graph = useRef<ViewState | null>(null);
  const latest = useRef(props);
  const [unavailable, setUnavailable] = useState(false);
  const [placementLabel, setPlacementLabel] = useState<string | null>(null);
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
    // Middle drag always orbits, even when left drag belongs to a model or cutter tool.
    controls.mouseButtons.MIDDLE = MOUSE.ROTATE;
    const gizmo = new TransformControls(camera, renderer.domElement);
    // The shared pointer router forwards normalized rays only after resolving selection and corner hits.
    gizmo.disconnect();
    gizmo.setSize(0.74);
    const pivot = new Group();
    const models = new Group();
    const plane = new Group();
    const contour = new Group();
    contour.matrixAutoUpdate = false;
    const mask = new DataTexture(null, CONTOUR_MASK_SIZE, CONTOUR_MASK_SIZE, RedFormat);
    mask.minFilter = mask.magFilter = LinearFilter;
    const connectorGhost = new Group();
    const key = new DirectionalLight(0xfff4df, 2.5);
    const fill = new DirectionalLight(0xc7d5ee, 1.1);
    key.position.set(3, -5, 7);
    fill.position.set(-5, 5, 1);
    scene.add(new AmbientLight(0xe0e8db, 1.15), key, fill, models, plane, contour, connectorGhost, pivot, gizmo.getHelper());
    let renderFrame: number | null = null;
    const state: ViewState = {
      camera, controls, gizmo, pivot, models, plane, contour, contourMask: mask, placement: null, parts: new Map(), floor: null,
      hovered: null, corners: [], orbiting: false, dragging: () => false,
      // A plane edit can update several gizmo properties together. Draw the latest state once.
      render: () => {
        if (graph.current !== state || renderFrame !== null) return;
        renderFrame = requestAnimationFrame(() => {
          renderFrame = null;
          renderer.render(scene, camera);
        });
      },
    };
    graph.current = state;
    let restoreDetail: ReturnType<typeof setTimeout> | undefined;
    let cameraGesture = false;
    const interaction = bindTools({
      canvas: renderer.domElement, camera, orbit: controls, gizmo, pivot, props: () => latest.current,
      corners: () => state.corners, render: state.render, preview: (poses) => showPoses(state, poses),
      pick: (ray, exact) => {
        state.models.updateMatrixWorld(true);
        ray.params.Points = { threshold: controls.target.distanceTo(camera.position) / 450 };
        const surfaces = [...state.parts.values()].map(({ full, fast }) => exact && full.visible ? full : fast);
        return ray.intersectObjects(surfaces, false)[0]?.object.parent?.userData.id ?? null;
      },
      pickStroke: (ray) => {
        state.models.updateMatrixWorld(true);
        ray.params.Points = { threshold: controls.target.distanceTo(camera.position) / 450 };
        const hit = ray.intersectObjects([...state.parts.values()].map(({ fast }) => fast), false)[0];
        return hit && hit.object.parent?.userData.id === latest.current.selection[0] ? hit.point : null;
      },
      previewConnector: (position) => {
        clearPlane(connectorGhost);
        const marker = latest.current.connectorMarker;
        if (position && marker) addConnectorMarker(connectorGhost, { ...marker, uv: position, valid: null });
        state.render();
      },
      trace: (points) => trace.current?.setAttribute('points', points.map((point) => point.toArray().join(',')).join(' ')),
      pickFace: (ray) => {
        const picked = state.placement?.pick(ray);
        if (picked?.changed) {
          setPlacementLabel(picked.candidate?.label ?? null);
          state.render();
        }
        return picked?.candidate?.anchor ?? null;
      },
      hover: (id) => {
        if (id === state.hovered) return;
        state.hovered = id;
        highlight(state, latest.current);
        state.render();
      },
    });
    state.dragging = interaction.dragging;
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
      if (cameraGesture && !state.dragging() && !state.orbiting) orbit(true);
      else state.render();
    });
    gizmo.addEventListener('change', state.render);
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
      graph.current = null;
      if (renderFrame !== null) cancelAnimationFrame(renderFrame);
      clearTimeout(restoreDetail);
      resize.disconnect();
      controls.dispose();
      interaction.dispose();
      gizmo.dispose();
      state.placement?.dispose();
      state.placement = null;
      for (const part of state.parts.values()) disposePart(part);
      state.floor?.dispose();
      clearPlane(plane);
      clearPlane(contour);
      mask.dispose();
      clearPlane(connectorGhost);
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  useEffect(() => {
    const state = graph.current;
    if (!state) return;
    for (const [id, view] of state.parts) {
      if (props.parts.some((part) => part.id === id && part.asset === view.asset)) continue;
      state.models.remove(view.group);
      disposePart(view);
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
    }
    showPoses(state, props.parts);
  }, [props.parts]);

  useEffect(() => {
    const state = graph.current;
    if (!state) return;
    if (state.floor) {
      state.floor.removeFromParent();
      state.floor.dispose();
    }
    const bounds = sceneBounds(props.gridParts);
    const size = bounds ? Math.max(...bounds.max.map((value, i) => value - bounds.min[i]), 0.001) : 38;
    const center = bounds ? centerOf(bounds) : [0, 0, 0];
    state.floor = new GridHelper(size * 5, 40, 0x51584e, 0x343a32);
    state.floor.rotation.x = Math.PI / 2;
    state.floor.position.set(center[0], center[1], 0);
    state.models.parent?.add(state.floor);
  }, [props.gridParts]);

  const showPreviewSeam = !props.livePieces || !props.cutOutline;
  useEffect(() => {
    const state = graph.current;
    const seams = props.cutDisplay?.seams;
    if (!state || !seams?.length || !showPreviewSeam) return;
    const outline = new Group();
    const material = new LineBasicMaterial({ color: previewColors.seam, depthWrite: false, transparent: true });
    for (const { positions, translation } of seams) {
      const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(positions, 3));
      const line = new LineSegments(geometry, material);
      line.position.fromArray(translation);
      line.renderOrder = 1;
      outline.add(line);
    }
    state.models.parent?.add(outline);
    state.render();
    return () => {
      outline.removeFromParent();
      for (const line of outline.children as LineSegments[]) line.geometry.dispose();
      material.dispose();
    };
  }, [props.cutDisplay, showPreviewSeam]);

  const showContourSeam = !props.cutDisplay || props.livePieces;
  useEffect(() => {
    const state = graph.current;
    const outline = props.cutOutline;
    if (!state || !outline) return;
    addContour(state.contour, outline, showContourSeam);
    state.render();
    return () => { clearPlane(state.contour); state.render(); };
  }, [props.cutOutline, showContourSeam]);

  useEffect(() => {
    const state = graph.current;
    if (!state || !props.cutOutline?.mask) return;
    state.contourMask.image.data = props.cutOutline.mask.pixels;
    state.contourMask.needsUpdate = true;
  }, [props.cutOutline?.mask]);

  useEffect(() => {
    const state = graph.current;
    if (!state || !props.suggestedSeams && !props.shape && !props.connectorMarker) return;
    const aids = new Group();
    if (props.suggestedSeams) addSuggestedSeams(aids, props.suggestedSeams);
    if (props.shape) addShape(aids, props.shape);
    if (props.connectorMarker) addConnectorMarker(aids, props.connectorMarker);
    state.models.parent?.add(aids);
    state.render();
    return () => { aids.removeFromParent(); clearPlane(aids); state.render(); };
  }, [props.suggestedSeams, props.shape, props.connectorMarker]);

  useEffect(() => {
    const state = graph.current;
    setPlacementLabel(null);
    if (!state || !props.pickingFace || props.locked || props.selection.length !== 1) return;
    const id = props.selection[0];
    const view = state.parts.get(id);
    const inspection = view?.asset.inspection;
    if (!view || !inspection?.detail) return;
    const picker = createPlacementPreview(view.group, id, { detail: inspection.detail, bounds: inspection.bounds });
    state.placement = picker;
    if (!picker.available) setPlacementLabel('No placement plane found');
    state.render();
    return () => {
      if (state.placement !== picker) return;
      picker.dispose();
      state.placement = null;
      state.render();
    };
  }, [props.pickingFace, props.locked, props.parts, props.selection]);

  // The markers use the worker's posed contact coordinates. Depth testing keeps contacts
  // on far-side surfaces hidden until the user orbits the preview.
  useEffect(() => {
    const state = graph.current;
    if (!state || !props.supportResults) return;
    const visible = new Set(props.parts.map(({ id }) => id));
    const missed = props.supportResults.filter(({ pose }) => visible.has(pose.id)).flatMap((result) => result.missed);
    if (!missed.length) return;
    const positions = Float32Array.from(missed.flatMap(([x, y, z]) => [x, y, z - 0.025]));
    const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(positions, 3));
    const material = new PointsMaterial({ color: previewColors.missed, size: 9, sizeAttenuation: false, depthWrite: false });
    material.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
        float radius = length(gl_PointCoord - vec2(0.5));
        if (radius > 0.5) discard;
        outgoingLight *= 1.0 - 0.65 * smoothstep(0.36, 0.5, radius);
        #include <opaque_fragment>`);
    };
    const markers = new Points(geometry, material);
    markers.renderOrder = 4;
    state.models.parent?.add(markers);
    state.render();
    return () => {
      markers.removeFromParent();
      geometry.dispose();
      material.dispose();
      if (graph.current === state) state.render();
    };
  }, [props.supportResults, props.parts]);

  useEffect(() => {
    const state = graph.current;
    if (!state) return;
    if (props.cutter || props.locked || props.pickingFace) state.hovered = null;
    highlight(state, props);
    const outline = props.cutOutline;
    if (outline) moveContour(state.contour, outline.plane, props.cutGuidePlane ?? outline.plane);
    const guide = outline?.mask && { from: outline.plane, mask: outline.mask, texture: state.contourMask };
    for (const part of props.parts) {
      const view = state.parts.get(part.id);
      if (!view) continue;
      const selected = props.selection.includes(part.id);
      updateSurfaceOverlay(view.overlay, selected && !part.supportFor ? props.overhang : null);
      updateCutGuide(view.overlay, props.cutGuideTargets?.has(part.id) ? props.cutGuidePlane : null, guide);
    }
    if (state.floor?.material instanceof LineBasicMaterial) {
      // Keep the plate visible through navigation and subdued behind the cutter.
      state.floor.material.transparent = true;
      state.floor.material.depthWrite = false;
      state.floor.material.opacity = props.cutter ? 0.4 : 0.75;
    }
    applyQuality(state, props);
    const selected = props.parts.filter((part) => props.selection.includes(part.id));
    const bounds = props.cutter ? props.cutterBounds : sceneBounds(selected);
    const plane = props.cutter ? props.plane : null;
    state.corners = drawPlane(state.plane, props.pendingContour ? null : plane, bounds);
    if (plane && bounds) {
      state.pivot.position.fromArray(planeCenter(plane, bounds));
      state.pivot.quaternion.copy(xyzQuaternion(plane.rotation ?? [0, 0, 0]));
    }
    if (!state.dragging()) {
      state.gizmo.detach();
      if (bounds && !props.locked && !props.pickingFace && !props.cutAction && props.tool !== 'draw' && (!props.cutter || plane)) {
        if (!plane) {
          state.pivot.quaternion.identity();
          state.pivot.position.fromArray(centerOf(bounds));
          if (selected.length === 1) state.pivot.quaternion.copy(xyzQuaternion(selected[0].rotation));
        }
        if (props.tool !== 'size') {
          state.gizmo.setMode(props.tool === 'rotate' ? 'rotate' : 'translate');
          const normalAxis = props.tool === 'move' && plane?.region?.snap ? plane.axis : null;
          state.gizmo.showX = !normalAxis || normalAxis === 'X';
          state.gizmo.showY = !normalAxis || normalAxis === 'Y';
          state.gizmo.showZ = !normalAxis || normalAxis === 'Z';
          state.gizmo.setSpace(normalAxis ? 'local' : 'world');
          state.gizmo.setTranslationSnap(props.snap ? 1 : null);
          state.gizmo.setRotationSnap(props.snap ? Math.PI / 12 : null);
          state.gizmo.attach(state.pivot);
        }
      }
    }
    state.render();
  }, [props.parts, props.selection, props.plane, props.quality, props.cutter, props.tool, props.locked, props.snap, props.cutterBounds,
    props.pickingFace, props.overhang, props.cutDisplay, props.cutAction, props.pendingContour, props.cutGuideTargets, props.liveCutGuide,
    props.cutGuidePlane, props.cutOutline]);

  useEffect(() => {
    const state = graph.current;
    if (!state) return;
    const current = latest.current;
    frameBounds(state, sceneBounds(current.parts.filter((part) => current.selection.includes(part.id))) ?? sceneBounds(current.parts));
    state.render();
  }, [props.frame]);

  const preview = props.cutDisplay ? props.livePieces ? 'scoped-live' : 'verified'
    : props.cutGuideTargets?.size && !props.cutGuidePlane?.region ? 'global-live' : undefined;
  return <div ref={host} className="viewport-canvas" data-cut-preview={preview}>
    {unavailable && <p>WebGL 2 is unavailable. Mesh tools still work.</p>}
    <svg className="cut-stroke" aria-hidden="true"><polyline ref={trace} /></svg>
    {props.pickingFace && placementLabel && <span className="placement-label" data-testid="placement-preview">{placementLabel}</span>}
  </div>;
}
