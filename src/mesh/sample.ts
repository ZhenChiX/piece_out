import { writeBinaryStl } from './stl.ts';

export const sergeantSamplePath = '/__pieceout_stress/sergeant.stl';

/** The supplied fixture is served only by an opted-in local development build. */
export async function sergeantSampleStl(): Promise<File> {
  const response = await fetch(sergeantSamplePath);
  if (!response.ok) throw new Error('The temporary Sergeant sample is unavailable. Open its STL directly.');
  return new File([await response.blob()], 'Scoundrel_sergeant_body.stl', { type: 'model/stl' });
}

/** Build a small watertight lathed fixture in millimeters, including both flat caps. */
export function sampleStl(): File {
  const profile = [
    [12, 0], [12, 1.5], [11.6, 2], [11.6, 3.5], [9, 4.5], [7.4, 7],
    [5.8, 13], [5.4, 18], [6.3, 20], [7.3, 20.8], [7.3, 22.2], [5, 23.2],
    [5.7, 24.5], [6.2, 26.2], [6.1, 28], [5.4, 29.8], [4, 31.1], [2, 32], [0.7, 32.4],
  ];
  const segments = 64;
  const positions: number[] = [];
  const indices: number[] = [];
  for (const [radius, z] of profile) {
    for (let segment = 0; segment < segments; segment++) {
      const angle = segment * 2 * Math.PI / segments;
      positions.push(radius * Math.cos(angle), radius * Math.sin(angle), z);
    }
  }
  const bottom = positions.length / 3;
  const top = bottom + 1;
  const topRing = (profile.length - 1) * segments;
  positions.push(0, 0, 0, 0, 0, profile[profile.length - 1][1]);

  for (let segment = 0; segment < segments; segment++) {
    const next = (segment + 1) % segments;
    indices.push(bottom, next, segment, top, topRing + segment, topRing + next);
    for (let ring = 0; ring < profile.length - 1; ring++) {
      const base = ring * segments;
      indices.push(base + segment, base + next, base + next + segments);
      indices.push(base + segment, base + next + segments, base + segment + segments);
    }
  }
  const bytes = writeBinaryStl({ positions: new Float32Array(positions), indices: new Uint32Array(indices) });
  return new File([bytes], 'sample-pawn.stl', { type: 'model/stl' });
}
