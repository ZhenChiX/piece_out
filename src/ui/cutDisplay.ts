import { planeFrame } from '../mesh/plane.ts';
import type { CutResult, CutSide, ScenePart, Vec3 } from '../mesh/types.ts';

export type CutDisplay = {
  replacements: Map<string, ScenePart[]>;
  sides: Map<string, CutSide>;
  seams: { positions: Float32Array; translation: Vec3 }[];
};

/** Show the worker's full output parts without editing the scene. An exploded view
 * offsets only the display, measured along the accepted plane's world normal. */
export function cutDisplay(parts: ScenePart[], result: CutResult, separation: number): CutDisplay {
  const { n } = planeFrame(result.plane);
  const replacements = new Map<string, ScenePart[]>();
  const sides = new Map<string, CutSide>();
  const seams: CutDisplay['seams'] = [];
  for (const { id, pieces, seam, detached } of result.results) {
    const original = parts.find((part) => part.id === id);
    if (!original) continue;
    replacements.set(id, pieces.map((asset, i) => {
      const side = i === 0 ? 'positive' : 'negative';
      const sign = i === 0 ? 1 : -1;
      const distance = detached ? side === detached ? sign * separation : 0 : sign * separation / 2;
      const translation = n.map((value) => value * distance) as Vec3;
      if (seam && (separation || i === 0)) seams.push({ positions: seam, translation });
      const previewId = 'cut-' + id + '-' + side;
      sides.set(previewId, side);
      return { id: previewId, originalName: original.originalName, name: asset.inspection.name, asset,
        side, rotation: [0, 0, 0], translation };
    }));
  }
  return { replacements, sides, seams };
}
