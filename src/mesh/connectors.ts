import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { connectorFields, connectorProblem, minimumPegWidth, taperedTipRatio } from './connectorSettings.ts';
import { distanceToSegment } from './cutGuide.ts';
import { crossesRay, sectionBounds } from './cutSections.ts';
import { projectedSeam } from './cutFaces.ts';
import { prepareCutStl, CutPrecisionError } from './cutPrecision.ts';
import type { splitClosedSurface } from './planeSurfaceCut.ts';
import { planeFrame } from './plane.ts';
import type { CutFootprint } from './plane.ts';
import type { ConnectorFit, ConnectorSettings, Plane, Vec2, Vec3 } from './types.ts';

const SIDES = 32;

export function surfaceFootprint(seam: Float32Array, plane: Plane) {
  return sectionBounds(Array.from(projectedSeam(seam, planeFrame(plane)), ([a]) => a));
}

/** Keep the verified exterior byte-for-byte. Re-encoding a whole boolean
 * solid can create coincident edges in unrelated miniature details. Tag the
 * cap separately so only the cap and connector come back from the kernel. */
export function placeSurfaceConnector(kernel: ManifoldToplevel, cut: NonNullable<ReturnType<typeof splitClosedSurface>>,
  settings: ConnectorSettings, footprint = surfaceFootprint(cut.seam, cut.plane)) {
  const { plane, halves, seam, capTriangles } = cut;
  if (!capTriangles) throw new Error('The connector needs a shared cut face. Move the plane through solid material.');
  const firstId = kernel.Manifold.reserveIDs(4);
  const bodies: Manifold[] = [];
  function tagged(side: number) {
    const { positions, indices } = halves[side].mesh;
    const body = kernel.Manifold.ofMesh(new kernel.Mesh({
      numProp: 3, vertProperties: positions, triVerts: indices,
      runOriginalID: Uint32Array.of(firstId + side, firstId + side + 2),
      runIndex: Uint32Array.of(0, indices.length - 3 * capTriangles, indices.length),
    }));
    bodies.push(body);
    return body;
  }
  function stitch(body: Manifold, side: number) {
    const original = halves[side].mesh;
    const patch = body.getMesh();
    const exterior = original.indices.subarray(0, original.indices.length - 3 * capTriangles);
    const extra: number[] = [];
    const vertices = new Map<number, number>();
    const added: number[] = [];
    for (let run = 0; run < patch.runOriginalID.length; run++) {
      if (patch.runOriginalID[run] === firstId + side) continue;
      for (let i = patch.runIndex[run]; i < patch.runIndex[run + 1]; i++) {
        const id = patch.triVerts[i];
        if (!vertices.has(id)) {
          vertices.set(id, (original.positions.length + extra.length) / 3);
          const start = id * patch.numProp;
          extra.push(patch.vertProperties[start], patch.vertProperties[start + 1], patch.vertProperties[start + 2]);
        }
        added.push(vertices.get(id)!);
      }
    }
    const positions = new Float32Array(original.positions.length + extra.length);
    positions.set(original.positions);
    positions.set(extra, original.positions.length);
    const indices = new Uint32Array(exterior.length + added.length);
    indices.set(exterior);
    indices.set(added, exterior.length);
    const result = prepareCutStl(kernel, { positions, indices }, 3, true);
    if (Math.abs(result.volume - body.volume()) > Math.max(1e-6, body.volume() * 1e-6)) {
      throw new CutPrecisionError('The joint changed the surrounding material. Try another seat or a flat cut.');
    }
    return result;
  }
  try {
    const { pair, fit } = placeConnector(kernel, [tagged(0), tagged(1)], plane, { footprint, seam }, settings);
    bodies.push(...pair);
    return { fit, halves: [stitch(pair[0], 0), stitch(pair[1], 1)] as const };
  } finally { bodies.forEach((body) => body.delete()); }
}
const wallAllowance = (settings: ConnectorSettings): number => settings.nozzle === '0.2' ? 0.6 : 0.8;
const cornerFactor = (settings: ConnectorSettings): number => settings.shape === 'square' ? Math.SQRT2 : 1;

/** Outer loops and cavities define which U/V points are printable material. */
function edgeClearance(point: Vec2, edges: [Vec2, Vec2][]): number {
  let distance = Infinity, inside = false;
  for (const [a, b] of edges) {
    distance = Math.min(distance, distanceToSegment(point, a, b));
    if (crossesRay(point, a, b)) inside = !inside;
  }
  return inside ? Math.sqrt(distance) : 0;
}

/** Auto proposes one peg in the largest usable patch, with a bounded number of
 * thickness checks against both actual solids. Manual uses the same face and wall checks. */
export function placeConnector(kernel: ManifoldToplevel, pair: [Manifold, Manifold], plane: Plane,
  face: { footprint: CutFootprint; seam: Float32Array }, settings: ConnectorSettings): { pair: [Manifold, Manifold]; fit: ConnectorFit } {
  const issue = connectorProblem(settings);
  if (issue) throw new Error(issue);
  const [left, bottom, right, top] = face.footprint;
  const origin: Vec2 = [(left + right) / 2, (bottom + top) / 2];
  const edges = [...projectedSeam(face.seam, planeFrame(plane))];
  const minimum = minimumPegWidth(settings);
  function limit(point: Vec2): number {
    return Math.max(0, Math.min(connectorFields.diameter.max,
      2 * ((edgeClearance(point, edges) - wallAllowance(settings)) / cornerFactor(settings) - settings.clearance)));
  }
  function place(u: number, v: number, diameter: number, depth: number, faceLimit: number) {
    const fitted = { ...settings, u: u - origin[0], v: v - origin[1], diameter, depth };
    return { pair: connectCutPair(kernel, pair, plane, face.footprint, fitted), fit: { origin, settings: fitted, faceLimit } };
  }
  if (settings.placement !== 'auto') {
    const [u, v] = [origin[0] + settings.u, origin[1] + settings.v];
    const max = limit([u, v]);
    if (max + 1e-7 < settings.diameter) throw new Error(max < minimum
      ? 'The connector needs more room on the cut face. Choose material farther from the edge or a hole.'
      : 'There is room for up to ' + (Math.floor(max * 10) / 10) + ' mm across here. Narrow the peg or move it.');
    return place(u, v, settings.diameter, settings.depth, max);
  }

  const seats: { u: number; v: number; max: number }[] = [];
  function check(u: number, v: number): void {
    const max = limit([u, v]);
    if (max >= minimum) seats.push({ u, v, max });
  }
  check(...origin);
  for (let i = 0; i < 11; i++) for (let j = 0; j < 11; j++) {
    check(left + (right - left) * (i + 0.5) / 11, bottom + (top - bottom) * (j + 0.5) / 11);
  }
  // A large cut can contain a small suitable limb outside the coarse grid cells.
  // Sample inward from a bounded number of seam edges, on the material side.
  const step = Math.max(1, Math.ceil(edges.length / 32));
  const reach = (minimum / 2 + settings.clearance) * cornerFactor(settings) + wallAllowance(settings) + 0.05;
  for (let i = 0; i < edges.length; i += step) {
    const [[a, b], [c, d]] = edges[i];
    const length = Math.hypot(c - a, d - b);
    if (length < 1e-7) continue;
    const du = (d - b) / length * reach, dv = (a - c) / length * reach;
    check((a + c) / 2 + du, (b + d) / 2 + dv);
    check((a + c) / 2 - du, (b + d) / 2 - dv);
  }
  seats.sort((a, b) => b.max - a.max);
  if (!seats.length) throw new Error('No connector fits inside this cut face at the selected nozzle size. Try a wider seam or use the flat cut.');
  const choices: typeof seats = [];
  for (const seat of seats) {
    if (choices.some((other) => Math.hypot(seat.u - other.u, seat.v - other.v) < reach)) continue;
    choices.push(seat);
    if (choices.length === 5) break;
  }
  // Exhaust full-size seats before reducing depth, then width. A shallow
  // pocket at the center says little about the rest of the cut face.
  const short = Math.max(connectorFields.depth.min, settings.depth * 0.55);
  const trials = choices.flatMap((seat) => {
    const width = Math.min(settings.diameter, seat.max);
    const sizes = [[width, settings.depth], [width, short], [Math.max(minimum, width * 0.75), short],
      [minimum, connectorFields.depth.min]];
    return sizes.flatMap(([diameter, depth], i) =>
      i && sizes[i - 1][0] === diameter && sizes[i - 1][1] === depth ? [] : [{ seat, diameter, depth }]);
  });
  trials.sort((a, b) => b.diameter - a.diameter || b.depth - a.depth);
  for (const { seat, diameter, depth } of trials) {
    try { return place(seat.u, seat.v, diameter, depth, seat.max); }
    catch (error) {
      if (!(error instanceof Error) || !/thin wall|could not be built|interfere/.test(error.message)) throw error;
    }
  }
  throw new Error('The candidate seats are too thin for this peg and socket. Shorten the depth, choose Manual, or use the flat cut.');
}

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
  const wall = wallAllowance(settings);
  const wallRadius = socketRadius * cornerFactor(settings) + wall;
  if (!(u - wallRadius >= minU && u + wallRadius <= maxU && v - wallRadius >= minV && v + wallRadius <= maxV)) {
    throw new Error('The connector needs more room on the cut face. Reduce its diameter or change the U/V offsets.');
  }
  const center = frame.n.map((n, i) => n * plane.offset + frame.u[i] * u + frame.v[i] * v) as Vec3;
  const socketIndex = settings.pegSide === 'negative' ? 0 : 1;
  const direction = socketIndex === 0 ? 1 : -1;
  const directionV = frame.v.map((value) => value * direction) as Vec3;
  const directionNormal = frame.n.map((value) => value * direction) as Vec3;
  const embed = Math.min(settings.depth, Math.max(wall, radius));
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
    if (!fits(pegPart, feature(wallRadius, -embed - wall, -epsilon, 'round')) ||
        !fits(socketPart, feature(wallRadius, epsilon, socketDepth + wall, 'round'))) {
      throw new Error('The connector would break through the model or leave a thin wall. Shorten it, narrow it, or change its offsets.');
    }
    // A tapered peg is widest at its buried base. The bore keeps that full width at
    // the opening and the requested radial clearance at its narrower end.
    const tip = settings.shape === 'tapered' ? radius * taperedTipRatio : radius;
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
