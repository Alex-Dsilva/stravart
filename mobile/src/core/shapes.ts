import { bbox, boxDiag, dist, type XY } from './geo';

/**
 * Drawing-board coordinates: x and y in [0, 1], y pointing DOWN (like the screen).
 * A drawing is a list of strokes; each stroke is a list of points.
 */
export type Stroke = XY[];

export type PresetName = 'heart' | 'star' | 'circle' | 'flower';

/** Fit y-up lines into the board (y down) with a margin, keeping proportions. */
export function fitLines(lines: XY[][], margin = 0.14): Stroke[] {
  const b = bbox(lines.flat());
  const span = Math.max(b.maxX - b.minX, b.maxY - b.minY) || 1;
  const k = (1 - 2 * margin) / span;
  const ox = (1 - (b.maxX - b.minX) * k) / 2;
  const oy = (1 - (b.maxY - b.minY) * k) / 2;
  return lines.map((pts) => pts.map(([x, y]) => [ox + (x - b.minX) * k, 1 - (oy + (y - b.minY) * k)] as XY));
}

/**
 * A flower whose petals are loops that all start and end in the middle (y up).
 * Placed with the middle at someone's home, every petal is one walk from the front door.
 */
export function flowerLines(petals: number): XY[][] {
  const n = Math.max(2, Math.round(petals));
  const half = (0.85 * Math.PI) / n; // half the angle a petal spans
  const lines: XY[][] = [];
  for (let i = 0; i < n; i++) {
    const mid = Math.PI / 2 + (i * 2 * Math.PI) / n;
    const pts: XY[] = [];
    for (let k = 0; k <= 40; k++) {
      const t = k / 40;
      const r = Math.sin(Math.PI * t);
      const a = mid + (t - 0.5) * 2 * half;
      pts.push([r * Math.cos(a), r * Math.sin(a)]);
    }
    pts[0] = [0, 0];
    pts[pts.length - 1] = [0, 0];
    lines.push(pts);
  }
  return lines;
}

export function presetShape(name: PresetName, petals = 6): Stroke[] {
  if (name === 'flower') return fitLines(flowerLines(petals));
  const pts: XY[] = [];
  if (name === 'heart') {
    for (let i = 0; i <= 96; i++) {
      const t = (i / 96) * 2 * Math.PI;
      pts.push([
        16 * Math.sin(t) ** 3,
        13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t),
      ]);
    }
  } else if (name === 'star') {
    for (let i = 0; i <= 10; i++) {
      const a = Math.PI / 2 + (i * Math.PI) / 5;
      const r = i % 2 === 0 ? 1 : 0.42;
      pts.push([r * Math.cos(a), r * Math.sin(a)]);
    }
  } else {
    for (let i = 0; i <= 64; i++) {
      const a = Math.PI / 2 + (i / 64) * 2 * Math.PI;
      pts.push([Math.cos(a), Math.sin(a)]);
    }
  }
  return fitLines([pts]);
}

/** Total length of all strokes in board units. */
export function drawingLength(strokes: Stroke[]): number {
  let total = 0;
  for (const s of strokes) for (let i = 1; i < s.length; i++) total += Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]);
  return total;
}

/**
 * Is a stroke a loop? A drawing's only stroke counts as closed when its ends are within 12%
 * of the drawing's size; one of several strokes when they are close for its own size.
 */
export function strokeClosed(s: XY[], drawingDiag: number, alone: boolean): boolean {
  if (s.length < 3) return false;
  const gap = dist(s[0], s[s.length - 1]);
  return alone ? gap < 0.12 * drawingDiag : gap < Math.max(0.03 * drawingDiag, 0.15 * boxDiag(bbox(s)));
}

/**
 * Strokes in the order they will be walked, so there is little walking with the pen up.
 * The first stroke stays as drawn (it holds the start). Each next one is the stroke that can
 * be joined nearest to where the last one ended: open strokes may be walked backwards,
 * loops may start at any of their points.
 */
export function orderStrokes(strokes: Stroke[]): Stroke[] {
  const left = strokes.filter((s) => s.length > 1);
  if (left.length < 2) return left.slice();
  const diag = boxDiag(bbox(left.flat()));
  const out: Stroke[] = [left.shift()!];
  while (left.length > 0) {
    const prev = out[out.length - 1];
    const end = prev[prev.length - 1];
    let best = { i: 0, d: Infinity, k: 0, reverse: false, loop: false };
    left.forEach((s, i) => {
      if (strokeClosed(s, diag, false)) {
        for (let k = 0; k < s.length; k++) {
          const d = dist(end, s[k]);
          if (d < best.d) best = { i, d, k, reverse: false, loop: true };
        }
      } else {
        const d0 = dist(end, s[0]);
        const d1 = dist(end, s[s.length - 1]);
        if (d0 < best.d) best = { i, d: d0, k: 0, reverse: false, loop: false };
        if (d1 < best.d) best = { i, d: d1, k: 0, reverse: true, loop: false };
      }
    });
    const s = left[best.i];
    if (best.loop) {
      // Re-open the loop at point k: drop a repeated end point, rotate, close again.
      const ring = dist(s[0], s[s.length - 1]) < 1e-9 ? s.slice(0, -1) : s;
      const k = Math.min(best.k, ring.length - 1);
      out.push([...ring.slice(k), ...ring.slice(0, k), ring[k]]);
    } else {
      out.push(best.reverse ? s.slice().reverse() : s);
    }
    left.splice(best.i, 1);
  }
  return out;
}
