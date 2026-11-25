import { useEffect, useRef, useState } from 'react';
import {
  AmbientLight, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, Color,
  DirectionalLight, DoubleSide, EdgesGeometry, GridHelper, Group, LineBasicMaterial, LineSegments,
  Mesh, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, Points, PointsMaterial, Scene,
  Sprite, SpriteMaterial, Vector3, WebGLRenderer, MeshBasicMaterial,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { axisIndex } from '../mesh/types.ts';
import type { Cut, Inspection, Plane, Preview } from '../mesh/types.ts';

const SOURCE_COLOR = 0xc7c5b9;
const POSITIVE_COLOR = 0xf7ae69;
const NEGATIVE_COLOR = 0x81c8b8;
type ViewProps = { model: Inspection | null; cut: Cut | null; showResult: boolean; plane: Plane | null; frame: number };
type ViewState = {
  scene: Scene;
  camera: PerspectiveCamera;
  controls: OrbitControls;
  content: Group;
  stage: Group;
  marker: Group;
  render: () => void;
};

/** Free geometry, materials, and label textures before replacing a group. */
function clearGroup(group: Group): void {
  group.traverse((object) => {
    if (object instanceof Mesh || object instanceof Points || object instanceof LineSegments) object.geometry.dispose();
    if (object instanceof Mesh || object instanceof Points || object instanceof LineSegments || object instanceof Sprite) {
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        if (material instanceof SpriteMaterial) material.map?.dispose();
        material.dispose();
      }
    }
  });
  group.clear();
}

/** Display the worker's bounded preview in world coordinates relative to the input center. */
function displayPreview(preview: Preview, color: number, size: number): Mesh | Points {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(preview.positions, 3));
  if (preview.mode === 'points') {
    return new Points(geometry, new PointsMaterial({ color, size: size / 175 }));
  }
  geometry.setIndex(new BufferAttribute(preview.indices, 1));
  return new Mesh(geometry, new MeshStandardMaterial({
    color, flatShading: true, side: DoubleSide, roughness: 0.78, metalness: 0.04,
  }));
}

/** Render an SVG-free 3D label anchored to the plane's center. */
function planeLabel(text: string, scale: number): Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#2d2016';
  context.fillRect(0, 0, 256, 64);
  context.strokeStyle = '#a46e40';
  context.strokeRect(1, 1, 254, 62);
  context.fillStyle = '#ffd6ac';
  context.font = '24px monospace';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(text, 128, 33);
  const texture = new CanvasTexture(canvas);
  const label = new Sprite(new SpriteMaterial({ map: texture, depthTest: false }));
  label.scale.set(scale * 0.46, scale * 0.115, 1);
  label.renderOrder = 2;
  return label;
}

/** Derive a stable camera frame and convert source millimeters to local display coordinates. */
function modelFrame(model: Inspection | null): { center: Vector3; size: number; bottom: number } {
  if (!model) return { center: new Vector3(), size: 38, bottom: -12 };
  const min = new Vector3(...model.bounds.min);
  const max = new Vector3(...model.bounds.max);
  const span = max.clone().sub(min);
  const center = min.clone().addScaledVector(span, 0.5);
  return { center, size: Math.max(span.x, span.y, span.z, 0.001), bottom: min.z - center.z };
}

/** Keep the floor below the object, with an origin marker for the empty work area. */
function drawStage(group: Group, model: Inspection | null): void {
  const { size, bottom } = modelFrame(model);
  const grid = new GridHelper(size * 4, 36, 0x555750, 0x323630);
  grid.rotation.x = Math.PI / 2;
  grid.position.z = bottom - size * 0.04;
  group.add(grid);
  if (model) return;

  const cube = new BoxGeometry(size * 0.52, size * 0.52, size * 0.52);
  const outline = new LineSegments(new EdgesGeometry(cube), new LineBasicMaterial({ color: 0x66675c }));
  cube.dispose();
  group.add(outline);
}

/** Manage a Three.js viewport with independent camera state and demand-driven rendering. */
export function Viewport({ model, cut, showResult, plane, frame }: ViewProps) {
  const host = useRef<HTMLDivElement>(null);
  const graph = useRef<ViewState | null>(null);
  const [unavailable, setUnavailable] = useState(false);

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
    const content = new Group();
    const stage = new Group();
    const marker = new Group();
    const key = new DirectionalLight(0xfff3dd, 2.6);
    const fill = new DirectionalLight(0xc9f0ef, 1.2);
    key.position.set(3, -5, 7);
    fill.position.set(-5, 5, 3);
    scene.add(new AmbientLight(0xe0e8db, 0.9), key, fill, stage, content, marker);

    /** Orbit and resize are the only continuous inputs to this workspace renderer. */
    function render() {
      renderer.render(scene, camera);
    }
    const resize = new ResizeObserver(() => {
      const { clientWidth, clientHeight } = element;
      if (!clientWidth || !clientHeight) return;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setSize(clientWidth, clientHeight);
      camera.aspect = clientWidth / clientHeight;
      camera.updateProjectionMatrix();
      render();
    });
    renderer.domElement.setAttribute('aria-label', 'Interactive 3D mesh preview');
    element.append(renderer.domElement);
    controls.addEventListener('change', render);
    resize.observe(element);
    graph.current = { scene, camera, controls, content, stage, marker, render };
    return () => {
      resize.disconnect();
      controls.dispose();
      clearGroup(content);
      clearGroup(stage);
      clearGroup(marker);
      renderer.dispose();
      renderer.domElement.remove();
      graph.current = null;
    };
  }, []);

  useEffect(() => {
    const state = graph.current;
    if (!state) return;
    const { stage, controls, camera, render } = state;
    const { size } = modelFrame(model);
    clearGroup(stage);
    drawStage(stage, model);
    camera.near = size / 1_000;
    camera.far = size * 100;
    camera.updateProjectionMatrix();
    controls.target.set(0, 0, 0);
    camera.position.set(size * 1.27, -size * 1.82, size * 1.25);
    controls.minDistance = size * 0.08;
    controls.maxDistance = size * 12;
    controls.update();
    render();
  }, [model, frame]);

  useEffect(() => {
    const state = graph.current;
    if (!state) return;
    const { content, render } = state;
    clearGroup(content);
    if (model) {
      const { center, size } = modelFrame(model);
      content.position.copy(center).negate();
      if (showResult && cut) {
        const [positive, negative] = cut.pieces;
        content.add(displayPreview(positive.preview, POSITIVE_COLOR, size));
        content.add(displayPreview(negative.preview, NEGATIVE_COLOR, size));
      } else {
        content.add(displayPreview(model.preview, SOURCE_COLOR, size));
      }
    }
    render();
  }, [model, cut, showResult]);

  useEffect(() => {
    const state = graph.current;
    if (!state) return;
    const { marker, render } = state;
    clearGroup(marker);
    if (plane && model && !showResult) {
      const { center, size } = modelFrame(model);
      const axis = axisIndex[plane.axis];
      const localOffset = plane.offset - center.getComponent(axis);
      if (Number.isFinite(localOffset) && Math.abs(localOffset) <= size * 2) {
        const sheet = new PlaneGeometry(size * 1.35, size * 1.35);
        const panel = new Mesh(sheet, new MeshBasicMaterial({
          color: 0xf5a45d, transparent: true, opacity: 0.21, depthWrite: false, side: DoubleSide,
        }));
        panel.add(new LineSegments(new EdgesGeometry(sheet), new LineBasicMaterial({ color: 0xf5a45d })));
        panel.position.setComponent(axis, localOffset);
        if (plane.axis === 'X') panel.rotation.y = Math.PI / 2;
        if (plane.axis === 'Y') panel.rotation.x = Math.PI / 2;
        const label = planeLabel(`${plane.axis} ${Number(plane.offset.toPrecision(5))} mm`, size);
        label.position.copy(panel.position);
        label.position.z += size * 0.4;
        marker.add(panel, label);
      }
    }
    render();
  }, [model, plane, showResult]);

  return <div ref={host} className="viewport-canvas">{unavailable && <p>WebGL 2 is unavailable. Mesh tools still work.</p>}</div>;
}
