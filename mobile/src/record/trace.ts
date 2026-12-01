import { bbox, boxDiag, makeFrame, toLngLat, toXY, type LngLat, type XY } from '../core/geo';
import { prepareShape } from '../core/match/matcher';
import { likenessLines } from '../core/score';
import type { Stroke } from '../core/shapes';
import { GUIDE_TOL_M } from './guide';

/**
 * Walking a drawing from where you stand, with no street search: the drawing goes on the map
 * north up, starting at your position, and the walk is checked against it as you go.
 */

/** Streets rarely run exactly along a drawing, so the walk comes out about this much longer. */
export const TRACE_DETOUR = 1.2;
/** How close to the drawing counts as drawn: 4% of its size, from 25 m (GPS is often 5–15 m off) to 60 m. */
export const TRACE_TOL = { share: 0.04, min: GUIDE_TOL_M, max: 60 };

export interface PlacedDrawing {
  art: LngLat[][]; // the drawing's lines, in walking order
  lead: LngLat[][]; // straight hops between lines, walked with the pen up
  plannedM: number; // lines and hops
  tol: number; // metres
}

export function traceTolerance(diagM: number): number {
  return Math.round(Math.min(TRACE_TOL.max, Math.max(TRACE_TOL.min, TRACE_TOL.share * diagM)));
}

const dist = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/**
 * The drawing on the map, north up, its first line starting at `here`, sized so that walking it
 * along real streets comes to about `walkM`. Null when there is nothing to walk.
 */
export function placeDrawing(strokes: Stroke[], here: LngLat, walkM: number): PlacedDrawing | null {
  const shape = prepareShape(strokes);
  if (!shape || walkM <= 0) return null;
  const lines = shape.lines.map((l) => l.pts);
  const hops = lines.slice(1).reduce((s, l, i) => s + dist(lines[i][lines[i].length - 1], l[0]), 0);
  const scale = walkM / TRACE_DETOUR / (shape.length + hops); // metres per drawing unit
  const [sx, sy] = lines[0][0];
  const f = makeFrame(here);
  const place = ([x, y]: XY): LngLat => toLngLat(f, [(x - sx) * scale, (y - sy) * scale]);
  const art = lines.map((l) => l.map(place));
  const lead = lines.slice(1).map((l, i) => [place(lines[i][lines[i].length - 1]), place(l[0])]);
  const diag = boxDiag(bbox(art.flat().map((p) => toXY(f, p))));
  return { art, lead, plannedM: (shape.length + hops) * scale, tol: traceTolerance(diag) };
}

/** How much the walk looks like the drawing where it was placed, 0–1: the same measure as route options. */
export function traceLikeness(art: LngLat[][], walked: LngLat[][]): number {
  const all = art.flat();
  if (all.length === 0 || !walked.some((l) => l.length > 1)) return 0;
  const f = makeFrame(all[0]);
  const xy = (lines: LngLat[][]) => lines.map((l) => l.map((p) => toXY(f, p)));
  return likenessLines(xy(art), xy(walked));
}

/** The same drawing moved, unchanged in size and direction, so its first line starts at `start`. */
export function moveDrawing<T extends { art: LngLat[][]; lead: LngLat[][] }>(d: T, start: LngLat): T {
  const from = makeFrame(d.art[0][0]);
  const to = makeFrame(start);
  const move = (p: LngLat) => toLngLat(to, toXY(from, p));
  return { ...d, art: d.art.map((l) => l.map(move)), lead: d.lead.map((l) => l.map(move)) };
}
