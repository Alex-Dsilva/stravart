import { makeFrame, toXY, type Frame, type LngLat } from '../geo';
import { wayAccess, type Mode, type Way } from './osm';

/**
 * Directed road graph in local metres, stored as compressed adjacency lists.
 * Long segments are split so every road has a node at least every `maxSeg` metres.
 * Only the largest strongly connected part is kept, so every node can reach every other.
 */
export interface Graph {
  frame: Frame;
  n: number;
  x: Float64Array;
  y: Float64Array;
  first: Int32Array; // arcs of node v are first[v] .. first[v + 1] - 1
  to: Int32Array;
  len: Float32Array; // metres
  mult: Float32Array; // road-class cost multiplier
  segs: Float64Array; // each road piece once: x1, y1, x2, y2
  box: { minX: number; minY: number; maxX: number; maxY: number };
  grid: NodeGrid;
}

interface NodeGrid {
  cell: number;
  gw: number;
  gh: number;
  start: Int32Array;
  items: Int32Array;
}

export function buildGraph(ways: Way[], mode: Mode, center: LngLat, maxSeg = 40): Graph {
  const frame = makeFrame(center);
  const ids = new Map<number, number>();
  const xs: number[] = [];
  const ys: number[] = [];
  const from: number[] = [];
  const to: number[] = [];
  const len: number[] = [];
  const mult: number[] = [];
  const pieces: number[] = []; // pairs of node indices, undirected

  const osmNode = (id: number, p: LngLat): number => {
    let i = ids.get(id);
    if (i === undefined) {
      i = xs.length;
      ids.set(id, i);
      const [x, y] = toXY(frame, p);
      xs.push(x);
      ys.push(y);
    }
    return i;
  };

  for (const w of ways) {
    const acc = wayAccess(w.tags, mode);
    if (!acc || (!acc.fwd && !acc.back)) continue;
    for (let k = 0; k + 1 < w.nodes.length; k++) {
      const pa = w.coords[k];
      const pb = w.coords[k + 1];
      if (!pa || !pb) continue;
      const a = osmNode(w.nodes[k], pa);
      const b = osmNode(w.nodes[k + 1], pb);
      if (a === b) continue;
      const dx = xs[b] - xs[a];
      const dy = ys[b] - ys[a];
      const total = Math.hypot(dx, dy);
      const parts = Math.max(1, Math.ceil(total / maxSeg));
      let prev = a;
      for (let p = 1; p <= parts; p++) {
        let cur = b;
        if (p < parts) {
          cur = xs.length;
          xs.push(xs[a] + (dx * p) / parts);
          ys.push(ys[a] + (dy * p) / parts);
        }
        const l = total / parts;
        if (acc.fwd) {
          from.push(prev);
          to.push(cur);
          len.push(l);
          mult.push(acc.mult);
        }
        if (acc.back) {
          from.push(cur);
          to.push(prev);
          len.push(l);
          mult.push(acc.mult);
        }
        pieces.push(prev, cur);
        prev = cur;
      }
    }
  }

  const n0 = xs.length;
  const csr0 = toCsr(n0, from, to);
  const keep = largestScc(n0, csr0.first, csr0.to);

  const remap = new Int32Array(n0).fill(-1);
  let n = 0;
  for (let v = 0; v < n0; v++) if (keep[v]) remap[v] = n++;
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  for (let v = 0; v < n0; v++) {
    if (remap[v] >= 0) {
      x[remap[v]] = xs[v];
      y[remap[v]] = ys[v];
    }
  }
  const kf: number[] = [];
  const kt: number[] = [];
  const kl: number[] = [];
  const km: number[] = [];
  for (let e = 0; e < from.length; e++) {
    const a = remap[from[e]];
    const b = remap[to[e]];
    if (a < 0 || b < 0) continue;
    kf.push(a);
    kt.push(b);
    kl.push(len[e]);
    km.push(mult[e]);
  }
  const csr = toCsr(n, kf, kt, kl, km);
  const segList: number[] = [];
  for (let i = 0; i < pieces.length; i += 2) {
    const a = remap[pieces[i]];
    const b = remap[pieces[i + 1]];
    if (a >= 0 && b >= 0) segList.push(x[a], y[a], x[b], y[b]);
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    if (x[i] < minX) minX = x[i];
    if (y[i] < minY) minY = y[i];
    if (x[i] > maxX) maxX = x[i];
    if (y[i] > maxY) maxY = y[i];
  }
  const box = { minX, minY, maxX, maxY };
  return {
    frame,
    n,
    x,
    y,
    first: csr.first,
    to: csr.to,
    len: csr.len!,
    mult: csr.mult!,
    segs: Float64Array.from(segList),
    box,
    grid: buildNodeGrid(x, y, n, box, 50),
  };
}

function toCsr(n: number, from: number[], to: number[], len?: number[], mult?: number[]) {
  const first = new Int32Array(n + 1);
  for (const a of from) first[a + 1]++;
  for (let v = 0; v < n; v++) first[v + 1] += first[v];
  const pos = first.slice(0, n);
  const t = new Int32Array(from.length);
  const l = len ? new Float32Array(from.length) : undefined;
  const m = mult ? new Float32Array(from.length) : undefined;
  for (let e = 0; e < from.length; e++) {
    const p = pos[from[e]]++;
    t[p] = to[e];
    if (l) l[p] = len![e];
    if (m) m[p] = mult![e];
  }
  return { first, to: t, len: l, mult: m };
}

/** Iterative Tarjan: mask of the nodes in the largest strongly connected component. */
function largestScc(n: number, first: Int32Array, to: Int32Array): Uint8Array {
  const index = new Int32Array(n).fill(-1);
  const low = new Int32Array(n);
  const onStack = new Uint8Array(n);
  const comp = new Int32Array(n).fill(-1);
  const stack = new Int32Array(n);
  const call = new Int32Array(n);
  const edge = new Int32Array(n);
  let sp = 0;
  let counter = 0;
  let comps = 0;
  let best = -1;
  let bestSize = 0;
  for (let s = 0; s < n; s++) {
    if (index[s] !== -1) continue;
    let cp = 0;
    call[cp] = s;
    edge[cp++] = first[s];
    index[s] = low[s] = counter++;
    stack[sp++] = s;
    onStack[s] = 1;
    while (cp > 0) {
      const v = call[cp - 1];
      const e = edge[cp - 1];
      if (e < first[v + 1]) {
        edge[cp - 1]++;
        const w = to[e];
        if (index[w] === -1) {
          index[w] = low[w] = counter++;
          stack[sp++] = w;
          onStack[w] = 1;
          call[cp] = w;
          edge[cp++] = first[w];
        } else if (onStack[w] && index[w] < low[v]) {
          low[v] = index[w];
        }
      } else {
        cp--;
        if (cp > 0) {
          const u = call[cp - 1];
          if (low[v] < low[u]) low[u] = low[v];
        }
        if (low[v] === index[v]) {
          let size = 0;
          let w: number;
          do {
            w = stack[--sp];
            onStack[w] = 0;
            comp[w] = comps;
            size++;
          } while (w !== v);
          if (size > bestSize) {
            bestSize = size;
            best = comps;
          }
          comps++;
        }
      }
    }
  }
  const keep = new Uint8Array(n);
  for (let v = 0; v < n; v++) keep[v] = comp[v] === best && bestSize > 1 ? 1 : 0;
  return keep;
}

function buildNodeGrid(x: Float64Array, y: Float64Array, n: number, box: Graph['box'], cell: number): NodeGrid {
  if (n === 0) return { cell, gw: 1, gh: 1, start: new Int32Array(2), items: new Int32Array(0) };
  const gw = Math.max(1, Math.ceil((box.maxX - box.minX) / cell) + 1);
  const gh = Math.max(1, Math.ceil((box.maxY - box.minY) / cell) + 1);
  const cellOf = (i: number) => Math.floor((y[i] - box.minY) / cell) * gw + Math.floor((x[i] - box.minX) / cell);
  const start = new Int32Array(gw * gh + 1);
  for (let i = 0; i < n; i++) start[cellOf(i) + 1]++;
  for (let c = 0; c < gw * gh; c++) start[c + 1] += start[c];
  const pos = start.slice(0, gw * gh);
  const items = new Int32Array(n);
  for (let i = 0; i < n; i++) items[pos[cellOf(i)]++] = i;
  return { cell, gw, gh, start, items };
}

/** Up to `k` nodes within `r` metres of (px, py), nearest first. */
export function nearestNodes(g: Graph, px: number, py: number, r: number, k: number): number[] {
  const { cell, gw, gh, start, items } = g.grid;
  const c0 = Math.max(0, Math.floor((px - r - g.box.minX) / cell));
  const c1 = Math.min(gw - 1, Math.floor((px + r - g.box.minX) / cell));
  const r0 = Math.max(0, Math.floor((py - r - g.box.minY) / cell));
  const r1 = Math.min(gh - 1, Math.floor((py + r - g.box.minY) / cell));
  const found: [number, number][] = [];
  const r2 = r * r;
  for (let row = r0; row <= r1; row++) {
    for (let col = c0; col <= c1; col++) {
      const c = row * gw + col;
      for (let j = start[c]; j < start[c + 1]; j++) {
        const v = items[j];
        const d2 = (g.x[v] - px) ** 2 + (g.y[v] - py) ** 2;
        if (d2 <= r2) found.push([d2, v]);
      }
    }
  }
  found.sort((a, b) => a[0] - b[0]);
  return found.slice(0, k).map((f) => f[1]);
}
