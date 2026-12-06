import { planeFrame, pointOnPlane } from './plane.ts';
import type { CutFootprint } from './plane.ts';
import type { Plane, SeamAnchor, Vec2 } from './types.ts';

/** One area of material in the plane's U/V millimeters, with its outer ring first. */
export type MaterialSection = Vec2[][];

/** A parity ray works for concave sections and their holes. */
export function crossesRay([x, y]: Vec2, [ax, ay]: Vec2, [bx, by]: Vec2): boolean {
  return (ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay);
}

export function contains(point: Vec2, loop: Vec2[]): boolean {
  let inside = false;
  for (let i = 0; i < loop.length; i++) if (crossesRay(point, loop[i], loop[(i + 1) % loop.length])) inside = !inside;
  return inside;
}

export function sectionBounds(loop: Vec2[]): CutFootprint {
  let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
  for (const [x, y] of loop) {
    left = Math.min(left, x); right = Math.max(right, x);
    bottom = Math.min(bottom, y); top = Math.max(top, y);
  }
  return [left, bottom, right, top];
}

/** Group nested rings by material parity. An island inside a bore starts a new section. */
export function materialSections(loops: Vec2[][]): MaterialSection[] {
  const rings = loops.map((loop) => {
    const [originX, originY] = loop[0];
    // Use a local origin so a distant small bore does not lose area to cancellation.
    const twiceArea = loop.reduce((sum, [x, y], i) => {
      const [nextX, nextY] = loop[(i + 1) % loop.length];
      return sum + (x - originX) * (nextY - originY) - (nextX - originX) * (y - originY);
    }, 0);
    return { loop, bounds: sectionBounds(loop), parent: -1, area: Math.abs(twiceArea) };
  });
  for (const [index, ring] of rings.entries()) {
    const [left, bottom, right, top] = ring.bounds;
    let smallest = Infinity;
    for (const [candidate, other] of rings.entries()) {
      if (other.area <= ring.area || other.area >= smallest) continue;
      const [l, b, r, t] = other.bounds;
      if (l <= left && b <= bottom && r >= right && t >= top && contains(ring.loop[0], other.loop)) {
        ring.parent = candidate;
        smallest = other.area;
      }
    }
  }
  const groups = new Map<number, MaterialSection>();
  for (const [index, ring] of rings.entries()) {
    let odd = false;
    for (let parent = ring.parent; parent >= 0; parent = rings[parent].parent) odd = !odd;
    const outer = odd ? ring.parent : index;
    if (!groups.has(outer)) groups.set(outer, [rings[outer].loop]);
    if (odd) groups.get(outer)!.push(ring.loop);
  }
  return [...groups.values()];
}

/** Place the tracking landmark in material when the section has a visible interior span. */
export function sectionAnchor(plane: Plane, section: MaterialSection): SeamAnchor {
  const [left, bottom, right, top] = sectionBounds(section[0]);
  let anchor: Vec2 = [(left + right) / 2, (bottom + top) / 2];
  if (section.filter((loop) => contains(anchor, loop)).length % 2 === 0) {
    const y = anchor[1] + (top - bottom) * 0.0001;
    const span: number[] = [];
    for (const loop of section) for (let i = 0; i < loop.length; i++) {
      const [ax, ay] = loop[i], [bx, by] = loop[(i + 1) % loop.length];
      if ((ay > y) !== (by > y)) span.push(ax + (bx - ax) * (y - ay) / (by - ay));
    }
    span.sort((a, b) => a - b);
    let widest = 0;
    anchor = section[0][0];
    for (let i = 0; i + 1 < span.length; i += 2) {
      const width = span[i + 1] - span[i];
      if (width <= widest) continue;
      widest = width;
      anchor = [(span[i] + span[i + 1]) / 2, y];
    }
  }
  return { anchor: pointOnPlane(planeFrame(plane), anchor, plane.offset),
    reach: Math.max(0.04, Math.min(0.6, Math.min(right - left, top - bottom) * 0.12)) };
}
