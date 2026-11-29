import { polyLength, resample, transform, type XY } from '../geo';
import { headingBin, NBINS, type CostGrid } from './raster';

/** Where and how a shape is laid on the map: centre (metres), rotation, metres per drawing unit. */
export interface Pose {
  x: number;
  y: number;
  rot: number;
  scale: number;
  cost: number; // 0 = every sample on a road going the same way, 1 = nowhere near one
}

interface Samples {
  pts: XY[];
  ang: number[];
}

/**
 * Evenly spaced samples of a centred shape with the direction of travel at each one.
 * A shape with several lines gets samples on each, in proportion to its length; the jumps
 * between lines (pen up) get none.
 */
export function sampleShape(lines: XY[][], n: number): Samples {
  const use = lines.filter((l) => l.length > 1);
  const total = use.reduce((s, l) => s + polyLength(l), 0) || 1;
  const pts: XY[] = [];
  const ang: number[] = [];
  for (const line of use) {
    const k = use.length === 1 ? n : Math.max(2, Math.round((n * polyLength(line)) / total));
    const p = resample(line, k);
    p.forEach((_, j) => {
      const a = p[Math.max(0, j - 1)];
      const b = p[Math.min(k - 1, j + 1)];
      ang.push(Math.atan2(b[1] - a[1], b[0] - a[0]));
    });
    pts.push(...p);
  }
  return { pts, ang };
}

/** Cell offsets and direction bins of the samples for one rotation and scale. */
function layout(grid: CostGrid, s: Samples, rot: number, scale: number) {
  const moved = transform(s.pts, rot, scale);
  const rad = (rot * Math.PI) / 180;
  const dx = new Int32Array(moved.length);
  const dy = new Int32Array(moved.length);
  const bin = new Uint8Array(moved.length);
  for (let k = 0; k < moved.length; k++) {
    dx[k] = Math.round(moved[k][0] / grid.cell);
    dy[k] = Math.round(moved[k][1] / grid.cell);
    bin[k] = headingBin(s.ang[k] + rad);
  }
  return { dx, dy, bin };
}

/** Mean cost (0–1) of a pose at its exact position. Infinity if the shape leaves the grid. */
export function poseCost(grid: CostGrid, s: Samples, pose: Omit<Pose, 'cost'>): number {
  const { dx, dy, bin } = layout(grid, s, pose.rot, pose.scale);
  const gx = Math.round((pose.x - grid.ox) / grid.cell - 0.5);
  const gy = Math.round((pose.y - grid.oy) / grid.cell - 0.5);
  let sum = 0;
  for (let k = 0; k < dx.length; k++) {
    const cx = gx + dx[k];
    const cy = gy + dy[k];
    if (cx < 0 || cy < 0 || cx >= grid.w || cy >= grid.h) return Infinity;
    sum += grid.bins[bin[k]][cy * grid.w + cx];
  }
  return sum / (dx.length * 255);
}

/** Fixed-size max-heap that keeps the `cap` cheapest poses. */
class Best {
  cost: Float64Array;
  data: Float64Array[];
  size = 0;
  constructor(private cap: number) {
    this.cost = new Float64Array(cap);
    this.data = [];
  }
  worst(): number {
    return this.size < this.cap ? Infinity : this.cost[0];
  }
  offer(cost: number, rec: Float64Array): void {
    if (this.size < this.cap) {
      let i = this.size++;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (this.cost[p] >= cost) break;
        this.cost[i] = this.cost[p];
        this.data[i] = this.data[p];
        i = p;
      }
      this.cost[i] = cost;
      this.data[i] = rec;
      return;
    }
    if (cost >= this.cost[0]) return;
    let i = 0;
    const n = this.size;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= n) break;
      if (c + 1 < n && this.cost[c + 1] > this.cost[c]) c++;
      if (this.cost[c] <= cost) break;
      this.cost[i] = this.cost[c];
      this.data[i] = this.data[c];
      i = c;
    }
    this.cost[i] = cost;
    this.data[i] = rec;
  }
}

export interface SearchOptions {
  cx: number; // search centre, metres
  cy: number;
  range: number; // how far the shape centre may move from the search centre, metres
  rots: number[]; // degrees
  scales: number[]; // metres per drawing unit
  stride: number; // cells between tried positions
  keep: number;
  samples: number;
}

/**
 * Try every position on a coarse grid, every rotation and scale, and keep the cheapest.
 * Samples are summed in a scrambled order so most bad positions are rejected after a few.
 */
export function searchPoses(grid: CostGrid, shape: XY[][], o: SearchOptions): Pose[] {
  const s = sampleShape(shape, o.samples);
  const n = s.pts.length;
  const order = Array.from({ length: n }, (_, k) => (k * 37) % n);
  const best = new Best(o.keep);
  const gcx = Math.round((o.cx - grid.ox) / grid.cell - 0.5);
  const gcy = Math.round((o.cy - grid.oy) / grid.cell - 0.5);
  const reach = Math.ceil(o.range / grid.cell);
  const off = new Int32Array(n);
  const bins = new Array<Uint8Array>(n);

  o.scales.forEach((scale, si) => {
    o.rots.forEach((rot, ri) => {
      const { dx, dy, bin } = layout(grid, s, rot, scale);
      let minDx = Infinity;
      let maxDx = -Infinity;
      let minDy = Infinity;
      let maxDy = -Infinity;
      for (let j = 0; j < n; j++) {
        const k = order[j];
        off[j] = dy[k] * grid.w + dx[k];
        bins[j] = grid.bins[bin[k] % NBINS];
        minDx = Math.min(minDx, dx[k]);
        maxDx = Math.max(maxDx, dx[k]);
        minDy = Math.min(minDy, dy[k]);
        maxDy = Math.max(maxDy, dy[k]);
      }
      const x0 = Math.max(-minDx, gcx - reach);
      const x1 = Math.min(grid.w - 1 - maxDx, gcx + reach);
      const y0 = Math.max(-minDy, gcy - reach);
      const y1 = Math.min(grid.h - 1 - maxDy, gcy + reach);
      for (let gy = y0; gy <= y1; gy += o.stride) {
        for (let gx = x0; gx <= x1; gx += o.stride) {
          const base = gy * grid.w + gx;
          const limit = best.worst();
          let sum = 0;
          let j = 0;
          for (; j < n; j++) {
            sum += bins[j][base + off[j]];
            if (sum >= limit) break;
          }
          if (j === n) best.offer(sum, Float64Array.of(si, ri, gx, gy));
        }
      }
    });
  });

  const poses: Pose[] = [];
  for (let i = 0; i < best.size; i++) {
    const [si, ri, gx, gy] = best.data[i];
    poses.push({
      x: grid.ox + (gx + 0.5) * grid.cell,
      y: grid.oy + (gy + 0.5) * grid.cell,
      rot: o.rots[ri],
      scale: o.scales[si],
      cost: best.cost[i] / (n * 255),
    });
  }
  return poses.sort((a, b) => a.cost - b.cost);
}

/** Nudge a pose (position, rotation, scale) while it keeps getting cheaper. */
export function polishPose(grid: CostGrid, shape: XY[][], pose: Pose, samples = 128): Pose {
  const s = sampleShape(shape, samples);
  let cur = { ...pose, cost: poseCost(grid, s, pose) };
  for (let iter = 0; iter < 25; iter++) {
    let improved = false;
    for (const [dx, dy, dr, ds] of [
      [1, 0, 0, 1], [-1, 0, 0, 1], [0, 1, 0, 1], [0, -1, 0, 1],
      [0, 0, 2.5, 1], [0, 0, -2.5, 1], [0, 0, 0, 1.04], [0, 0, 0, 1 / 1.04],
    ]) {
      const cand = { x: cur.x + dx * grid.cell, y: cur.y + dy * grid.cell, rot: cur.rot + dr, scale: cur.scale * ds };
      const c = poseCost(grid, s, cand);
      if (c < cur.cost - 1e-9) {
        cur = { ...cand, cost: c };
        improved = true;
      }
    }
    if (!improved) break;
  }
  return cur;
}
