import { planeFrame } from '../mesh/plane.ts';
import type { CutPreview, CutSide, Vec3 } from '../mesh/types.ts';
import type { ViewportPart } from './scene.ts';

export type CutDisplay = {
  replacements: Map<string, ViewportPart[]>;
  sides: Map<string, CutSide>;
  seams: { positions: Float32Array; translation: Vec3 }[];
};

export function cutPieceId(id: string, side: CutSide): string {
  return 'cut-' + id + '-' + side;
}

/** Show both pieces without editing the scene. An exploded view offsets only
 * the display, measured along the preview plane's world normal. */
export function cutDisplay(result: CutPreview, separation: number): CutDisplay {
  const { n } = planeFrame(result.plane);
  const replacements = new Map<string, ViewportPart[]>();
  const sides = new Map<string, CutSide>();
  const seams: CutDisplay['seams'] = [];
  for (const { id, pieces, seam, detached } of result.results) {
    replacements.set(id, pieces.map((asset, i) => {
      const side = i === 0 ? 'positive' : 'negative';
      const sign = i === 0 ? 1 : -1;
      const distance = detached ? side === detached ? sign * separation : 0 : sign * separation / 2;
      const translation = n.map((value) => value * distance) as Vec3;
      if (seam && (separation || i === 0)) seams.push({ positions: seam, translation });
      const previewId = cutPieceId(id, side);
      sides.set(previewId, side);
      return { id: previewId, asset, side, rotation: [0, 0, 0], translation };
    }));
  }
  return { replacements, sides, seams };
}
