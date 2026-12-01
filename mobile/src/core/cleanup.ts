import { shapeLibrary } from './challenge';
import { bbox, boxDiag, dist, nearestOnPolyline, polyLength, resample, resampleBySpacing, sampleLines, simplify, type XY } from './geo';
import { strokeClosed, type Stroke } from './shapes';

/**
 * Tidying up a finger drawing:
 * - a rough copy of one of the app's shapes (heart, star, house…) becomes that shape, drawn
 *   cleanly in the same box, so the drawing keeps its size and proportions;
 * - otherwise finger wobble is smoothed out, with sharp corners kept;
 * - nearly straight lines made straight;
 * - a roundish loop made a clean circle or oval;
 * - a nearly symmetric drawing (a lopsided heart) made symmetric;
 * - loops closed.
 * The route search uses it only as a second try, when the drawing as drawn is slow to match.
 * Board units (0–1, y down); the lengths below are shares of the drawing's diagonal.
 */
export interface Cleaned {
  strokes: Stroke[];
  /** False when the drawing was already clean: nothing worth searching again. */
  changed: boolean;
}

const SPACING = 0.01; // resample every 1% of the drawing
const CORNER_SPAN = 4; // samples either side used to measure a turn
const CORNER_DEG = 50; // a sharper turn than this is a corner, and stays sharp
const SMOOTH_SIGMA = 2.5; // samples: about the size of finger wobble
const STRAIGHT_TOL = 0.045; // a run this close to its chord (share of the chord) is meant to be straight…
const STRAIGHT_MIN = 0.06; // …if it is at least this long
const WOBBLE_TOL = 0.015; // a run weaving to both sides of its chord by less than this is a wobbly straight line
const TEMPLATE_PTS = 96;
// Mean distance (in a unit box) below which a stroke is a rough copy of a shape. Shaky copies
// measured 0.010–0.023; a differently proportioned lightning bolt 0.027 (left as drawn).
const SNAP_TOL = 0.024;
const NAME_TOL = 0.035; // naming a drawing (badges) only: see shapeName
const JOIN_TOL = 0.06; // line ends this close (share of the drawing's diagonal) meet
/** Shapes that become exactly round or square when drawn nearly so. */
const EVEN = new Set(['Circle', 'Square']);
const ROUND_TOL = 0.07; // mean radial error accepted for a circle or an oval
const ROUND_ASPECT = 0.88; // an oval this close to round becomes a circle
const MIRROR_MAX = 0.035; // mean distance to its mirror image below which a drawing is meant to be symmetric…
const MIRROR_MIN = 0.004; // …and above which it is worth fixing
const MIN_CHANGE = 0.006; // a smaller overall change counts as no change

export function cleanDrawing(strokes: Stroke[]): Cleaned {
  const use = strokes.map(dedupe).filter((s) => s.length > 1);
  const all = use.flat();
  if (all.length < 3) return { strokes, changed: false };
  const d = boxDiag(bbox(all));
  if (d < 0.05) return { strokes, changed: false };
  const alone = use.length === 1;
  const tidy = symmetrize(
    use.map((s) => cleanStroke(s, d, alone)),
    d,
  ).map((s) => simplify(s, 0.002 * d));
  return offset(use, tidy) >= MIN_CHANGE * d ? { strokes: tidy, changed: true } : { strokes, changed: false };
}

function dedupe(s: Stroke): Stroke {
  const out: XY[] = [];
  for (const p of s) if (!out.length || dist(out[out.length - 1], p) > 1e-6) out.push([p[0], p[1]]);
  return out;
}

/** Closed by a finger's standards: a lone stroke may end a little way short of its start. */
function closedish(s: Stroke, d: number, alone: boolean): boolean {
  if (strokeClosed(s, d, alone)) return true;
  const gap = dist(s[0], s[s.length - 1]);
  return alone && gap < 0.18 * d && gap < 0.08 * polyLength(s);
}

function cleanStroke(s: Stroke, d: number, alone: boolean): Stroke {
  if (s.length < 3 || polyLength(s) < 0.05 * d) return s;
  const closed = closedish(s, d, alone);
  const known = recognise(s, closed);
  if (known) return known.stroke;
  const sampled = resampleBySpacing(closed ? [...s, s[0]] : s, SPACING * d);
  const p = closed ? sampled.slice(0, -1) : sampled; // a ring is kept without its repeated end
  if (p.length < 4 * CORNER_SPAN) return closed ? closeLoop(s) : s;
  const corners = findCorners(p, closed);
  const smooth = smoothRuns(p, runsOf(p.length, corners, closed));
  if (closed && corners.length <= 1) {
    const round = fitRound(smooth, s[0]);
    if (round) return round;
  }
  const out = straighten(smooth, runsOf(p.length, corners, closed), closed, d);
  return closed ? closeLoop(startNear(out, s[0])) : out;
}

/** Indices of sharp turns, one per turn. */
function findCorners(p: XY[], closed: boolean): number[] {
  const n = p.length;
  const k = CORNER_SPAN;
  const turn = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (!closed && (i < k || i >= n - k)) continue;
    const a = p[(i - k + n) % n];
    const b = p[i];
    const c = p[(i + k) % n];
    let t = Math.abs(Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]));
    if (t > Math.PI) t = 2 * Math.PI - t;
    turn[i] = (t * 180) / Math.PI;
  }
  const corners: number[] = [];
  for (let i = 0; i < n; i++) {
    if (turn[i] < CORNER_DEG) continue;
    let peak = true;
    for (let j = -k; j <= k && peak; j++) {
      const q = closed ? (i + j + n) % n : i + j;
      if (j === 0 || q < 0 || q >= n) continue;
      if (turn[q] > turn[i] || (turn[q] === turn[i] && j < 0)) peak = false;
    }
    if (peak) corners.push(i);
  }
  return corners;
}

/**
 * The runs between corners (and stroke ends) as lists of indices; their end points stay put.
 * A loop without corners is one run that wraps round (flagged by `ring`).
 */
function runsOf(n: number, corners: number[], closed: boolean): { idx: number[]; ring: boolean }[] {
  if (closed && corners.length === 0) return [{ idx: Array.from({ length: n }, (_, i) => i), ring: true }];
  const runs: { idx: number[]; ring: boolean }[] = [];
  if (closed) {
    corners.forEach((a, c) => {
      const b = corners[(c + 1) % corners.length];
      const len = (b - a + n) % n || n;
      runs.push({ idx: Array.from({ length: len + 1 }, (_, j) => (a + j) % n), ring: false });
    });
  } else {
    const cuts = [0, ...corners, n - 1];
    for (let c = 0; c + 1 < cuts.length; c++) runs.push({ idx: Array.from({ length: cuts[c + 1] - cuts[c] + 1 }, (_, j) => cuts[c] + j), ring: false });
  }
  return runs;
}

/** Gaussian smoothing along each run, twice. The window shrinks near fixed ends so they don't pull. */
function smoothRuns(p: XY[], runs: { idx: number[]; ring: boolean }[]): XY[] {
  let cur = p.map((q) => [q[0], q[1]] as XY);
  const reach = Math.ceil(3 * SMOOTH_SIGMA);
  const weight = (t: number) => Math.exp((-t * t) / (2 * SMOOTH_SIGMA * SMOOTH_SIGMA));
  for (let pass = 0; pass < 2; pass++) {
    const next = cur.map((q) => [q[0], q[1]] as XY);
    for (const { idx, ring } of runs) {
      const m = idx.length;
      for (let j = ring ? 0 : 1; j < (ring ? m : m - 1); j++) {
        const w = ring ? reach : Math.min(reach, j, m - 1 - j);
        let sx = 0;
        let sy = 0;
        let sw = 0;
        for (let t = -w; t <= w; t++) {
          const q = cur[idx[ring ? (j + t + m) % m : j + t]];
          const k = weight(t);
          sx += k * q[0];
          sy += k * q[1];
          sw += k;
        }
        next[idx[j]] = [sx / sw, sy / sw];
      }
    }
    cur = next;
  }
  return cur;
}

/** Runs that are nearly straight become straight lines. Returns the stroke's points in order. */
function straighten(p: XY[], runs: { idx: number[]; ring: boolean }[], closed: boolean, d: number): XY[] {
  const out: XY[] = [];
  for (const { idx } of runs) {
    const a = p[idx[0]];
    const b = p[idx[idx.length - 1]];
    const chord = dist(a, b);
    // How far the run strays to each side of its chord (an arc strays to one side only).
    let left = 0;
    let right = 0;
    for (const i of idx) {
      const off = chord > 0 ? ((b[0] - a[0]) * (p[i][1] - a[1]) - (b[1] - a[1]) * (p[i][0] - a[0])) / chord : 0;
      left = Math.max(left, off);
      right = Math.max(right, -off);
    }
    const maxDev = Math.max(left, right);
    const weaving = Math.min(left, right) >= 0.3 * maxDev && maxDev <= WOBBLE_TOL * d;
    const straight = chord >= STRAIGHT_MIN * d && (maxDev <= STRAIGHT_TOL * chord || weaving);
    const pts = straight ? [a, b] : idx.map((i) => p[i]);
    out.push(...(out.length ? pts.slice(1) : pts));
  }
  if (closed && out.length > 1 && dist(out[0], out[out.length - 1]) < 1e-9) out.pop();
  return out;
}

/** A clean circle or oval through a roundish loop, starting near where the person started; null if it isn't round enough. */
function fitRound(p: XY[], start: XY): Stroke | null {
  const n = p.length;
  const cx = p.reduce((s, q) => s + q[0], 0) / n;
  const cy = p.reduce((s, q) => s + q[1], 0) / n;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const [x, y] of p) {
    sxx += (x - cx) ** 2;
    syy += (y - cy) ** 2;
    sxy += (x - cx) * (y - cy);
  }
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const toUV = ([x, y]: XY): XY => [(x - cx) * cos + (y - cy) * sin, -(x - cx) * sin + (y - cy) * cos];
  const uv = p.map(toUV);
  // Points spread evenly round an oval have RMS u = a/√2 and RMS v = b/√2.
  let a = Math.SQRT2 * Math.sqrt(uv.reduce((s, q) => s + q[0] * q[0], 0) / n);
  let b = Math.SQRT2 * Math.sqrt(uv.reduce((s, q) => s + q[1] * q[1], 0) / n);
  if (Math.min(a, b) < 1e-9) return null;
  const err = uv.reduce((s, [u, v]) => s + Math.abs(Math.hypot(u / a, v / b) - 1), 0) / n;
  if (err > ROUND_TOL) return null;
  if (Math.min(a, b) / Math.max(a, b) >= ROUND_ASPECT) a = b = (a + b) / 2;
  const [us, vs] = toUV(start);
  const t0 = Math.atan2(vs / b, us / a);
  const make = (dir: number) =>
    Array.from({ length: 73 }, (_, i): XY => {
      const t = t0 + (dir * 2 * Math.PI * i) / 72;
      const u = a * Math.cos(t);
      const v = b * Math.sin(t);
      return [cx + u * cos - v * sin, cy + u * sin + v * cos];
    });
  const same = make(1);
  return Math.sign(signedArea(same)) === Math.sign(signedArea(p)) ? same : make(-1); // go round the same way
}

function signedArea(p: XY[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const [x1, y1] = p[i];
    const [x2, y2] = p[(i + 1) % p.length];
    s += x1 * y2 - x2 * y1;
  }
  return s / 2;
}

const mirror = ([x, y]: XY, axis: 'x' | 'y', at: number): XY => (axis === 'x' ? [2 * at - x, y] : [x, 2 * at - y]);

function nearestPoint(p: XY, lines: XY[][]): XY {
  let best: XY = p;
  let bestD = Infinity;
  for (const l of lines) {
    if (l.length < 2) continue;
    const { d, i, t } = nearestOnPolyline(p, l);
    if (d < bestD) {
      bestD = d;
      best = [l[i][0] + t * (l[i + 1][0] - l[i][0]), l[i][1] + t * (l[i + 1][1] - l[i][1])];
    }
  }
  return best;
}

const meanNearest = (pts: XY[], lines: XY[][]) => pts.reduce((s, p) => s + dist(p, nearestPoint(p, lines)), 0) / Math.max(1, pts.length);

/**
 * A drawing that is nearly a mirror image of itself, left to right or top to bottom (a heart,
 * a house, a fish), is made exactly symmetric: each point moves halfway to its mirror image.
 * Drawings that are clearly not symmetric (lightning, a wave) are left alone.
 */
function symmetrize(strokes: Stroke[], d: number): Stroke[] {
  const box = bbox(strokes.flat());
  const samples = sampleLines(strokes, 160);
  let best: { axis: 'x' | 'y'; at: number; err: number } | null = null;
  for (const axis of ['x', 'y'] as const) {
    const mid = axis === 'x' ? (box.minX + box.maxX) / 2 : (box.minY + box.maxY) / 2;
    for (let k = -4; k <= 4; k++) {
      const at = mid + k * 0.01 * d;
      const err = meanNearest(
        samples,
        strokes.map((s) => s.map((p) => mirror(p, axis, at))),
      );
      if (!best || err < best.err) best = { axis, at, err };
    }
  }
  if (!best || best.err > MIRROR_MAX * d || best.err < MIRROR_MIN * d) return strokes;
  const { axis, at } = best;
  const mirrored = strokes.map((s) => s.map((p) => mirror(p, axis, at)));
  return strokes.map((s) =>
    s.map((p): XY => {
      const q = nearestPoint(p, mirrored);
      return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    }),
  );
}

interface Template {
  name: string;
  closed: boolean;
  pts: XY[]; // in a unit box, y down
}
let templates: Template[] | null = null;

/** Points stretched to fill a unit box; null for a stroke too thin to stretch (nearly a line). */
function toUnit(s: XY[]): XY[] | null {
  const b = bbox(s);
  const w = b.maxX - b.minX;
  const h = b.maxY - b.minY;
  if (Math.min(w, h) < 0.15 * Math.max(w, h) || Math.max(w, h) < 1e-9) return null;
  return s.map(([x, y]): XY => [(x - b.minX) / w, (y - b.minY) / h]);
}

/** The app's one-line shapes, each also mirrored left to right, stretched to a unit box. */
function library(): Template[] {
  if (templates) return templates;
  templates = [];
  for (const { name, strokes } of shapeLibrary()) {
    if (strokes.length !== 1) continue;
    const s = strokes[0];
    const closed = dist(s[0], s[s.length - 1]) < 1e-6;
    for (const flip of [false, true]) {
      const unit = toUnit(flip ? s.map(([x, y]): XY => [-x, y]) : s);
      if (unit) templates.push({ name, closed, pts: resample(unit, TEMPLATE_PTS) });
    }
  }
  return templates;
}

/** The closest of the app's shapes to a stroke, and how far off it is (mean distance in a unit box). */
function nearestTemplate(s: Stroke, closed: boolean): { t: Template; err: number } | null {
  const unit = toUnit(closed ? closeLoop(s) : s);
  if (!unit) return null;
  const pts = resample(unit, TEMPLATE_PTS);
  let best: { t: Template; err: number } | null = null;
  for (const t of library()) {
    if (t.closed !== closed) continue;
    const err = (meanNearest(pts, [t.pts]) + meanNearest(t.pts, [pts])) / 2;
    if (!best || err < best.err) best = { t, err };
  }
  return best;
}

/**
 * If a stroke is a rough copy of one of the app's shapes, that shape drawn cleanly in the
 * stroke's box, going the same way round from about the same start. Both are compared
 * stretched to a unit box, so a wide heart is still a heart (and stays wide).
 */
export function recognise(s: Stroke, closed: boolean): { name: string; err: number; stroke: Stroke } | null {
  const best = nearestTemplate(s, closed);
  if (!best || best.err > SNAP_TOL) return null;
  let [x0, y0, w, h] = fitBox(best.t.pts, resample(closed ? closeLoop(s) : s, TEMPLATE_PTS));
  if (EVEN.has(best.t.name) && Math.min(w, h) / Math.max(w, h) >= ROUND_ASPECT) {
    const side = (w + h) / 2;
    [x0, y0, w, h] = [x0 + (w - side) / 2, y0 + (h - side) / 2, side, side];
  }
  let out = best.t.pts.map(([x, y]): XY => [x0 + x * w, y0 + y * h]);
  if (closed) {
    if (Math.sign(signedArea(out)) !== Math.sign(signedArea(s))) out = out.slice().reverse();
    out = closeLoop(startNear(out.slice(0, -1), s[0]));
  } else if (dist(out[0], s[0]) > dist(out[out.length - 1], s[0])) {
    out = out.slice().reverse();
  }
  return { name: best.t.name, err: best.err, stroke: out };
}

/**
 * Which of the app's shapes a drawing is ("Heart"), or null; used for badges. Lines that meet
 * end to end count as one, so a heart drawn as two halves is still a heart. Naming is a little
 * more lenient than snapping, as it changes nothing on the map.
 */
export function shapeName(strokes: Stroke[]): string | null {
  const use = strokes.map(dedupe).filter((s) => s.length > 1);
  const all = use.flat();
  if (all.length < 3) return null;
  const d = boxDiag(bbox(all));
  if (d < 0.05) return null;
  const line = joinEnds(use, JOIN_TOL * d);
  if (!line) return null;
  const best = nearestTemplate(line, closedish(line, d, true));
  return best && best.err <= NAME_TOL ? best.t.name : null;
}

/** Lines chained into one where their ends meet (reversing them as needed), or null if they don't all meet. */
function joinEnds(lines: Stroke[], tol: number): Stroke | null {
  let out = lines[0];
  const rest = lines.slice(1);
  while (rest.length) {
    const head = out[0];
    const tail = out[out.length - 1];
    const i = rest.findIndex((s) => [s[0], s[s.length - 1]].some((e) => dist(e, head) < tol || dist(e, tail) < tol));
    if (i < 0) return null;
    const s = rest.splice(i, 1)[0];
    const r = s.slice().reverse();
    if (dist(s[0], tail) < tol) out = [...out, ...s.slice(1)];
    else if (dist(s[s.length - 1], tail) < tol) out = [...out, ...r.slice(1)];
    else if (dist(s[s.length - 1], head) < tol) out = [...s, ...out.slice(1)];
    else out = [...r, ...out.slice(1)];
  }
  return out;
}

/**
 * Where to draw a unit-box shape (left, top, width, height) so it fits the drawn points best:
 * start from the drawing's box, then a few rounds of least squares over matching points. The
 * box alone would be too big, since wobble pushes the outermost points out.
 */
function fitBox(unit: XY[], drawn: XY[]): [number, number, number, number] {
  const b = bbox(drawn);
  let [x0, y0, w, h] = [b.minX, b.minY, b.maxX - b.minX, b.maxY - b.minY];
  for (let round = 0; round < 4; round++) {
    const placed = unit.map(([x, y]): XY => [x0 + x * w, y0 + y * h]);
    let n = 0;
    let su = 0;
    let suu = 0;
    let sx = 0;
    let sux = 0;
    let sv = 0;
    let svv = 0;
    let sy = 0;
    let svy = 0;
    for (const p of drawn) {
      const { i, t } = nearestOnPolyline(p, placed);
      const j = Math.min(i + 1, unit.length - 1);
      const u = unit[i][0] + t * (unit[j][0] - unit[i][0]);
      const v = unit[i][1] + t * (unit[j][1] - unit[i][1]);
      n++;
      su += u;
      suu += u * u;
      sx += p[0];
      sux += u * p[0];
      sv += v;
      svv += v * v;
      sy += p[1];
      svy += v * p[1];
    }
    const du = n * suu - su * su;
    const dv = n * svv - sv * sv;
    if (du < 1e-12 || dv < 1e-12) break;
    w = (n * sux - su * sx) / du;
    x0 = (sx - w * su) / n;
    h = (n * svy - sv * sy) / dv;
    y0 = (sy - h * sv) / n;
  }
  return [x0, y0, w, h];
}

/** Mean distance between two drawings, both ways. */
function offset(a: Stroke[], b: Stroke[]): number {
  return (meanNearest(sampleLines(a, 128), b) + meanNearest(sampleLines(b, 128), a)) / 2;
}

function closeLoop(s: Stroke): Stroke {
  return s.length > 1 && dist(s[0], s[s.length - 1]) > 1e-9 ? [...s, s[0]] : s;
}

/** A ring (without its repeated end) turned to start at the point nearest `p`. */
function startNear(ring: XY[], p: XY): XY[] {
  let k = 0;
  ring.forEach((q, i) => {
    if (dist(q, p) < dist(ring[k], p)) k = i;
  });
  return [...ring.slice(k), ...ring.slice(0, k)];
}
