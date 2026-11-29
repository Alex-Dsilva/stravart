import { bbox, boxDiag, centroid, nearestOnPolyline, polyLength, resample, sampleLines, segDistSq, transform, type XY } from './geo';

/**
 * How much a path looks like a shape. Both are in the same planar units (metres).
 * A shape or path may have several separate lines (strokes, pen-down stretches).
 * Shared by the app (route results, walk scores) and, later, the server.
 */

/** Fraction of `points` lying within `tol` of any of `lines`. */
function fractionWithin(points: XY[], lines: XY[][], tol: number): number {
  const tol2 = tol * tol;
  let hits = 0;
  for (const [px, py] of points) {
    hit: for (const line of lines) {
      for (let i = 0; i + 1 < line.length; i++) {
        if (segDistSq(px, py, line[i][0], line[i][1], line[i + 1][0], line[i + 1][1]) <= tol2) {
          hits++;
          break hit;
        }
      }
    }
  }
  return points.length ? hits / points.length : 0;
}

/** F-score of coverage (shape near path) and precision (path near shape) at one tolerance. */
export function fScoreLines(shape: XY[][], path: XY[][], tol: number, n = 128): number {
  const s = shape.filter((l) => l.length > 1);
  const p = path.filter((l) => l.length > 1);
  if (s.length === 0 || p.length === 0) return 0;
  const coverage = fractionWithin(sampleLines(s, n), p, tol);
  const precision = fractionWithin(sampleLines(p, n), s, tol);
  return coverage + precision > 0 ? (2 * coverage * precision) / (coverage + precision) : 0;
}

export const fScore = (shape: XY[], path: XY[], tol: number, n = 128): number => fScoreLines([shape], [path], tol, n);

/** Tolerances grow with the shape: 3% and 6% of its diagonal, at least 8 m and 16 m. */
export function tolerances(shape: XY[]): [number, number] {
  const d = boxDiag(bbox(shape));
  return [Math.max(8, 0.03 * d), Math.max(16, 0.06 * d)];
}

/** Likeness in [0, 1]: mean F-score at a tight and a loose tolerance. */
export function likenessLines(shape: XY[][], path: XY[][], n = 128): number {
  const [t1, t2] = tolerances(shape.flat());
  return (fScoreLines(shape, path, t1, n) + fScoreLines(shape, path, t2, n)) / 2;
}

export const likeness = (shape: XY[], path: XY[], n = 128): number => likenessLines([shape], [path], n);

/** 1 when the path is 0.85–1.3× the shape length, falling to 0 at 0.5× and 2×. */
export function lengthFactor(ratio: number): number {
  if (ratio <= 0.5 || ratio >= 2) return 0;
  if (ratio < 0.85) return (ratio - 0.5) / 0.35;
  if (ratio > 1.3) return (2 - ratio) / 0.7;
  return 1;
}

/**
 * Does the path move along the shape in one direction (either way round)?
 * 1 = steady progress, about 0.5 = scribbling back and forth.
 */
export function progressOrder(shape: XY[], path: XY[], closed: boolean, n = 96): number {
  const pts = resample(path, n);
  const cum: number[] = [0];
  for (let i = 1; i < shape.length; i++) cum.push(cum[i - 1] + Math.hypot(shape[i][0] - shape[i - 1][0], shape[i][1] - shape[i - 1][1]));
  const total = cum[cum.length - 1] || 1;
  const pos = pts.map((p) => {
    const { i, t } = nearestOnPolyline(p, shape);
    return cum[i] + t * (cum[Math.min(i + 1, cum.length - 1)] - cum[i]);
  });
  let forward = 0;
  let backward = 0;
  for (let k = 1; k < pos.length; k++) {
    let d = pos[k] - pos[k - 1];
    if (closed) {
      if (d > total / 2) d -= total;
      if (d < -total / 2) d += total;
    }
    if (d > 0) forward += d;
    else backward -= d;
  }
  const moved = forward + backward;
  return moved > 0 ? Math.max(forward, backward) / moved : 0;
}

/** Mean distance between two polylines in both directions, each point capped at `cap`. */
function chamfer(a: XY[], b: XY[], cap: number): number {
  const cap2 = cap * cap;
  const oneWay = (pts: XY[], line: XY[]) => {
    let sum = 0;
    for (const [px, py] of pts) {
      let best = cap2;
      for (let i = 0; i + 1 < line.length; i++) {
        const d2 = segDistSq(px, py, line[i][0], line[i][1], line[i + 1][0], line[i + 1][1]);
        if (d2 < best) best = d2;
      }
      sum += Math.sqrt(best);
    }
    return sum;
  };
  return (oneWay(a, b) + oneWay(b, a)) / (a.length + b.length);
}

export interface WalkScore {
  score: number; // 0–1000
  likeness: number;
  lengthRatio: number;
  order: number;
  rotation: number; // degrees applied to the target
  scale: number; // target units → metres
}

/**
 * Score a walked track (metres) against a target shape (any units).
 * The target is fitted to the walk first: centre, size, a little rotation (±20°) and shift,
 * so people are judged on the shape they walked, not on where they stood.
 */
export function scoreWalk(target: XY[], walked: XY[], closed: boolean): WalkScore {
  const zero: WalkScore = { score: 0, likeness: 0, lengthRatio: 0, order: 0, rotation: 0, scale: 1 };
  const walkedLen = polyLength(walked);
  if (target.length < 2 || walked.length < 2 || walkedLen < 50) return zero;

  const rms = (pts: XY[], c: XY) => Math.sqrt(pts.reduce((s, p) => s + (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2, 0) / pts.length);
  const tDense = resample(target, 256);
  const wDense = resample(walked, 256);
  const tc = centroid(tDense);
  const wc = centroid(wDense);
  const r = rms(wDense, wc);
  const baseScale = r / (rms(tDense, tc) || 1);
  const centred = target.map(([x, y]) => [x - tc[0], y - tc[1]] as XY);
  const [, looseTol] = tolerances(transform(centred, 0, baseScale));

  // Fit by mean distance (smooth, one clear optimum), coarse grid first, then shrinking steps.
  type Fit = { rot: number; k: number; dx: number; dy: number };
  const fitCost = (fit: Fit, t: XY[], w: XY[]) => chamfer(transform(t, fit.rot, baseScale * fit.k, wc[0] + fit.dx, wc[1] + fit.dy), w, looseTol);
  const t48 = resample(centred, 48);
  const w48 = resample(walked, 48);
  let best: Fit = { rot: 0, k: 1, dx: 0, dy: 0 };
  let bestCost = Infinity;
  for (let rot = -20; rot <= 20; rot += 5) {
    for (let k = 0.85; k <= 1.151; k += 0.05) {
      for (let ix = -2; ix <= 2; ix++) {
        for (let iy = -2; iy <= 2; iy++) {
          const fit = { rot, k, dx: ix * 0.05 * r, dy: iy * 0.05 * r };
          const c = fitCost(fit, t48, w48);
          if (c < bestCost) [best, bestCost] = [fit, c];
        }
      }
    }
  }
  const t96 = resample(centred, 96);
  const w96 = resample(walked, 96);
  bestCost = fitCost(best, t96, w96);
  let stepRot = 2.5;
  let stepK = 0.025;
  let stepShift = 0.025 * r;
  while (stepRot > 0.15) {
    let improved = false;
    for (const [dr, dk, sx, sy] of [[1, 0, 0, 0], [-1, 0, 0, 0], [0, 1, 0, 0], [0, -1, 0, 0], [0, 0, 1, 0], [0, 0, -1, 0], [0, 0, 0, 1], [0, 0, 0, -1]]) {
      const fit = { rot: best.rot + dr * stepRot, k: best.k + dk * stepK, dx: best.dx + sx * stepShift, dy: best.dy + sy * stepShift };
      if (Math.abs(fit.rot) > 22.5 || fit.k < 0.8 || fit.k > 1.2) continue;
      const c = fitCost(fit, t96, w96);
      if (c < bestCost - 1e-9) {
        [best, bestCost] = [fit, c];
        improved = true;
      }
    }
    if (!improved) {
      stepRot /= 2;
      stepK /= 2;
      stepShift /= 2;
    }
  }

  const fitted = { rot: best.rot, scale: baseScale * best.k };
  const placed = transform(centred, fitted.rot, fitted.scale, wc[0] + best.dx, wc[1] + best.dy);
  const like = likeness(placed, walked, 192);
  const lengthRatio = walkedLen / (polyLength(placed) || 1);
  const order = progressOrder(placed, walked, closed);
  const orderFactor = Math.min(1, Math.max(0, (order - 0.5) / 0.4));
  const score = Math.round(1000 * like * lengthFactor(lengthRatio) * orderFactor);
  return { score, likeness: like, lengthRatio, order, rotation: fitted.rot, scale: fitted.scale };
}
