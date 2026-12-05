import { Color } from 'three';
import type { MeshStandardMaterial, PointsMaterial } from 'three';
import { overhangThreshold, PLATE_CONTACT_MM } from '../mesh/overhang.ts';

export const previewColors = { positive: '#d9a05c', negative: '#599dd6', seam: '#fff0b9', overhang: '#f08767', missed: '#f64f62' };

/** One set of overhang uniforms per part, shared by its Full and Fast representations. */
export function createSurfaceOverlay() {
  return { previewOverhangs: { value: false }, previewSlope: { value: -1 },
    previewOverhang: { value: new Color(previewColors.overhang) } };
}

type Overlay = ReturnType<typeof createSurfaceOverlay>;

/** Shade overhangs from geometric normals independently of display smoothing. */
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
uniform float selectionRim, previewSlope;
uniform bool previewOverhangs;
uniform vec3 previewOverhang;
` + shader.fragmentShader.replace('#include <opaque_fragment>', `
${surface ? 'outgoingLight += selectionRim * vec3(0.3, 0.8, 1.0) * pow(1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), 2.5);' : ''}
${surface ? `if (previewOverhangs) {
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

export function updateSurfaceOverlay(overlay: Overlay, angle: number | null): void {
  overlay.previewOverhangs.value = angle !== null;
  if (angle !== null) overlay.previewSlope.value = overhangThreshold(angle);
}
