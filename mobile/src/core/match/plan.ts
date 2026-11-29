import { cumulative, pointAt, polyLength, type LngLat, type XY } from '../geo';
import type { Graph } from './graph';
import { MinHeap } from './heap';

/**
 * Splitting a big shape into daily walks.
 *
 * Without a home: the route is cut into pieces of about the daily distance, in walking order.
 * Each day starts where the last one stopped (get there however you like).
 *
 * From home: every day is a loop home → part of the shape → home. The walk to and from the
 * shape counts towards the daily goal (it is all walking) but draws nothing (pen up). Each day
 * takes the longest part of the shape that still fits in the goal, starting or ending at an
 * end of what is left, so the rest stays in few pieces. Spare distance is used for more
 * pieces nearby. When everything left is too far, the day takes a short piece and runs over.
 */

/** One day of a goal: what to draw that day and the walking around it. */
export interface DayPlan {
  n: number; // 1-based
  art: LngLat[][]; // pen down: the part of the shape drawn this day
  lead: LngLat[][]; // pen up: to the start, between pieces, back home
  start: LngLat;
  artM: number;
  totalM: number; // art + lead
}

/** The same in local metres, before conversion to map coordinates. */
export interface DayXY {
  art: XY[][];
  lead: XY[][];
  start: XY;
  artM: number;
  totalM: number;
}

/** A stretch of a route in walking order: drawing (pen down) or a link between strokes (pen up). */
export interface Leg {
  pts: XY[];
  pen: boolean;
}

/** The piece of a polyline between arc lengths `from` and `to`. */
function slicePts(pts: XY[], cum: Float64Array, from: number, to: number): XY[] {
  const out: XY[] = [pointAt(pts, cum, from)];
  for (let i = 0; i < pts.length; i++) if (cum[i] > from && cum[i] < to) out.push(pts[i]);
  out.push(pointAt(pts, cum, to));
  return out;
}

/** Cut a route into days of about `dailyM`, in walking order. */
export function planInOrder(legs: Leg[], dailyM: number): DayXY[] {
  const use = legs.filter((l) => l.pts.length > 1);
  const cums = use.map((l) => cumulative(l.pts));
  const lens = cums.map((c) => c[c.length - 1]);
  const starts: number[] = [];
  let total = 0;
  for (const len of lens) {
    starts.push(total);
    total += len;
  }
  if (total <= 0) return [];

  // [where a day ends, where the next one starts]: different when a pen-up link is skipped.
  const cuts: [number, number][] = [];
  let from = 0;
  while (total - from > 1.35 * dailyM && cuts.length < 200) {
    const target = from + dailyM;
    let cut: [number, number] = [target, target];
    const inLink = use.findIndex((l, i) => !l.pen && starts[i] < target && target < starts[i] + lens[i]);
    if (inLink >= 0) {
      // Stop at the end of the stroke; tomorrow starts at the next one.
      cut = [starts[inLink], starts[inLink] + lens[inLink]];
    } else {
      // Prefer stopping where a stroke ends, if that is close to a full day.
      let bestGap = 0.2 * dailyM;
      use.forEach((l, i) => {
        const end = starts[i] + lens[i];
        if (!l.pen || end <= from + 0.5 * dailyM || end >= total) return;
        const gap = Math.abs(end - target);
        if (gap <= bestGap) {
          bestGap = gap;
          const next = use[i + 1];
          cut = next && !next.pen ? [end, end + lens[i + 1]] : [end, end];
        }
      });
    }
    if (cut[1] <= from) cut = [target, target];
    cuts.push(cut);
    from = cut[1];
  }

  const bounds: [number, number][] = [];
  let a = 0;
  for (const [end, next] of cuts) {
    bounds.push([a, end]);
    a = next;
  }
  bounds.push([a, total]);

  return bounds.map(([s, e]) => {
    const day: DayXY = { art: [], lead: [], start: [0, 0], artM: 0, totalM: 0 };
    let first = true;
    use.forEach((l, i) => {
      const lo = Math.max(s, starts[i]) - starts[i];
      const hi = Math.min(e, starts[i] + lens[i]) - starts[i];
      if (hi - lo < 0.5) return;
      const piece = slicePts(l.pts, cums[i], lo, hi);
      if (first) {
        day.start = piece[0];
        first = false;
      }
      (l.pen ? day.art : day.lead).push(piece);
      if (l.pen) day.artM += hi - lo;
      day.totalM += hi - lo;
    });
    return day;
  });
}

interface Adj {
  first: Int32Array;
  to: Int32Array;
  len: Float32Array;
  mult: Float32Array;
}

/** The graph with every arc turned round, for "how far from here back home" searches. */
function reverseAdj(g: Graph): Adj {
  const n = g.n;
  const m = g.to.length;
  const first = new Int32Array(n + 1);
  for (let v = 0; v < n; v++) for (let e = g.first[v]; e < g.first[v + 1]; e++) first[g.to[e] + 1]++;
  for (let v = 0; v < n; v++) first[v + 1] += first[v];
  const pos = first.slice(0, n);
  const to = new Int32Array(m);
  const len = new Float32Array(m);
  const mult = new Float32Array(m);
  for (let v = 0; v < n; v++) {
    for (let e = g.first[v]; e < g.first[v + 1]; e++) {
      const p = pos[g.to[e]]++;
      to[p] = v;
      len[p] = g.len[e];
      mult[p] = g.mult[e];
    }
  }
  return { first, to, len, mult };
}

/** Reusable Dijkstra: picks paths by length × road preference, reports real metres. */
class Search {
  private cost: Float64Array;
  private dist: Float64Array;
  private parent: Int32Array;
  private stamp: Int32Array;
  private done: Int32Array;
  private runId = 0;
  private src = -1;
  private heap = new MinHeap(1024);

  constructor(n: number) {
    this.cost = new Float64Array(n);
    this.dist = new Float64Array(n);
    this.parent = new Int32Array(n);
    this.stamp = new Int32Array(n);
    this.done = new Int32Array(n);
  }

  /** Search from `src`, not going further than `limit` metres. */
  run(adj: Adj, src: number, limit = Infinity): this {
    const run = ++this.runId;
    this.src = src;
    const heap = this.heap;
    heap.clear();
    this.stamp[src] = run;
    this.cost[src] = 0;
    this.dist[src] = 0;
    this.parent[src] = -1;
    heap.push(0, src);
    while (heap.size > 0) {
      const c = heap.peekKey();
      const v = heap.pop();
      if (this.done[v] === run || c > this.cost[v]) continue;
      this.done[v] = run;
      if (this.dist[v] > limit) continue;
      for (let e = adj.first[v]; e < adj.first[v + 1]; e++) {
        const w = adj.to[e];
        const nc = c + adj.len[e] * adj.mult[e];
        if (this.stamp[w] !== run || nc < this.cost[w]) {
          this.stamp[w] = run;
          this.cost[w] = nc;
          this.dist[w] = this.dist[v] + adj.len[e];
          this.parent[w] = v;
          heap.push(nc, w);
        }
      }
    }
    return this;
  }

  /** Metres from the source to v (Infinity if not reached). */
  d(v: number): number {
    return this.stamp[v] === this.runId && this.done[v] === this.runId ? this.dist[v] : Infinity;
  }

  /** v, its parent, … the source. */
  chainFrom(v: number): number[] {
    const out: number[] = [];
    for (let u = v; u !== -1; u = this.parent[u]) {
      out.push(u);
      if (u === this.src) break;
    }
    return out;
  }

  /** The source … v. */
  pathTo(v: number): number[] {
    return this.chainFrom(v).reverse();
  }
}

/** One day's drawing: a stretch of the shape walked in one go. */
interface Stretch {
  nodes: number[];
  artM: number;
}

/**
 * Plan daily loops from `home` (a graph node) over the drawing `art` (node paths, pen down).
 * `symmetric`: every street can be walked both ways (walking), so one search serves there and
 * back, and a stretch may be drawn in either direction.
 *
 * Each stroke is cut into stretches in walking order: a day draws as far as the goal allows
 * (counting the walk there and back), the next day carries on from there. A loop can be cut
 * starting anywhere, so many starting points are tried and the plan with the fewest days (then
 * the least walking) wins. Days with distance to spare then take another short stretch nearby.
 */
export function planFromHome(g: Graph, art: number[][], home: number, dailyM: number, symmetric: boolean): DayXY[] {
  const fromHomeTree = new Search(g.n).run(g, home);
  const toHomeTree = symmetric ? fromHomeTree : new Search(g.n).run(reverseAdj(g), home);
  const out = (v: number) => fromHomeTree.d(v);
  const back = (v: number) => toHomeTree.d(v);
  const xy = (nodes: number[]): XY[] => nodes.map((v) => [g.x[v], g.y[v]] as XY);
  const gap = (a: number, b: number) => Math.hypot(g.x[b] - g.x[a], g.y[b] - g.y[a]);
  const cumOf = (nodes: number[]) => {
    const c = new Float64Array(nodes.length);
    for (let i = 1; i < nodes.length; i++) c[i] = c[i - 1] + gap(nodes[i - 1], nodes[i]);
    return c;
  };
  const D = dailyM;
  const MIN_PIECE = 20;

  /** Days along one path, in order. */
  const greedy = (U: number[]): Stretch[] => {
    const cu = cumOf(U);
    const L = cu[U.length - 1];
    const last = U.length - 1;
    const days: Stretch[] = [];
    let s = 0;
    while (L - cu[s] > MIN_PIECE && days.length < 200) {
      const o = out(U[s]);
      let e = -1;
      for (let k = s + 1; k <= last && o + cu[k] - cu[s] <= D; k++) if (o + cu[k] - cu[s] + back(U[k]) <= D) e = k;
      const minArt = Math.min(0.3 * D, L - cu[s]);
      if (e < 0 || cu[e] - cu[s] < minArt) {
        // Too far from home to fit: draw a fair bit anyway, this day runs over the goal.
        e = s + 1;
        while (e < last && cu[e] - cu[s] < minArt) e++;
      }
      // Do not leave a sliver for another day when finishing now stays close to the goal.
      if (e < last && L - cu[e] < 0.25 * D && o + L - cu[s] + back(U[last]) <= 1.25 * D) e = last;
      days.push({ nodes: U.slice(s, e + 1), artM: cu[e] - cu[s] });
      s = e;
    }
    return days;
  };
  const walking = (days: Stretch[]) => days.reduce((sum, d) => sum + out(d.nodes[0]) + d.artM + back(d.nodes[d.nodes.length - 1]), 0);
  const better = (a: Stretch[], b: Stretch[] | null) => !b || a.length < b.length || (a.length === b.length && walking(a) < walking(b));

  const stretches: Stretch[] = [];
  for (const nodes of art) {
    if (nodes.length < 2 || cumOf(nodes)[nodes.length - 1] < MIN_PIECE) continue;
    let best: Stretch[] | null = null;
    const attempt = (U: number[]) => {
      const days = greedy(U);
      if (better(days, best)) best = days;
    };
    const closed = nodes[0] === nodes[nodes.length - 1] || gap(nodes[0], nodes[nodes.length - 1]) < 30;
    if (closed) {
      const ring = nodes[0] === nodes[nodes.length - 1] ? nodes.slice(0, -1) : nodes;
      const step = Math.max(1, Math.floor(ring.length / 48));
      for (let s = 0; s < ring.length; s += step) {
        const U = [...ring.slice(s), ...ring.slice(0, s), ring[s]];
        attempt(U);
        if (symmetric) attempt(U.slice().reverse());
      }
    } else {
      attempt(nodes);
      if (symmetric) attempt(nodes.slice().reverse());
    }
    stretches.push(...(best ?? []));
  }

  // Days with room to spare take another stretch nearby (an eye next to the outline of a face).
  const chain = new Search(g.n);
  const left = stretches.slice();
  const days: DayXY[] = [];
  while (left.length > 0) {
    const first = left.shift()!;
    const parts = [first.nodes];
    const links: number[][] = [];
    let used = out(first.nodes[0]) + first.artM;
    let artM = first.artM;
    let end = first.nodes[first.nodes.length - 1];
    for (let k = 0; k < 3 && left.length > 0; k++) {
      const room = D - used;
      if (room < 80) break;
      chain.run(g, end, room);
      let pick: { i: number; nodes: number[]; link: number; art: number } | null = null;
      left.forEach((q, i) => {
        const ways = symmetric ? [q.nodes, q.nodes.slice().reverse()] : [q.nodes];
        for (const w of ways) {
          const link = chain.d(w[0]);
          if (link + q.artM + back(w[w.length - 1]) <= room && (!pick || q.artM > pick.art)) pick = { i, nodes: w, link, art: q.artM };
        }
      });
      const chosen = pick as { i: number; nodes: number[]; link: number; art: number } | null;
      if (!chosen) break;
      left.splice(chosen.i, 1);
      links.push(chain.pathTo(chosen.nodes[0]));
      parts.push(chosen.nodes);
      used += chosen.link + chosen.art;
      artM += chosen.art;
      end = chosen.nodes[chosen.nodes.length - 1];
    }
    const lead = [fromHomeTree.pathTo(parts[0][0]), ...links, symmetric ? fromHomeTree.chainFrom(end) : toHomeTree.chainFrom(end)];
    days.push({
      art: parts.map(xy),
      lead: lead.map(xy).filter((l) => l.length > 1 && polyLength(l) > 1),
      start: [g.x[home], g.y[home]],
      artM,
      totalM: used + back(end),
    });
  }
  return days;
}
