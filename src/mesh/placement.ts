import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { rotationMatrix, transformPoint, xyzDegrees } from './transform.ts';
import type { ParsedStl } from './stl.ts';
import type { FaceAnchor, PartPose } from './types.ts';

const TO_RADIANS = Math.PI / 180;
const DOWN = new Vector3(0, 0, -1);

/** Find the selected face's new XYZ orientation and the full mesh's lowest Z in world mm.
 * The anchor is an outward facet normal and a point in unposed asset coordinates. */
export function platePose(mesh: ParsedStl, pose: PartPose, anchor?: FaceAnchor): { pose: PartPose; minZ: number } {
  let rotation = pose.rotation;
  if (anchor) {
    const current = new Quaternion().setFromEuler(new Euler(
      rotation[0] * TO_RADIANS, rotation[1] * TO_RADIANS, rotation[2] * TO_RADIANS, 'XYZ',
    ));
    const normal = new Vector3(...anchor.normal).normalize().applyQuaternion(current);
    const turn = new Quaternion().setFromUnitVectors(normal, DOWN);
    rotation = xyzDegrees(new Matrix4().makeRotationFromQuaternion(turn.multiply(current)).elements);
  }
  const matrix = rotationMatrix(mesh.bounds, rotation, pose.translation);
  const positions = mesh.positions;
  let minZ = Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    minZ = Math.min(minZ, matrix[2] * positions[i] + matrix[6] * positions[i + 1] + matrix[10] * positions[i + 2] + matrix[14]);
  }
  if (anchor) {
    const faceZ = transformPoint(matrix, anchor.point)[2];
    const size = Math.max(...mesh.bounds.max.map((value, axis) => value - mesh.bounds.min[axis]));
    const tolerance = Math.max(0.00001, size * 2e-7);
    if (faceZ - minZ > tolerance) {
      throw new Error('This face would put geometry below the plate. Pick an outside face or use Drop to plate.');
    }
  }
  return { pose: { id: pose.id, rotation, translation: pose.translation }, minZ };
}
