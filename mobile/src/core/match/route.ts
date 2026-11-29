import { bbox, boxDiag, cumulative, pointAt, resampleBySpacing, segDistSq, type XY } from '../geo';
import { MinHeap } from './heap';
import { nearestNodes, type Graph } from './graph';

/** Pull of each anchor point on its chosen road node. Kept small: a strong pull makes the route zigzag between parallel streets. */
const EMISSION_WEIGHT = 0.1;
/**
 * Extra cost per metre for going across (×2) or against (×4) the drawing's direction.
 * High, because short side-street "teeth" look far worse than a smooth line a little off the drawing.
 */
const DIRECTION_WEIGHT = 2;
/** Being this close to the drawing (as a share of the tolerance) costs nothing. */
const DEAD_ZONE = 0.4;
/** Cap on the (distance / tolerance)² penalty, so long detours stay possible when nothing else works. */
const OFFSET_CAP = 16;
/**
 * Road nodes kept per anchor, at least this far apart. Without the gap, all of them can
 * sit on one tiny side street and the route is forced into a "tooth" to visit it.
 */
const CANDIDATES = 12;
const CANDIDATE_GAP_M = 12;

/** Nearest-first nodes, skipping any closer than `gap` metres to one already picked. */
function spreadOut(g: Graph, nearest: number[], k: number, gap: number): number[] {
  const picked: number[] = [];
  for (const v of nearest) {
    if (picked.every((u) => (g.x[u] - g.x[v]) ** 2 + (g.y[u] - g.y[v]) ** 2 >= gap * gap)) picked.push(v);
    if (picked.length === k) break;
  }
  return picked;
}

/**
 * Trace a placed shape (metres) through the road graph.
 *
 * Anchors are spread along the shape. Each anchor keeps a few nearby road nodes as
 * candidates, and a Viterbi pass picks one per anchor. Moving from one anchor to the next
 * is a shortest path whose cost grows with the distance from that part of the drawing
 * and with going against its direction, so the route hugs the drawn line.
 * One multi-source Dijkstra per step gives every candidate's best predecessor at once.
 */
export interface Trace {
  nodes: number[];
  length: number;
}

class Workspace {
  dist: Float64Array;
  parent: Int32Array;
  seen: Int32Array;
  done: Int32Array;
  run = 0;
  heap = new MinHeap(4096);
  constructor(n: number) {
    this.dist = new Float64Array(n);
    this.parent = new Int32Array(n);
    this.seen = new Int32Array(n);
    this.done = new Int32Array(n);
  }
}

const workspaces = new WeakMap<Graph, Workspace>();

function workspaceFor(g: Graph): Workspace {
  let ws = workspaces.get(g);
  if (!ws) {
    ws = new Workspace(g.n);
    workspaces.set(g, ws);
  }
  return ws;
}

/**
 * Plain shortest path (by road length and road-class preference) between two nodes, used for
 * the pen-up walk from one stroke to the next. Null if not found within `budget` nodes.
 */
export function shortestPath(g: Graph, from: number, to: number, budget = 400_000): number[] | null {
  if (from === to) return [from];
  const ws = workspaceFor(g);
  const run = ++ws.run;
  const heap = ws.heap;
  heap.clear();
  ws.seen[from] = run;
  ws.dist[from] = 0;
  ws.parent[from] = -1;
  heap.push(0, from);
  while (heap.size > 0) {
    const d = heap.peekKey();
    const v = heap.pop();
    if (ws.done[v] === run || d > ws.dist[v]) continue;
    ws.done[v] = run;
    if (v === to) {
      const path: number[] = [];
      for (let u = to; u !== -1; u = ws.parent[u]) path.push(u);
      return path.reverse();
    }
    if (--budget < 0) return null;
    for (let e = g.first[v]; e < g.first[v + 1]; e++) {
      const w = g.to[e];
      const c = d + g.len[e] * g.mult[e];
      if (ws.seen[w] !== run || c < ws.dist[w]) {
        ws.seen[w] = run;
        ws.dist[w] = c;
        ws.parent[w] = v;
        heap.push(c, w);
      }
    }
  }
  return null;
}

/** Dense polyline piece in flat arrays, for fast nearest-segment queries without allocation. */
interface Piece {
  x: Float64Array;
  y: Float64Array;
}

function makePiece(pts: XY[]): Piece {
  return { x: Float64Array.from(pts, (p) => p[0]), y: Float64Array.from(pts, (p) => p[1]) };
}

let nearestIndex = 0;
/** Squared distance from (px, py) to the piece; sets `nearestIndex` to the closest segment. */
function nearestSq(pc: Piece, px: number, py: number): number {
  let best = Infinity;
  const n = pc.x.length;
  if (n === 1) {
    nearestIndex = 0;
    return (pc.x[0] - px) ** 2 + (pc.y[0] - py) ** 2;
  }
  for (let i = 0; i + 1 < n; i++) {
    const ax = pc.x[i];
    const ay = pc.y[i];
    const dx = pc.x[i + 1] - ax;
    const dy = pc.y[i + 1] - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = ax + t * dx - px;
    const ey = ay + t * dy - py;
    const d2 = ex * ex + ey * ey;
    if (d2 < best) {
      best = d2;
      nearestIndex = i;
    }
  }
  return best;
}

interface Reached {
  cost: number;
  path: number[];
}

function step(
  g: Graph,
  ws: Workspace,
  sources: Map<number, number>,
  targets: number[],
  pc: Piece,
  s: number,
  bound: number,
  budget: { left: number },
): Map<number, Reached> {
  const run = ++ws.run;
  const heap = ws.heap;
  heap.clear();
  const cost = (v: number) => (ws.seen[v] === run ? ws.dist[v] : Infinity);
  for (const [v, c] of sources) {
    if (c < cost(v)) {
      ws.seen[v] = run;
      ws.dist[v] = c;
      ws.parent[v] = -1;
      heap.push(c, v);
    }
  }
  const wanted = new Set(targets);
  let remaining = wanted.size;
  const reached = new Map<number, Reached>();
  const dead = DEAD_ZONE * s;
  const last = pc.x.length - 1;

  while (heap.size > 0 && remaining > 0) {
    const d = heap.peekKey();
    const v = heap.pop();
    if (ws.done[v] === run || d > cost(v)) continue;
    ws.done[v] = run;
    if (d > bound || --budget.left < 0) break;
    if (wanted.has(v)) {
      remaining--;
      reached.set(v, { cost: d, path: [] });
    }
    const vx = g.x[v];
    const vy = g.y[v];
    for (let e = g.first[v]; e < g.first[v + 1]; e++) {
      const w = g.to[e];
      if (ws.done[w] === run) continue;
      const wx = g.x[w];
      const wy = g.y[w];
      const off2 = nearestSq(pc, (vx + wx) / 2, (vy + wy) / 2);
      const i = nearestIndex;
      const j = i < last ? i + 1 : i;
      const pdx = pc.x[j] - pc.x[i];
      const pdy = pc.y[j] - pc.y[i];
      const ex = wx - vx;
      const ey = wy - vy;
      const norm = Math.hypot(pdx, pdy) * Math.hypot(ex, ey);
      const cos = norm > 0 ? (pdx * ex + pdy * ey) / norm : 1;
      const excess = Math.max(0, Math.sqrt(off2) - dead) / s;
      const c = d + g.len[e] * g.mult[e] * (1 + Math.min(OFFSET_CAP, excess * excess) + DIRECTION_WEIGHT * (1 - cos));
      if (c < cost(w)) {
        ws.seen[w] = run;
        ws.dist[w] = c;
        ws.parent[w] = v;
        heap.push(c, w);
      }
    }
  }

  for (const [t, r] of reached) {
    for (let v = t; v !== -1; v = ws.parent[v]) r.path.push(v);
    r.path.reverse();
  }
  return reached;
}

/**
 * Remove loops and out-and-back spurs that add nothing to the picture.
 * Whenever the route passes the same node twice, the stretch in between can be cut out.
 * It is cut only if it covers (almost) no part of the drawing that the rest of the route
 * does not already cover, so deliberate back-tracking (letters, stick figures) stays.
 */
export function pruneLoops(g: Graph, nodes: number[], shape: XY[], tol: number): number[] {
  const samples = resampleBySpacing(shape, Math.max(4, tol / 3));
  const tol2 = tol * tol;
  const near = (p: XY, path: number[]) => {
    for (let k = 0; k + 1 < path.length; k++) {
      const a = path[k];
      const b = path[k + 1];
      if (segDistSq(p[0], p[1], g.x[a], g.y[a], g.x[b], g.y[b]) <= tol2) return true;
    }
    return path.length === 1 && (g.x[path[0]] - p[0]) ** 2 + (g.y[path[0]] - p[1]) ** 2 <= tol2;
  };
  const allowed = Math.max(2, 0.01 * samples.length);
  let path = nodes.filter((v, i) => i === 0 || v !== nodes[i - 1]);
  const total = pathLength(g, path);
  const kept = new Set<string>();

  for (let guard = 0; guard < 500; guard++) {
    // Shortest loop not yet judged necessary.
    const last = new Map<number, number>();
    let best: [number, number] | null = null;
    for (let j = 0; j < path.length; j++) {
      const i = last.get(path[j]);
      if (i !== undefined && j - i >= 2 && !kept.has(`${path[i]}:${path[i + 1]}:${path[j - 1]}:${j - i}`)) {
        if (!best || j - i < best[1] - best[0]) best = [i, j];
      }
      last.set(path[j], j);
    }
    if (!best) break;
    const [i, j] = best;
    const loop = path.slice(i, j + 1);
    const rest = [...path.slice(0, i + 1), ...path.slice(j + 1)];
    let unique = 0;
    if (pathLength(g, loop) <= 0.25 * total) {
      for (const s of samples) if (near(s, loop) && !near(s, rest) && ++unique > allowed) break;
    } else {
      unique = Infinity; // big loops are part of the shape itself
    }
    if (unique <= allowed) path = rest;
    else kept.add(`${path[i]}:${path[i + 1]}:${path[j - 1]}:${j - i}`);
  }
  return path;
}

export function pathLength(g: Graph, nodes: number[]): number {
  let total = 0;
  for (let i = 1; i < nodes.length; i++) total += Math.hypot(g.x[nodes[i]] - g.x[nodes[i - 1]], g.y[nodes[i]] - g.y[nodes[i - 1]]);
  return total;
}

/**
 * `refDiag`: size (diagonal, metres) of the whole drawing when this shape is one stroke of
 * several, so a small stroke (an eye in a face) is traced with the same tolerance as the rest.
 */
export function traceShape(g: Graph, shape: XY[], closed: boolean, opts: { refDiag?: number; nodeBudget?: number } = {}): Trace | null {
  if (g.n === 0 || shape.length < 2) return null;
  const ws = workspaceFor(g);
  const nodeBudget = opts.nodeBudget ?? 800_000;
  const diag = opts.refDiag ?? boxDiag(bbox(shape));
  const s = Math.max(25, 0.02 * diag);
  const r = Math.max(3 * s, 60);
  const dense0 = resampleBySpacing(shape, 8);
  const cum = cumulative(dense0);
  const total = cum[dense0.length - 1];
  if (total < 1) return null;
  const spacing = Math.min(300, Math.max(60, total / 45));
  const m = Math.max(2, Math.round(total / spacing));
  const u = Array.from({ length: m + 1 }, (_, i) => (total * i) / m);
  const anchors = u.map((ui) => pointAt(dense0, cum, ui));
  const cands = anchors.map((p) => spreadOut(g, nearestNodes(g, p[0], p[1], r, 48), CANDIDATES, CANDIDATE_GAP_M));

  const emission = (v: number, p: XY) => (EMISSION_WEIGHT * ((g.x[v] - p[0]) ** 2 + (g.y[v] - p[1]) ** 2)) / s;
  const slice = (from: number, to: number): XY[] => {
    const out: XY[] = [];
    for (let i = 0; i < dense0.length; i++) if (cum[i] >= from && cum[i] <= to) out.push(dense0[i]);
    if (out.length < 2) out.push(pointAt(dense0, cum, from), pointAt(dense0, cum, to));
    return out;
  };

  let i0 = cands.findIndex((c) => c.length > 0);
  if (i0 < 0 || i0 > m / 3) return null;
  let V = new Map(cands[i0].map((v) => [v, emission(v, anchors[i0])] as [number, number]));
  const back: ({ prev: number; map: Map<number, { from: number; path: number[] }> } | undefined)[] = new Array(m + 1);
  const budget = { left: nodeBudget };
  let prev = i0;
  let misses = 0;

  for (let j = i0 + 1; j <= m; j++) {
    if (cands[j].length === 0) continue;
    const pieceLen = u[j] - u[prev];
    const pc = makePiece(slice(u[prev] - spacing / 2, u[j] + spacing / 2));
    let minV = Infinity;
    for (const c of V.values()) minV = Math.min(minV, c);
    let reached = step(g, ws, V, cands[j], pc, s, minV + 5 * pieceLen + 4 * r, budget);
    // Nothing reachable nearby (e.g. a one-way street against the drawing): allow a long detour.
    if (reached.size === 0 && budget.left > 0) reached = step(g, ws, V, cands[j], pc, s, minV + 20 * (pieceLen + 2 * r), budget);
    if (budget.left < 0) return null;
    if (reached.size === 0) {
      if (++misses > 4) return null;
      continue;
    }
    misses = 0;
    const next = new Map<number, number>();
    const map = new Map<number, { from: number; path: number[] }>();
    for (const [t, res] of reached) {
      next.set(t, res.cost + emission(t, anchors[j]));
      map.set(t, { from: res.path[0], path: res.path });
    }
    back[j] = { prev, map };
    V = next;
    prev = j;
  }
  if (prev === i0) return null;

  let end = -1;
  let endCost = Infinity;
  for (const [v, c] of V) {
    if (c < endCost) {
      endCost = c;
      end = v;
    }
  }
  const pieces: number[][] = [];
  for (let idx = prev, v = end; back[idx]; ) {
    const b = back[idx]!.map.get(v)!;
    pieces.push(b.path);
    v = b.from;
    idx = back[idx]!.prev;
  }
  pieces.reverse();
  let nodes = pieces[0].slice();
  for (const p of pieces.slice(1)) nodes.push(...p.slice(1));

  if (closed && nodes[nodes.length - 1] !== nodes[0]) {
    const pc = makePiece([...slice(total - spacing, total), ...slice(0, spacing).slice(1)]);
    // No distance limit: the graph is strongly connected, so a way back always exists
    // (it may go round a block or a wall), and the search stops once it reaches the start.
    const startNode = nodes[0];
    const res = step(g, ws, new Map([[end, 0]]), [startNode], pc, s, Infinity, { left: 300_000 }).get(startNode);
    if (res) nodes.push(...res.path.slice(1));
  }

  nodes = pruneLoops(g, nodes, shape, Math.max(8, 0.03 * diag)); // tight likeness tolerance
  return { nodes, length: pathLength(g, nodes) };
}
