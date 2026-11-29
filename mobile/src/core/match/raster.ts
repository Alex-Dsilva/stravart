import type { Graph } from './graph';

/** Number of road-direction bins (undirected, 22.5° each). */
export const NBINS = 8;
const BIN = Math.PI / NBINS;

/**
 * For each direction bin, a grid of "how far is a road going roughly this way", in
 * metres scaled so 255 = `trunc` (anything further counts the same).
 * Row 0 is the southern edge (y grows north like the metre frame).
 */
export interface CostGrid {
  w: number;
  h: number;
  cell: number;
  ox: number; // metre x of the grid's west edge
  oy: number; // metre y of the grid's south edge
  trunc: number;
  bins: Uint8Array[];
}

/** Nearest direction bin for a heading in radians (direction-free: x and x+180° are the same). */
export function headingBin(angle: number): number {
  let a = angle % Math.PI;
  if (a < 0) a += Math.PI;
  return Math.round(a / BIN) % NBINS;
}

/** 1-D squared distance transform (Felzenszwalb & Huttenlocher). */
function dt1d(f: Float64Array, n: number, out: Float64Array, v: Int32Array, z: Float64Array): void {
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    out[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
  }
}

const FAR = 1e12;

/** Exact Euclidean distance (in cells) from every cell to the nearest set cell. */
export function distanceTransform(mask: Uint8Array, w: number, h: number): Float32Array {
  const m = Math.max(w, h);
  const f = new Float64Array(m);
  const out = new Float64Array(m);
  const v = new Int32Array(m);
  const z = new Float64Array(m + 1);
  const tmp = new Float64Array(w * h);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = mask[y * w + x] ? 0 : FAR;
    dt1d(f, h, out, v, z);
    for (let y = 0; y < h; y++) tmp[y * w + x] = out[y];
  }
  const res = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = tmp[y * w + x];
    dt1d(f, w, out, v, z);
    for (let x = 0; x < w; x++) res[y * w + x] = Math.sqrt(out[x]);
  }
  return res;
}

/**
 * Rasterise the graph's roads into direction bins, then build the cost grids.
 * A road counts for its two nearest bins, so small angle differences are free;
 * each further bin away costs `trunc / 4`.
 */
export function buildCostGrid(
  g: Graph,
  area: { minX: number; minY: number; maxX: number; maxY: number },
  cell: number,
  trunc: number,
): CostGrid {
  const w = Math.max(2, Math.ceil((area.maxX - area.minX) / cell));
  const h = Math.max(2, Math.ceil((area.maxY - area.minY) / cell));
  const masks = Array.from({ length: NBINS }, () => new Uint8Array(w * h));
  const segs = g.segs;
  for (let i = 0; i < segs.length; i += 4) {
    const x1 = segs[i];
    const y1 = segs[i + 1];
    const x2 = segs[i + 2];
    const y2 = segs[i + 3];
    let a = Math.atan2(y2 - y1, x2 - x1) % Math.PI;
    if (a < 0) a += Math.PI;
    const lo = Math.floor(a / BIN) % NBINS;
    const hi = (lo + 1) % NBINS;
    const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / (cell / 2)));
    for (let s = 0; s <= steps; s++) {
      const cx = Math.floor((x1 + ((x2 - x1) * s) / steps - area.minX) / cell);
      const cy = Math.floor((y1 + ((y2 - y1) * s) / steps - area.minY) / cell);
      if (cx < 0 || cy < 0 || cx >= w || cy >= h) continue;
      masks[lo][cy * w + cx] = 1;
      masks[hi][cy * w + cx] = 1;
    }
  }
  const dist = masks.map((mask) => distanceTransform(mask, w, h));
  const step = trunc / 4;
  const bins = Array.from({ length: NBINS }, (_, hb) => {
    const out = new Uint8Array(w * h);
    for (let p = 0; p < w * h; p++) {
      let best = Infinity;
      for (let b = 0; b < NBINS; b++) {
        const d0 = Math.abs(hb - b);
        const sep = Math.min(d0, NBINS - d0);
        const c = dist[b][p] * cell + sep * step;
        if (c < best) best = c;
      }
      out[p] = best >= trunc ? 255 : Math.round((best / trunc) * 255);
    }
    return out;
  });
  return { w, h, cell, ox: area.minX, oy: area.minY, trunc, bins };
}
