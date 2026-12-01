import { describe, expect, it } from 'vitest';
import { haversine, pathLengthM, type LngLat } from '../core/geo';
import { presetShape } from '../core/shapes';
import { moveDrawing, placeDrawing, traceLikeness, traceTolerance, TRACE_DETOUR } from './trace';

const HERE: LngLat = [77.5946, 12.9716];
const lengthOf = (lines: LngLat[][]) => lines.reduce((s, l) => s + pathLengthM(l), 0);

describe('placeDrawing', () => {
  it('starts the drawing where you stand, sized for the walk', () => {
    const p = placeDrawing(presetShape('heart'), HERE, 3000)!;
    expect(p.art[0][0][0]).toBeCloseTo(HERE[0], 9);
    expect(p.art[0][0][1]).toBeCloseTo(HERE[1], 9);
    expect(p.lead).toEqual([]); // one line
    expect(lengthOf(p.art)).toBeGreaterThan((3000 / TRACE_DETOUR) * 0.98);
    expect(lengthOf(p.art)).toBeLessThan((3000 / TRACE_DETOUR) * 1.02);
    expect(p.plannedM).toBeCloseTo(3000 / TRACE_DETOUR, 0);
  });

  it('keeps north up: a line drawn upwards heads north', () => {
    const up = placeDrawing([[[0.5, 0.9], [0.5, 0.5], [0.5, 0.1]]], HERE, 1200)!;
    const line = up.art[0];
    const end = line[line.length - 1];
    expect(end[1]).toBeGreaterThan(HERE[1]);
    expect(Math.abs(end[0] - HERE[0])).toBeLessThan(1e-9);
    expect(haversine(HERE, end)).toBeCloseTo(1000, -1); // 1200 m walk / 1.2
  });

  it('joins separate lines with straight hops, counted in the plan', () => {
    const p = placeDrawing(
      [
        [[0.1, 0.2], [0.4, 0.2]],
        [[0.6, 0.8], [0.9, 0.8]],
      ],
      HERE,
      2000,
    )!;
    expect(p.art).toHaveLength(2);
    expect(p.lead).toHaveLength(1);
    expect(p.lead[0][0]).toEqual(p.art[0][p.art[0].length - 1]);
    expect(p.lead[0][1]).toEqual(p.art[1][0]);
    expect(lengthOf(p.art) + lengthOf(p.lead)).toBeCloseTo(p.plannedM, -1);
  });

  it('nothing to walk: no drawing, a dot, or no distance', () => {
    expect(placeDrawing([], HERE, 2000)).toBeNull();
    expect(placeDrawing([[[0.5, 0.5]]], HERE, 2000)).toBeNull();
    expect(placeDrawing(presetShape('circle'), HERE, 0)).toBeNull();
  });

  it('counts more slack on bigger drawings, from 25 to 60 m', () => {
    expect(traceTolerance(100)).toBe(25);
    expect(traceTolerance(1000)).toBe(40);
    expect(traceTolerance(5000)).toBe(60);
    expect(placeDrawing(presetShape('heart'), HERE, 1000)!.tol).toBe(25);
    expect(placeDrawing(presetShape('heart'), HERE, 10_000)!.tol).toBe(60);
  });
});

describe('traceLikeness', () => {
  it('scores a walk against the drawing where it was placed', () => {
    const p = placeDrawing(presetShape('heart'), HERE, 3000)!;
    const line = p.art[0];
    expect(traceLikeness(p.art, p.art)).toBeGreaterThan(0.99);
    const half = traceLikeness(p.art, [line.slice(0, Math.floor(line.length / 2))]);
    expect(half).toBeGreaterThan(0.4);
    expect(half).toBeLessThan(0.8);
    const elsewhere = moveDrawing(p, [HERE[0] + 0.02, HERE[1]]); // about 2 km east
    expect(traceLikeness(p.art, elsewhere.art)).toBe(0);
    expect(traceLikeness(p.art, [])).toBe(0);
  });
});

describe('moveDrawing', () => {
  it('moves the drawing to start at the first good reading, same size and direction', () => {
    const p = placeDrawing(presetShape('star'), HERE, 3000)!;
    const start: LngLat = [77.5952, 12.9711]; // about 85 m away
    const m = moveDrawing(p, start);
    expect(m.art[0][0][0]).toBeCloseTo(start[0], 9);
    expect(m.art[0][0][1]).toBeCloseTo(start[1], 9);
    expect(lengthOf(m.art)).toBeCloseTo(lengthOf(p.art), 0);
    const a = p.art[0];
    const b = m.art[0];
    expect(haversine(b[0], b[5])).toBeCloseTo(haversine(a[0], a[5]), 1);
    expect(m.tol).toBe(p.tol);
  });
});
