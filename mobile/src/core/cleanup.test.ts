import { describe, expect, it } from 'vitest';
import { cleanDrawing, recognise } from './cleanup';
import { bbox, boxDiag, dist, nearestOnPolyline, sampleLines, type XY } from './geo';
import { presetShape, type Stroke } from './shapes';
import { shaky } from './testing/shaky';

const near = (p: XY, lines: Stroke[]) => Math.min(...lines.map((l) => nearestOnPolyline(p, l).d));
/** Mean distance from drawing `a` to drawing `b`. */
const meanDist = (a: Stroke[], b: Stroke[]) => {
  const pts = sampleLines(a, 200);
  return pts.reduce((s, p) => s + near(p, b), 0) / pts.length;
};
const diag = (s: Stroke[]) => boxDiag(bbox(s.flat()));
const mirrorX = (s: Stroke[], at: number): Stroke[] => s.map((l) => l.map(([x, y]): XY => [2 * at - x, y]));
const midX = (s: Stroke[]) => {
  const b = bbox(s.flat());
  return (b.minX + b.maxX) / 2;
};

const square: Stroke = [
  [0.2, 0.2],
  [0.8, 0.2],
  [0.8, 0.8],
  [0.2, 0.8],
  [0.2, 0.2],
];
const lightning: Stroke = [
  [0.6, 0.1],
  [0.35, 0.5],
  [0.55, 0.5],
  [0.3, 0.9],
];

describe('cleaning up a finger drawing', () => {
  it('leaves clean drawings alone', () => {
    for (const name of ['heart', 'star', 'circle'] as const) expect(cleanDrawing(presetShape(name)).changed, name).toBe(false);
    expect(cleanDrawing([square]).changed).toBe(false);
  });

  it('brings a shaky heart back towards the real one', () => {
    const truth = presetShape('heart');
    const drawn = truth.map((s, i) => shaky(s, 11 + i));
    const { strokes, changed } = cleanDrawing(drawn);
    expect(changed).toBe(true);
    expect(meanDist(strokes, truth)).toBeLessThan(0.6 * meanDist(drawn, truth));
  });

  it('makes a wobbly, egg-shaped circle round and closed', () => {
    const egg = presetShape('circle').map((s) => s.map(([x, y]): XY => [0.5 + (x - 0.5) * 1.07, y]));
    const { strokes, changed } = cleanDrawing(egg.map((s) => shaky(s, 5)));
    expect(changed).toBe(true);
    expect(strokes).toHaveLength(1);
    const ring = strokes[0];
    expect(dist(ring[0], ring[ring.length - 1])).toBeLessThan(1e-9);
    const b = bbox(ring);
    const c: XY = [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2];
    const radii = ring.map((p) => dist(p, c));
    const mean = radii.reduce((s, r) => s + r, 0) / radii.length;
    expect(Math.max(...radii.map((r) => Math.abs(r - mean))) / mean).toBeLessThan(0.02);
  });

  it('straightens the sides of a shaky square and keeps its corners', () => {
    const { strokes } = cleanDrawing([shaky(square, 7)]);
    expect(strokes).toHaveLength(1);
    expect(strokes[0].length).toBeLessThanOrEqual(7); // four sides, not a wobble
    for (const corner of square.slice(0, 4)) expect(Math.min(...strokes[0].map((p) => dist(p, corner as XY)))).toBeLessThan(0.04);
  });

  it('evens out a lopsided heart', () => {
    const lopsided = presetShape('heart').map((s) => s.map(([x, y]): XY => [x < 0.5 ? 0.5 - (0.5 - x) * 0.86 : x, y]));
    const before = meanDist(lopsided, mirrorX(lopsided, midX(lopsided)));
    const { strokes, changed } = cleanDrawing(lopsided);
    expect(changed).toBe(true);
    const after = meanDist(strokes, mirrorX(strokes, midX(strokes)));
    expect(after).toBeLessThan(0.35 * before);
    expect(after).toBeLessThan(0.006 * diag(strokes));
  });

  it('straightens a lightning bolt without mirroring it', () => {
    const { strokes } = cleanDrawing([shaky(lightning, 3)]);
    expect(strokes[0].length).toBeLessThanOrEqual(6);
    // still a lightning bolt, not its mirror image
    expect(meanDist(strokes, [lightning])).toBeLessThan(0.02);
    expect(meanDist(strokes, mirrorX(strokes, midX(strokes)))).toBeGreaterThan(0.03 * diag(strokes));
  });

  it('recognises rough copies of the app’s shapes, and nothing else', () => {
    for (const name of ['heart', 'star'] as const) {
      const s = presetShape(name)[0];
      expect(recognise(shaky(s, 2), true)?.name).toBe(name === 'heart' ? 'Heart' : 'Star');
    }
    const spiral = Array.from({ length: 200 }, (_, i): XY => {
      const t = (i / 199) * 6 * Math.PI;
      const r = 0.05 + (0.35 * i) / 199;
      return [0.5 + r * Math.cos(t), 0.5 + r * Math.sin(t)];
    });
    expect(recognise(spiral, false)).toBeNull();
    const cloud = Array.from({ length: 200 }, (_, i): XY => {
      const t = (i / 199) * 2 * Math.PI;
      const r = 0.3 + 0.05 * Math.cos(7 * t);
      return [0.5 + r * Math.cos(t), 0.5 + r * Math.sin(t)];
    });
    expect(recognise(cloud, true)).toBeNull();
  });

  it('keeps the size and proportions of a recognised shape', () => {
    const wide = presetShape('heart').map((s) => s.map(([x, y]): XY => [0.5 + (x - 0.5) * 1.3, 0.5 + (y - 0.5) * 0.7]));
    const { strokes } = cleanDrawing(wide.map((s) => shaky(s, 4)));
    const a = bbox(strokes.flat());
    const b = bbox(wide.flat());
    expect(Math.abs(a.maxX - a.minX - (b.maxX - b.minX))).toBeLessThan(0.03);
    expect(Math.abs(a.maxY - a.minY - (b.maxY - b.minY))).toBeLessThan(0.03);
  });

  it('closes a loop the finger did not quite close', () => {
    const ring = presetShape('circle')[0];
    const open = shaky(ring.slice(0, Math.floor(ring.length * 0.95)), 9);
    const { strokes } = cleanDrawing([open]);
    expect(dist(strokes[0][0], strokes[0][strokes[0].length - 1])).toBeLessThan(1e-9);
  });
});
