import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { connectorProblem } from './connectorSettings.ts';
import { planeFrame } from './plane.ts';
import type { CutFootprint } from './plane.ts';
import type { ConnectorSettings, Plane, Vec3 } from './types.ts';

const SIDES = 32;
const WALL_MM = 0.8;
const TAPER_TIP = 0.7;
/** Return new caller-owned solids in positive/negative order. A larger probe checks the
 * existing walls and peg seat before either part changes. Both outputs share world mm. */
export function connectCutPair(kernel: ManifoldToplevel, pair: [Manifold, Manifold], plane: Plane,
  [minU, minV, maxU, maxV]: CutFootprint, settings: ConnectorSettings): [Manifold, Manifold] {
  const problem = connectorProblem(settings);
  if (problem) throw new Error(problem);
  const frame = planeFrame(plane);
  const scale = Math.max(1, ...pair.flatMap((body) => {
    const { min, max } = body.boundingBox();
    return [...min, ...max].map(Math.abs);
  }));
  const epsilon = Math.max(0.001, scale * 4e-7);
  if (epsilon >= settings.clearance / 2) throw new Error('Move the model closer to the origin and cut again for this connector tolerance.');
  const u = (minU + maxU) / 2 + settings.u, v = (minV + maxV) / 2 + settings.v;
  const radius = settings.diameter / 2, socketRadius = radius + settings.clearance;
  // A circular probe encloses the entire socket, including corners of the square key.
  const wallRadius = socketRadius * (settings.shape === 'square' ? Math.SQRT2 : 1) + WALL_MM;
  if (!(u - wallRadius >= minU && u + wallRadius <= maxU && v - wallRadius >= minV && v + wallRadius <= maxV)) {
    throw new Error('The connector needs more room on the cut face. Reduce its diameter or change the U/V offsets.');
  }
  const center = frame.n.map((n, i) => n * plane.offset + frame.u[i] * u + frame.v[i] * v) as Vec3;
  const socketIndex = settings.pegSide === 'negative' ? 0 : 1;
  const direction = socketIndex === 0 ? 1 : -1;
  const directionV = frame.v.map((value) => value * direction) as Vec3;
  const directionNormal = frame.n.map((value) => value * direction) as Vec3;
  const embed = Math.min(settings.depth, Math.max(WALL_MM, radius));
  const socketDepth = settings.depth + settings.clearance;
  const tools: Manifold[] = [];

  function feature(r: number, from: number, to: number, shape: ConnectorSettings['shape'], tip = r): Manifold {
    const height = to - from;
    const local = shape === 'square'
      ? kernel.Manifold.cube([2 * r, 2 * r, height])
      : kernel.Manifold.cylinder(height, r, tip, SIDES);
    const base = center.map((value, i) => value + directionNormal[i] * from
      - (shape === 'square' ? r * (frame.u[i] + directionV[i]) : 0)) as Vec3;
    try {
      const placed = local.transform([...frame.u, 0, ...directionV, 0, ...directionNormal, 0, ...base, 1]);
      tools.push(placed);
      return placed;
    } finally {
      local.delete();
    }
  }

  function fits(body: Manifold, probe: Manifold): boolean {
    const outside = probe.subtract(body);
    try {
      return outside.status() === 'NoError' && Math.abs(outside.volume()) <= Math.max(1e-6, probe.volume() * 1e-6);
    } finally {
      outside.delete();
    }
  }

  let outputs: [Manifold, Manifold] | undefined;
  try {
    const socketPart = pair[socketIndex], pegPart = pair[1 - socketIndex];
    if (!fits(pegPart, feature(wallRadius, -embed - WALL_MM, -epsilon, 'round')) ||
        !fits(socketPart, feature(wallRadius, epsilon, socketDepth + WALL_MM, 'round'))) {
      throw new Error('The connector would break through the model or leave a thin wall. Shorten it, narrow it, or change its offsets.');
    }
    // A tapered peg is widest at its buried base. The bore keeps that full width at
    // the opening and the requested radial clearance at its narrower end.
    const tip = settings.shape === 'tapered' ? radius * TAPER_TIP : radius;
    const peg = feature(radius, -embed, settings.depth, settings.shape, tip);
    const bore = feature(socketRadius, -epsilon, socketDepth, settings.shape, tip + settings.clearance);
    const enlarged = pegPart.add(peg);
    try {
      const recessed = socketPart.subtract(bore);
      outputs = socketIndex === 0 ? [recessed, enlarged] : [enlarged, recessed];
    } catch (error) {
      enlarged.delete();
      throw error;
    }
    if (outputs.some((body) => body.status() !== 'NoError' || !Number.isFinite(body.volume()) || body.volume() <= 0) ||
        enlarged.volume() <= pegPart.volume() || outputs[socketIndex].volume() >= socketPart.volume()) {
      throw new Error('The connector could not be built as two closed parts. Adjust its dimensions or placement.');
    }
    const interference = kernel.Manifold.intersection(outputs);
    try {
      if (interference.status() !== 'NoError' || Math.abs(interference.volume()) > Math.max(1e-6, peg.volume() * 1e-6)) {
        throw new Error('The peg and socket interfere in the assembled position. Adjust the clearance or use another cut.');
      }
    } finally {
      interference.delete();
    }
    return outputs;
  } catch (error) {
    outputs?.forEach((body) => body.delete());
    throw error;
  } finally {
    tools.forEach((body) => body.delete());
  }
}
