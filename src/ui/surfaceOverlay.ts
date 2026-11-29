import { Color, Vector3, Vector4 } from 'three';
import type { MeshStandardMaterial, PointsMaterial } from 'three';
import { overhangThreshold, PLATE_CONTACT_MM } from '../mesh/overhang.ts';
import { planeFrame } from '../mesh/plane.ts';
import type { Plane } from '../mesh/types.ts';

export const previewColors = { positive: '#d9a05c', negative: '#599dd6', seam: '#fff0b9', overhang: '#f08767', missed: '#f64f62' };

/** One set of uniforms per part, shared by its Full and Fast representations. */
export function createSurfaceOverlay() {
  return {
    previewMode: { value: 0 },
    previewPlane: { value: new Vector4() },
    previewU: { value: new Vector3() },
    previewV: { value: new Vector3() },
    previewRegion: { value: new Vector4() },
    previewFinite: { value: 0 },
    previewSlope: { value: -1 },
    previewPositive: { value: new Color(previewColors.positive) },
    previewNegative: { value: new Color(previewColors.negative) },
    previewSeam: { value: new Color(previewColors.seam) },
    previewOverhang: { value: new Color(previewColors.overhang) },
  };
}

type Overlay = ReturnType<typeof createSurfaceOverlay>;

/** Shade the world-space seam and its sides without cutting or duplicating the draw mesh.
 * Derivatives provide a screen-width seam and a geometric normal independent of smoothing. */
export function installSurfaceOverlay(
  material: MeshStandardMaterial | PointsMaterial, uniforms: Overlay, surface: boolean,
): void {
  const rim = { value: 0 };
  material.userData.rim = rim;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, { selectionRim: rim });
    shader.vertexShader = 'varying vec3 previewWorld;\n' + shader.vertexShader.replace(
      '#include <project_vertex>', 'previewWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\n#include <project_vertex>');
    shader.fragmentShader = `
varying vec3 previewWorld;
uniform float selectionRim, previewMode, previewFinite, previewSlope;
uniform vec4 previewPlane, previewRegion;
uniform vec3 previewU, previewV, previewPositive, previewNegative, previewSeam, previewOverhang;
` + shader.fragmentShader.replace('#include <opaque_fragment>', `
${surface ? 'outgoingLight += selectionRim * vec3(0.3, 0.8, 1.0) * pow(1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), 2.5);' : ''}
if (previewMode == 1.0) {
  vec2 uv = vec2(dot(previewWorld, previewU), dot(previewWorld, previewV));
  float distanceToPlane = dot(previewWorld, previewPlane.xyz) - previewPlane.w;
  float px = max(0.000001, fwidth(distanceToPlane));
  if (previewFinite == 0.0 || all(lessThanEqual(abs(uv - previewRegion.xy), previewRegion.zw))) {
    vec3 sideColor = distanceToPlane >= 0.0 ? previewPositive : previewNegative;
    outgoingLight = mix(outgoingLight, sideColor, 0.73);
    outgoingLight = mix(outgoingLight, previewSeam, 1.0 - smoothstep(px * 1.15, px * 2.25, abs(distanceToPlane)));
  }
}
${surface ? `if (previewMode == 2.0) {
  vec3 face = cross(dFdx(previewWorld), dFdy(previewWorld));
  float lengthSquared = dot(face, face);
  float outwardZ = face.z * (gl_FrontFacing ? 1.0 : -1.0) * inversesqrt(max(lengthSquared, 1e-30));
  if (outwardZ < previewSlope && previewWorld.z > ${PLATE_CONTACT_MM}) outgoingLight = mix(outgoingLight, previewOverhang, 0.82);
}` : ''}
#include <opaque_fragment>`);
  };
  // Three caches shader programs by this identifier. Uniform values remain per material.
  material.customProgramCacheKey = () => surface ? 'pieceout-preview-surface' : 'pieceout-preview-points';
}

/** Update the overlay from the visible cutter or the active Support angle. */
export function updateSurfaceOverlay(overlay: Overlay, plane: Plane | null, angle: number | null): void {
  overlay.previewMode.value = plane ? 1 : angle === null ? 0 : 2;
  if (angle !== null) overlay.previewSlope.value = overhangThreshold(angle);
  if (!plane) return;
  const { u, v, n } = planeFrame(plane);
  overlay.previewPlane.value.set(...n, plane.offset);
  overlay.previewU.value.fromArray(u);
  overlay.previewV.value.fromArray(v);
  overlay.previewFinite.value = Number(Boolean(plane.region));
  if (plane.region) {
    const { u, v, width, height } = plane.region;
    overlay.previewRegion.value.set(u, v, width / 2, height / 2);
  }
}
