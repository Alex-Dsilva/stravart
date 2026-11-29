/**
 * Geometry helpers.
 * LngLat = [longitude, latitude] (GeoJSON / MapLibre order).
 * XY = planar coordinates: local metres (x east, y north) or drawing units.
 */
export type LngLat = [number, number];
export type XY = [number, number];

export const EARTH_RADIUS_M = 6371008.8;
const RAD = Math.PI / 180;

/** Great-circle distance in metres. */
export function haversine(a: LngLat, b: LngLat): number {
  const dLat = (b[1] - a[1]) * RAD;
  const dLon = (b[0] - a[0]) * RAD;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function pathLengthM(path: LngLat[]): number {
  let total = 0;
  for (let i = 1; i < path.length; i++) total += haversine(path[i - 1], path[i]);
  return total;
}

/**
 * Local equirectangular frame around a centre point. Longitude is scaled by
 * cos(latitude) so shapes keep their proportions (error < 0.1% within ~20 km).
 */
export interface Frame {
  lon0: number;
  lat0: number;
  kx: number; // metres per degree of longitude
  ky: number; // metres per degree of latitude
}

export function makeFrame(center: LngLat): Frame {
  const ky = EARTH_RADIUS_M * RAD;
  return { lon0: center[0], lat0: center[1], kx: ky * Math.cos(center[1] * RAD), ky };
}

export const toXY = (f: Frame, p: LngLat): XY => [(p[0] - f.lon0) * f.kx, (p[1] - f.lat0) * f.ky];
export const toLngLat = (f: Frame, q: XY): LngLat => [f.lon0 + q[0] / f.kx, f.lat0 + q[1] / f.ky];

export const dist = (a: XY, b: XY): number => Math.hypot(b[0] - a[0], b[1] - a[1]);

export function polyLength(pts: XY[]): number {
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += dist(pts[i - 1], pts[i]);
  return total;
}

/** Cumulative arc length at each vertex. */
export function cumulative(pts: XY[]): Float64Array {
  const cum = new Float64Array(pts.length);
  for (let i = 1; i < pts.length; i++) cum[i] = cum[i - 1] + dist(pts[i - 1], pts[i]);
  return cum;
}

/** Point at arc length `s` along the polyline (clamped to its ends). */
export function pointAt(pts: XY[], cum: Float64Array, s: number): XY {
  const last = pts.length - 1;
  if (s <= 0 || last === 0) return pts[0];
  if (s >= cum[last]) return pts[last];
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= s) lo = mid;
    else hi = mid;
  }
  const seg = cum[hi] - cum[lo];
  const t = seg > 0 ? (s - cum[lo]) / seg : 0;
  return [pts[lo][0] + (pts[hi][0] - pts[lo][0]) * t, pts[lo][1] + (pts[hi][1] - pts[lo][1]) * t];
}

/** `n` points evenly spaced by arc length, including both ends. */
export function resample(pts: XY[], n: number): XY[] {
  if (pts.length === 0) return [];
  const cum = cumulative(pts);
  const total = cum[pts.length - 1];
  if (total === 0 || n < 2) return Array.from({ length: Math.max(n, 1) }, () => pts[0]);
  const out: XY[] = [];
  for (let k = 0; k < n; k++) out.push(pointAt(pts, cum, (total * k) / (n - 1)));
  return out;
}

/** Points every `spacing` units along the polyline, including both ends. */
export function resampleBySpacing(pts: XY[], spacing: number): XY[] {
  const total = polyLength(pts);
  return resample(pts, Math.max(2, Math.ceil(total / spacing) + 1));
}

/** Total length of several lines. */
export const linesLength = (lines: XY[][]): number => lines.reduce((sum, l) => sum + polyLength(l), 0);

/**
 * About `n` points spread over several lines in proportion to their length, at least 2 per line.
 * A single line gives exactly resample(line, n).
 */
export function sampleLines(lines: XY[][], n: number): XY[] {
  const use = lines.filter((l) => l.length > 0);
  if (use.length === 1) return resample(use[0], n);
  const total = linesLength(use) || 1;
  return use.flatMap((l) => resample(l, Math.max(2, Math.round((n * polyLength(l)) / total))));
}

/** The part of several map lines from fraction `a` to fraction `b` (0–1) of their total length. */
export function sliceLines(lines: LngLat[][], a: number, b: number): LngLat[][] {
  const total = lines.reduce((sum, l) => sum + pathLengthM(l), 0);
  const from = Math.max(0, Math.min(a, b)) * total;
  const to = Math.min(1, Math.max(a, b)) * total;
  const lerp = (p: LngLat, q: LngLat, t: number): LngLat => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
  const out: LngLat[][] = [];
  let pos = 0;
  for (const line of lines) {
    const cur: LngLat[] = [];
    for (let i = 1; i < line.length; i++) {
      const d = haversine(line[i - 1], line[i]);
      if (d > 0 && pos + d >= from && pos <= to) {
        if (cur.length === 0) cur.push(lerp(line[i - 1], line[i], Math.max(0, (from - pos) / d)));
        cur.push(lerp(line[i - 1], line[i], Math.min(1, (to - pos) / d)));
      }
      pos += d;
    }
    if (cur.length > 1) out.push(cur);
  }
  return out;
}

export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function bbox(pts: XY[]): Box {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

export const boxDiag = (b: Box): number => Math.hypot(b.maxX - b.minX, b.maxY - b.minY);

export function centroid(pts: XY[]): XY {
  let sx = 0;
  let sy = 0;
  for (const [x, y] of pts) {
    sx += x;
    sy += y;
  }
  return [sx / pts.length, sy / pts.length];
}

/** Squared distance from point p to segment ab. */
export function segDistSq(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const ex = ax + t * dx - px;
  const ey = ay + t * dy - py;
  return ex * ex + ey * ey;
}

/** Nearest point on a polyline: distance, segment index and position within the segment. */
export function nearestOnPolyline(p: XY, pts: XY[]): { d: number; i: number; t: number } {
  let best = Infinity;
  let bi = 0;
  let bt = 0;
  if (pts.length === 1) return { d: dist(p, pts[0]), i: 0, t: 0 };
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[i + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? ((p[0] - ax) * dx + (p[1] - ay) * dy) / len2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = ax + t * dx - p[0];
    const ey = ay + t * dy - p[1];
    const d2 = ex * ex + ey * ey;
    if (d2 < best) {
      best = d2;
      bi = i;
      bt = t;
    }
  }
  return { d: Math.sqrt(best), i: bi, t: bt };
}

/** Rotate (degrees, counter-clockwise), scale, then translate. */
export function transform(pts: XY[], deg: number, scale: number, tx = 0, ty = 0): XY[] {
  const c = Math.cos(deg * RAD) * scale;
  const s = Math.sin(deg * RAD) * scale;
  return pts.map(([x, y]) => [x * c - y * s + tx, x * s + y * c + ty]);
}

/** Douglas-Peucker simplification (keeps both ends). */
export function simplify(pts: XY[], tol: number): XY[] {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  const tol2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let maxD = -1;
    let idx = -1;
    for (let i = a + 1; i < b; i++) {
      const d = segDistSq(pts[i][0], pts[i][1], pts[a][0], pts[a][1], pts[b][0], pts[b][1]);
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (idx > 0 && maxD > tol2) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

/**
 * SVG path data for thumbnails of several groups of lines (e.g. art, pen-up links), all fitted
 * together into one square so they line up.
 */
/**
 * Where points land in a square thumbnail (`size` across, y down) that fits all of `groups`.
 * Null when there is nothing to fit.
 */
export function thumbProjector(groups: LngLat[][][], size = 100, pad = 8): ((p: LngLat) => XY) | null {
  const all = groups.flat(2);
  if (all.length < 2) return null;
  const lon = all.reduce((s, p) => s + p[0], 0) / all.length;
  const lat = all.reduce((s, p) => s + p[1], 0) / all.length;
  const f = makeFrame([lon, lat]);
  const b = bbox(all.map((p) => toXY(f, p)));
  const span = Math.max(b.maxX - b.minX, b.maxY - b.minY) || 1;
  const k = (size - 2 * pad) / span;
  const ox = (size - (b.maxX - b.minX) * k) / 2;
  const oy = (size - (b.maxY - b.minY) * k) / 2;
  return (p) => {
    const [x, y] = toXY(f, p);
    return [ox + (x - b.minX) * k, size - oy - (y - b.minY) * k];
  };
}

/** SVG path data (one string per group) for lines fitted together into a square thumbnail. */
export function thumbPaths(groups: LngLat[][][], size = 100, pad = 8): string[] {
  const at = thumbProjector(groups, size, pad);
  return groups.map((g) => (at ? pathData(g, at) : ''));
}

/** SVG path data for lines drawn with a thumbnail projection. */
export function pathData(lines: LngLat[][], at: (p: LngLat) => XY): string {
  const fmt = (v: number) => (Math.round(v * 10) / 10).toString();
  return lines
    .filter((seg) => seg.length > 1)
    .map((seg) =>
      seg
        .map((p, i) => {
          const [x, y] = at(p);
          return `${i ? 'L' : 'M'}${fmt(x)} ${fmt(y)}`;
        })
        .join(''),
    )
    .join('');
}

/** SVG path data for a thumbnail of one or more line segments, fitted into a square. */
export const thumbPath = (segments: LngLat[][], size = 100, pad = 8): string => thumbPaths([segments], size, pad)[0];
