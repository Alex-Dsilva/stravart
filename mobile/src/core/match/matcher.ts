import { bbox, boxDiag, centroid, dist, makeFrame, polyLength, resample, sampleLines, toLngLat, transform, type Frame, type LngLat, type XY } from '../geo';
import { likenessLines } from '../score';
import { orderStrokes, strokeClosed, type Stroke } from '../shapes';
import { buildGraph, nearestNodes } from './graph';
import type { BBox, Mode, Way } from './osm';
import { poseCost, polishPose, sampleShape, searchPoses, type Pose } from './place';
import { planFromHome, planInOrder, type DayPlan, type DayXY, type Leg } from './plan';
import { buildCostGrid } from './raster';
import { pathLength, shortestPath, traceShape } from './route';

export interface MatchRequest {
  strokes: Stroke[]; // drawing-board coordinates (0–1, y down)
  mode: Mode;
  targetM: number; // wanted length: the whole route, or only the drawing when planning days
  center: LngLat; // search around here (the home, when days start from home)
  /** Split the route into daily walks of about `dailyM`; `fromHome`: each day is a loop from `center`. */
  plan?: { dailyM: number; fromHome: boolean };
}

export interface MatchedRoute {
  path: LngLat[]; // the whole way in walking order, pen down and pen up
  art: LngLat[][]; // pen down: one piece per stroke, in walking order
  links: LngLat[][]; // pen up: walking from the end of one stroke to the start of the next
  shape: LngLat[][]; // the drawing as it was placed on the map, one line per stroke
  distanceM: number; // everything, links included
  artM: number; // drawing only
  likeness: number; // 0–1
  rotation: number; // degrees
  days?: DayPlan[];
}

export type Stage = 'roads' | 'search' | 'trace';
export type Progress = (stage: Stage, frac: number) => void;

/** How far the shape's centre may move from the chosen point, per mode. */
export const SEARCH_RANGE_M: Record<Mode, number> = { walk: 1000, bike: 2000, car: 3000 };
const DETOUR = 1.2; // routes come out longer than the drawing they follow
const SCALES = [0.8, 0.9, 1, 1.12, 1.25];
const ROTATIONS = [-30, -22.5, -15, -7.5, 0, 7.5, 15, 22.5, 30];
const TRACE_CANDIDATES = 6;
const MAX_LINES = 12;

/**
 * How far the shape may move from the chosen point. When every day starts from home, the
 * drawing's start (the middle of a flower) goes on the home itself, give or take a little.
 */
export function searchRange(req: Pick<MatchRequest, 'mode' | 'plan'>): number {
  const full = SEARCH_RANGE_M[req.mode];
  return req.plan?.fromHome ? Math.min(full, Math.max(60, 0.08 * req.plan.dailyM)) : full;
}

export interface PreparedLine {
  pts: XY[];
  closed: boolean;
}

export interface PreparedShape {
  lines: PreparedLine[]; // centred, drawing units, y up, in walking order
  length: number; // drawing (pen-down) length
  radius: number; // furthest point from the centre
}

/**
 * Strokes (y down) → centred lines (y up) in walking order. Strokes that touch are joined into
 * one line; tiny ones (dots) are dropped. Jumps between lines are walked with the pen up.
 */
export function prepareShape(strokes: Stroke[]): PreparedShape | null {
  const raw: XY[][] = [];
  for (const st of orderStrokes(strokes)) {
    const line: XY[] = [];
    for (const [x, y] of st) {
      const p: XY = [x, -y];
      const last = line[line.length - 1];
      if (!last || dist(last, p) > 1e-6) line.push(p);
    }
    if (line.length > 0) raw.push(line);
  }
  const all = raw.flat();
  if (all.length < 2) return null;
  const d = boxDiag(bbox(all));
  if (d < 0.05) return null;

  // Join open strokes whose ends touch (a heart drawn in two halves is still one line).
  // Loops stay apart: the petals of a flower all touch in the middle, and each is a day's walk.
  const joined: XY[][] = [];
  let prevOpen = false;
  for (const line of raw) {
    const open = !strokeClosed(line, d, false);
    const prev = joined[joined.length - 1];
    if (prev && prevOpen && open && dist(prev[prev.length - 1], line[0]) < 0.03 * d) prev.push(...line.slice(1));
    else {
      joined.push(line.slice());
      prevOpen = open;
    }
  }
  let kept = joined.filter((l) => l.length >= 2 && polyLength(l) >= 0.015 * d);
  if (kept.length > MAX_LINES) {
    const minLen = kept.map(polyLength).sort((a, b) => b - a)[MAX_LINES - 1];
    kept = kept.filter((l) => polyLength(l) >= minLen).slice(0, MAX_LINES);
  }
  if (kept.length === 0) return null;

  const alone = kept.length === 1;
  const lines = kept.map((pts) => {
    const closed = strokeClosed(pts, d, alone);
    return { pts: closed && dist(pts[0], pts[pts.length - 1]) > 1e-6 ? [...pts, pts[0]] : pts, closed };
  });
  const c = centroid(sampleLines(lines.map((l) => l.pts), 128));
  const centred = lines.map((l) => ({ pts: l.pts.map(([x, y]) => [x - c[0], y - c[1]] as XY), closed: l.closed }));
  const radius = Math.max(...centred.flatMap((l) => l.pts.map(([x, y]) => Math.hypot(x, y))));
  return { lines: centred, length: centred.reduce((s, l) => s + polyLength(l.pts), 0), radius };
}

/**
 * The drawing as a request uses it: centred, or (days from home) with its start point at the
 * origin, so the search places the start on the home.
 */
function shapeFor(req: MatchRequest): PreparedShape | null {
  const shape = prepareShape(req.strokes);
  if (!shape || !req.plan?.fromHome) return shape;
  const [sx, sy] = shape.lines[0].pts[0];
  const lines = shape.lines.map((l) => ({ ...l, pts: l.pts.map(([x, y]) => [x - sx, y - sy] as XY) }));
  return { ...shape, lines, radius: Math.max(...lines.flatMap((l) => l.pts.map(([x, y]) => Math.hypot(x, y)))) };
}

/** Metres from the centre to the edge of the area that needs road data. */
function extentM(shape: PreparedShape, req: MatchRequest): number {
  const s0 = req.targetM / DETOUR / shape.length;
  return searchRange(req) + shape.radius * s0 * SCALES[SCALES.length - 1] + 150;
}

/** Road data needed for a request, as [south, west, north, east]. */
export function searchArea(req: MatchRequest): BBox {
  const shape = shapeFor(req);
  if (!shape) throw new Error('Draw a bigger shape first.');
  const e = extentM(shape, req);
  const f = makeFrame(req.center);
  const sw = toLngLat(f, [-e, -e]);
  const ne = toLngLat(f, [e, e]);
  return [sw[1], sw[0], ne[1], ne[0]];
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function toDays(f: Frame, days: DayXY[]): DayPlan[] {
  const ll = (lines: XY[][]) => lines.map((l) => l.map((p) => toLngLat(f, p)));
  return days.map((d, i) => ({ n: i + 1, art: ll(d.art), lead: ll(d.lead), start: toLngLat(f, d.start), artM: d.artM, totalM: d.totalM }));
}

export function matchShape(req: MatchRequest, ways: Way[], onProgress: Progress = () => {}): MatchedRoute[] {
  const shape = shapeFor(req);
  if (!shape) throw new Error('Draw a bigger shape first.');
  const g = buildGraph(ways, req.mode, req.center);
  if (g.n < 50) throw new Error('Not enough roads here for this mode. Move the map or pick another mode.');
  const lines = shape.lines.map((l) => l.pts);

  const s0 = req.targetM / DETOUR / shape.length;
  const diagM = 2 * shape.radius * s0;
  const cell = clamp(diagM / 150, 8, 40);
  const trunc = Math.max(60, 4 * cell);
  const e = extentM(shape, req);
  const grid = buildCostGrid(g, { minX: -e, minY: -e, maxX: e, maxY: e }, cell, trunc);
  onProgress('search', 0.2);

  const coarse = searchPoses(grid, lines, {
    cx: 0,
    cy: 0,
    range: searchRange(req),
    rots: ROTATIONS,
    scales: SCALES.map((k) => k * s0),
    stride: Math.max(1, Math.round(30 / cell)),
    keep: 300,
    samples: 64,
  });
  if (coarse.length === 0) throw new Error('This shape does not fit here. Try a smaller distance.');
  const fine = sampleShape(lines, 128);
  const rescored = coarse
    .map((p) => ({ ...p, cost: poseCost(grid, fine, p) }))
    .sort((a, b) => a.cost - b.cost)
    .slice(0, 40)
    .map((p) => polishPose(grid, lines, p))
    .sort((a, b) => a.cost - b.cost);
  onProgress('search', 1);

  // Candidates to trace: in different places, or (pinned to a home) at different angles or sizes.
  const pinned = Boolean(req.plan?.fromHome);
  const picked: Pose[] = [];
  for (const p of rescored) {
    const sep = 0.35 * 2 * shape.radius * p.scale;
    const distinct = (q: Pose) =>
      Math.hypot(q.x - p.x, q.y - p.y) >= sep || (pinned && (Math.abs(q.rot - p.rot) >= 15 || Math.abs(Math.log(q.scale / p.scale)) >= 0.1));
    if (picked.every(distinct)) picked.push(p);
    if (picked.length === TRACE_CANDIDATES) break;
  }

  let home = -1;
  if (req.plan?.fromHome) {
    home = nearestNodes(g, 0, 0, 400, 1)[0] ?? -1; // the search centre is the home
    if (home < 0) throw new Error('No street for this mode near your home. Put the cross on or next to a street.');
  }

  const toLL = (pts: XY[]) => pts.map((p) => toLngLat(g.frame, p));
  const nodesXY = (nodes: number[]) => nodes.map((v) => [g.x[v], g.y[v]] as XY);
  const results: (MatchedRoute & { rank: number })[] = [];
  picked.forEach((pose, k) => {
    const placed = shape.lines.map((l) => ({ pts: transform(l.pts, pose.rot, pose.scale, pose.x, pose.y), closed: l.closed }));
    const refDiag = boxDiag(bbox(placed.flatMap((l) => l.pts)));
    const pieces: number[][] = [];
    for (const l of placed) {
      const t = traceShape(g, l.pts, l.closed, { refDiag });
      if (t && t.nodes.length >= 2) pieces.push(t.nodes);
    }
    onProgress('trace', (k + 1) / picked.length);
    if (pieces.length === 0) return;

    const legs: { nodes: number[]; pen: boolean }[] = [];
    pieces.forEach((nodes, i) => {
      if (i > 0) {
        const a = pieces[i - 1][pieces[i - 1].length - 1];
        const b = nodes[0];
        if (a !== b) legs.push({ nodes: shortestPath(g, a, b) ?? [a, b], pen: false });
      }
      legs.push({ nodes, pen: true });
    });
    const all: number[] = [];
    for (const leg of legs) all.push(...(all.length ? leg.nodes.slice(1) : leg.nodes));

    const artXY = pieces.map(nodesXY);
    const like = likenessLines(placed.map((l) => l.pts), artXY);
    const artM = artXY.reduce((s, l) => s + polyLength(l), 0);
    const distanceM = pathLength(g, all);
    const off = Math.abs((req.plan ? artM : distanceM) / req.targetM - 1);
    let rank = like - 0.15 * Math.max(0, off - 0.2);

    let days: DayPlan[] | undefined;
    if (req.plan) {
      const xyDays =
        home >= 0
          ? planFromHome(g, pieces, home, req.plan.dailyM, req.mode === 'walk')
          : planInOrder(legs.map((l): Leg => ({ pts: nodesXY(l.nodes), pen: l.pen })), req.plan.dailyM);
      days = toDays(g.frame, xyDays);
      if (home >= 0) {
        // From home, a shape you mostly reach by walking without drawing, or with days far
        // over the goal, is a worse pick.
        const walked = xyDays.reduce((s, d) => s + d.totalM, 0);
        const efficiency = walked > 0 ? xyDays.reduce((s, d) => s + d.artM, 0) / walked : 0;
        const over = xyDays.filter((d) => d.totalM > 1.1 * req.plan!.dailyM).length / Math.max(1, xyDays.length);
        rank = like * (0.5 + 0.5 * efficiency) - 0.2 * over - 0.15 * Math.max(0, off - 0.2);
      }
    }

    results.push({
      path: toLL(nodesXY(all)),
      art: artXY.map(toLL),
      links: legs.filter((l) => !l.pen && l.nodes.length > 1).map((l) => toLL(nodesXY(l.nodes))),
      shape: placed.map((l) => toLL(resample(l.pts, Math.max(8, Math.round((160 * polyLength(l.pts)) / (shape.length * pose.scale)))))),
      distanceM,
      artM,
      likeness: like,
      rotation: pose.rot,
      days,
      rank,
    });
  });
  if (results.length === 0) throw new Error('Could not trace this shape here. Try another spot or distance.');
  return results
    .sort((a, b) => b.rank - a.rank)
    .slice(0, 3)
    .map(({ rank: _rank, ...r }) => r);
}
