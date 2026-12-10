import { Color, Vector2, Vector4 } from 'three';
import type { DataTexture, MeshStandardMaterial, PointsMaterial } from 'three';
import type { ContourMask } from '../mesh/cutOutline.ts';
import { overhangThreshold, PLATE_CONTACT_MM } from '../mesh/overhang.ts';
import { dot, planeFrame } from '../mesh/plane.ts';
import type { Plane } from '../mesh/types.ts';

export const previewColors = { positive: '#d9a05c', negative: '#599dd6', seam: '#fff0b9', overhang: '#f08767', missed: '#f64f62' };
const guideColors = {
  guidePositive: { value: new Color(previewColors.positive) },
  guideNegative: { value: new Color(previewColors.negative) },
  guideSeam: { value: new Color(previewColors.seam) },
};

/** One set of overlay uniforms per part, shared by its Full and Fast representations. */
export function createSurfaceOverlay() {
  return { previewOverhangs: { value: false }, previewSlope: { value: -1 },
    previewOverhang: { value: new Color(previewColors.overhang) },
    guideMode: { value: 0 }, guidePlane: { value: new Vector4() },
    guideU: { value: new Vector4() }, guideV: { value: new Vector4() }, guideHalfSize: { value: new Vector2() },
    guideBand: { value: 1 }, guideMask: { value: null as DataTexture | null }, guideBox: { value: new Vector4() } };
}

type Overlay = ReturnType<typeof createSurfaceOverlay>;

/** Draw the live cutter guide and overhangs on the existing GPU mesh. */
export function installSurfaceOverlay(
  material: MeshStandardMaterial | PointsMaterial, uniforms: Overlay, surface: boolean,
): void {
  const rim = { value: 0 };
  material.userData.rim = rim;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, guideColors, { selectionRim: rim });
    shader.vertexShader = 'varying vec3 previewWorld;\n' + shader.vertexShader.replace(
      '#include <project_vertex>', 'previewWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\n#include <project_vertex>');
    shader.fragmentShader = `
varying vec3 previewWorld;
uniform float selectionRim, previewSlope;
uniform bool previewOverhangs;
uniform vec3 previewOverhang;
uniform int guideMode;
uniform vec4 guidePlane, guideU, guideV;
uniform vec2 guideHalfSize;
uniform float guideBand;
uniform sampler2D guideMask;
uniform vec4 guideBox;
uniform vec3 guidePositive, guideNegative, guideSeam;
` + shader.fragmentShader.replace('#include <color_fragment>', `
#include <color_fragment>
if (guideMode == 1) {
  float side = dot(previewWorld, guidePlane.xyz) - guidePlane.w;
  diffuseColor.rgb = mix(diffuseColor.rgb, side >= 0.0 ? guidePositive : guideNegative, 0.72);
}
`).replace('#include <opaque_fragment>', `
${surface ? 'outgoingLight += selectionRim * vec3(0.3, 0.8, 1.0) * pow(1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), 2.5);' : ''}
${surface ? `if (previewOverhangs) {
  vec3 face = cross(dFdx(previewWorld), dFdy(previewWorld));
  float lengthSquared = dot(face, face);
  float outwardZ = face.z * (gl_FrontFacing ? 1.0 : -1.0) * inversesqrt(max(lengthSquared, 1e-30));
  if (outwardZ < previewSlope && previewWorld.z > ${PLATE_CONTACT_MM}) outgoingLight = mix(outgoingLight, previewOverhang, 0.82);
}` : ''}
if (guideMode != 0) {
  float distanceToPlane = dot(previewWorld, guidePlane.xyz) - guidePlane.w;
  float pixelWidth = fwidth(distanceToPlane);
  vec2 uv = vec2(dot(previewWorld, guideU.xyz) - guideU.w, dot(previewWorld, guideV.xyz) - guideV.w);
  float scope = 1.0;
  if (guideMode == 2) scope = float(all(lessThanEqual(abs(uv), guideHalfSize)));
  if (guideMode == 3) {
    vec2 sampleUV = (uv - guideBox.xy) / guideBox.zw;
    scope = all(greaterThanEqual(sampleUV, vec2(0.0))) && all(lessThanEqual(sampleUV, vec2(1.0)))
      ? texture2D(guideMask, sampleUV).r : 0.0;
  }
  if (guideMode > 1 && scope > 0.0) {
    float band = 1.0 - smoothstep(0.0, guideBand, abs(distanceToPlane));
    vec3 color = distanceToPlane >= 0.0 ? guidePositive : guideNegative;
    outgoingLight = mix(outgoingLight, color, 0.7 * band * scope);
  }
  if (pixelWidth > 0.000001 && scope > 0.0) {
    outgoingLight = mix(outgoingLight, guideSeam, scope * (1.0 - smoothstep(0.25, 1.6, abs(distanceToPlane) / pixelWidth)));
  }
}
#include <opaque_fragment>`);
  };
  // Three caches shader programs by this identifier. Uniform values remain per material.
  material.customProgramCacheKey = () => surface ? 'pieceout-preview-surface' : 'pieceout-preview-points';
}

export function updateSurfaceOverlay(overlay: Overlay, angle: number | null): void {
  overlay.previewOverhangs.value = angle !== null;
  if (angle !== null) overlay.previewSlope.value = overhangThreshold(angle);
}

/** Paint Global sides or a scoped band on the existing surface. While a new
 * contour is tracing, carry the last mask with the cutter's frame. */
export function updateCutGuide(overlay: Overlay, plane: Plane | null,
  contour?: { from: Plane; mask: ContourMask; texture: DataTexture }): void {
  const region = plane?.region;
  const snap = region?.snap;
  overlay.guideMode.value = plane ? snap ? contour ? 3 : 0 : region ? 2 : 1 : 0;
  if (!plane) return;
  const { n, u, v } = planeFrame(plane);
  overlay.guidePlane.value.set(...n, plane.offset);
  if (!region) return;
  if (snap && contour) {
    const { u: oldU, v: oldV } = planeFrame(contour.from);
    const [left, bottom, right, top] = contour.mask.bounds;
    overlay.guideU.value.set(...u, dot(snap.anchor, u) - dot(snap.anchor, oldU));
    overlay.guideV.value.set(...v, dot(snap.anchor, v) - dot(snap.anchor, oldV));
    overlay.guideBox.value.set(left, bottom, right - left, top - bottom);
    overlay.guideMask.value = contour.texture;
    overlay.guideBand.value = Math.max(0.2, Math.min(2.5, Math.min(right - left, top - bottom) * 0.12));
    return;
  }
  overlay.guideU.value.set(...u, region.u);
  overlay.guideV.value.set(...v, region.v);
  overlay.guideHalfSize.value.set(region.width / 2, region.height / 2);
  overlay.guideBand.value = Math.max(0.2, Math.min(2.5, Math.min(region.width, region.height) * 0.06));
}
