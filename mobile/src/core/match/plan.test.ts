import { describe, expect, it } from 'vitest';
import { challengeFor, scoreChallenge } from '../challenge';
import { makeFrame, polyLength, toLngLat, type LngLat, type XY } from '../geo';
import { flowerLines, orderStrokes, presetShape, type Stroke } from '../shapes';
import { buildGraph, nearestNodes, type Graph } from './graph';
import { matchShape, prepareShape } from './matcher';
import type { Way } from './osm';
import { planFromHome, planInOrder, type Leg } from './plan';
import { shortestPath } from './route';
import { Coverage, splitByGuide } from '../../record/guide';
import type { Fix } from '../../record/recorder';

const CENTER: LngLat = [77.5946, 12.9716];

function gridCity(size = 4000, spacing = 80): Way[] {
  const f = makeFrame(CENTER);
  const n = Math.floor(size / spacing) + 1;
  const half = ((n - 1) * spacing) / 2;
  const id = (i: number, j: number) => 1 + j * n + i;
  const at = (i: number, j: number): LngLat => toLngLat(f, [i * spacing - half, j * spacing - half]);
  const ways: Way[] = [];
  for (let j = 0; j < n; j++) ways.push({ id: ways.length + 1, tags: { highway: 'residential' }, nodes: Array.from({ length: n }, (_, i) => id(i, j)), coords: Array.from({ length: n }, (_, i) => at(i, j)) });
  for (let i = 0; i < n; i++) ways.push({ id: ways.length + 1, tags: { highway: 'residential' }, nodes: Array.from({ length: n }, (_, j) => id(i, j)), coords: Array.from({ length: n }, (_, j) => at(i, j)) });
  return ways;
}

/** Graph nodes along a polyline whose corners are street crossings (straight streets between them). */
function nodePath(g: Graph, corners: XY[]): number[] {
  const at = corners.map(([x, y]) => nearestNodes(g, x, y, 5, 1)[0]);
  const out = [at[0]];
  for (let c = 1; c < at.length; c++) out.push(...shortestPath(g, at[c - 1], at[c])!.slice(1));
  return out;
}

describe('drawing order', () => {
  it('walks the next stroke from its nearer end', () => {
    const a: Stroke = [[0.1, 0.1], [0.4, 0.1]];
    const b: Stroke = [[0.9, 0.1], [0.45, 0.1]];
    const out = orderStrokes([a, b]);
    expect(out[1][0]).toEqual([0.45, 0.1]);
  });

  it('starts a loop at its point nearest to the last stroke', () => {
    const a: Stroke = [[0.1, 0.5], [0.5, 0.5]];
    const loop: Stroke = [[0.9, 0.3], [0.9, 0.7], [0.6, 0.7], [0.6, 0.3], [0.9, 0.3]];
    const out = orderStrokes([a, loop]);
    const firstPoint = out[1][0];
    const lastPoint = out[1][out[1].length - 1];
    expect([firstPoint[0], firstPoint[1]]).toEqual([0.6, 0.7]);
    expect(lastPoint).toEqual(firstPoint);
  });

  it('makes flowers whose petals all start and end in the middle', () => {
    const petals = flowerLines(5);
    expect(petals).toHaveLength(5);
    for (const p of petals) {
      expect(p[0]).toEqual([0, 0]);
      expect(p[p.length - 1]).toEqual([0, 0]);
    }
    expect(presetShape('flower', 4)).toHaveLength(4);
  });

  it('joins strokes that touch into one line', () => {
    const heart = presetShape('heart')[0];
    const mid = Math.floor(heart.length / 2);
    const shape = prepareShape([heart.slice(0, mid + 1), heart.slice(mid)]);
    expect(shape?.lines).toHaveLength(1);
    expect(shape?.lines[0].closed).toBe(true);
  });

  it('keeps loops that touch apart (flower petals)', () => {
    const shape = prepareShape(presetShape('flower', 5));
    expect(shape?.lines).toHaveLength(5);
    expect(shape?.lines.every((l) => l.closed)).toBe(true);
  });
});

describe('flower from home', () => {
  it('puts the middle on the home and draws about one petal a day', () => {
    const routes = matchShape(
      { strokes: presetShape('flower', 5), mode: 'walk', targetM: 5 * 850, center: CENTER, plan: { dailyM: 1000, fromHome: true } },
      gridCity(),
    );
    const days = routes[0].days!;
    const over = days.filter((d) => d.totalM > 1100).length;
    console.log(`flower from home: ${days.length} days, ${days.map((d) => `${Math.round(d.artM)}/${Math.round(d.totalM)}`).join(' ')}; likeness ${routes[0].likeness.toFixed(2)}`);
    expect(days.length).toBeLessThanOrEqual(6);
    expect(over).toBeLessThanOrEqual(1);
  });
});

describe('separate strokes', () => {
  it('traces each stroke and joins them with pen-up links', () => {
    const twoSquares: Stroke[] = [
      [[0.1, 0.35], [0.4, 0.35], [0.4, 0.65], [0.1, 0.65], [0.1, 0.35]],
      [[0.6, 0.35], [0.9, 0.35], [0.9, 0.65], [0.6, 0.65], [0.6, 0.35]],
    ];
    const routes = matchShape({ strokes: twoSquares, mode: 'walk', targetM: 3000, center: CENTER }, gridCity());
    const r = routes[0];
    expect(r.art).toHaveLength(2);
    expect(r.links).toHaveLength(1);
    expect(r.likeness).toBeGreaterThan(0.8);
    expect(r.distanceM).toBeGreaterThan(r.artM);
    console.log(`two squares: likeness ${r.likeness.toFixed(3)}, art ${Math.round(r.artM)} m, total ${Math.round(r.distanceM)} m`);
  });
});

describe('days in walking order', () => {
  const straight = (x0: number, x1: number, y = 0): XY[] => [[x0, y], [x1, y]];

  it('cuts a long route into days of about the daily distance', () => {
    const days = planInOrder([{ pts: straight(0, 3500), pen: true }], 1000);
    expect(days.map((d) => Math.round(d.totalM))).toEqual([1000, 1000, 1000, 500]);
    expect(days[1].start).toEqual([1000, 0]);
    // a last bit shorter than a third of a day is added to the day before
    expect(planInOrder([{ pts: straight(0, 3200), pen: true }], 1000).map((d) => Math.round(d.totalM))).toEqual([1000, 1000, 1200]);
  });

  it('skips a pen-up link at the end of a day: the next day starts at the next stroke', () => {
    const legs: Leg[] = [
      { pts: straight(0, 1000), pen: true },
      { pts: [[1000, 0], [1000, 200]], pen: false },
      { pts: straight(1000, 2000, 200), pen: true },
    ];
    const days = planInOrder(legs, 1100);
    expect(days).toHaveLength(2);
    expect(days[0].lead).toHaveLength(0);
    expect(Math.round(days[0].artM)).toBe(1000);
    expect(days[1].start).toEqual([1000, 200]);
    expect(Math.round(days[1].artM)).toBe(1000);
  });
});

describe('days from home', () => {
  const g = buildGraph(gridCity(1920), 'walk', CENTER); // a street runs through the centre
  const home = nearestNodes(g, 0, 0, 5, 1)[0];

  it('turns a flower around home into one petal a day', () => {
    const petals = [
      [[0, 0], [240, 0], [240, 240], [0, 240], [0, 0]],
      [[0, 0], [0, 240], [-240, 240], [-240, 0], [0, 0]],
      [[0, 0], [-240, 0], [-240, -240], [0, -240], [0, 0]],
      [[0, 0], [0, -240], [240, -240], [240, 0], [0, 0]],
    ].map((c) => nodePath(g, c as XY[]));
    const days = planFromHome(g, petals, home, 1000, true);
    expect(days).toHaveLength(4);
    for (const d of days) {
      expect(Math.round(d.artM)).toBe(960);
      expect(d.totalM).toBeLessThanOrEqual(1000);
    }
  });

  it('splits a square around home into daily loops that fit the goal', () => {
    const square = nodePath(g, [[-240, -240], [240, -240], [240, 240], [-240, 240], [-240, -240]]);
    const days = planFromHome(g, [square], home, 1000, true);
    expect(days.reduce((s, d) => s + d.artM, 0)).toBeCloseTo(1920, 0);
    expect(days).toHaveLength(4);
    for (const d of days) {
      expect(d.totalM).toBeLessThanOrEqual(1000);
      // each day's walk starts and ends at home
      expect(d.lead[0][0]).toEqual([g.x[home], g.y[home]]);
      expect(d.lead[d.lead.length - 1].at(-1)).toEqual([g.x[home], g.y[home]]);
    }
  });

  it('lets a day run over rather than crawl when the shape is far from home', () => {
    // Corners 640 m from home: a 1 km round trip cannot reach them.
    const square = nodePath(g, [[-320, -320], [320, -320], [320, 320], [-320, 320], [-320, -320]]);
    const days = planFromHome(g, [square], home, 1000, true);
    expect(days.reduce((s, d) => s + d.artM, 0)).toBeCloseTo(2560, 0);
    expect(days.length).toBeLessThanOrEqual(9);
    for (const d of days) expect(d.totalM).toBeLessThanOrEqual(1350);
    console.log(`far square from home: ${days.length} days, ${days.map((d) => `${Math.round(d.artM)}/${Math.round(d.totalM)}`).join(' ')}`);
  });
});

describe('auto pen', () => {
  const f = makeFrame(CENTER);
  const fix = (x: number, y: number, i: number): Fix => {
    const [lng, lat] = toLngLat(f, [x, y]);
    return { t: i * 1000, lat, lng, acc: 5, pen: true };
  };
  const plannedLine = [[toLngLat(f, [0, 0]), toLngLat(f, [500, 0])]];

  it('draws where the walk follows the plan and not on the way there', () => {
    const walk: Fix[] = [];
    let i = 0;
    for (let y = -200; y < 0; y += 10) walk.push(fix(0, y, i++)); // from home to the start
    for (let x = 0; x <= 500; x += 10) walk.push(fix(x, 3, i++)); // along the line (3 m off)
    for (let y = 10; y <= 200; y += 10) walk.push(fix(500, y, i++)); // and away
    const split = splitByGuide(walk, plannedLine);
    expect(split.art).toHaveLength(1);
    expect(split.travel).toHaveLength(2);
    const cov = new Coverage(plannedLine);
    for (const w of walk) cov.add([w.lng, w.lat]);
    expect(cov.fraction).toBeGreaterThan(0.95);
  });

  it('counts only the part of the plan that was walked', () => {
    const cov = new Coverage(plannedLine);
    for (let x = 0; x <= 250; x += 10) {
      const p = fix(x, 0, 0);
      cov.add([p.lng, p.lat]);
    }
    expect(cov.fraction).toBeGreaterThan(0.5);
    expect(cov.fraction).toBeLessThan(0.62);
  });
});

describe('daily challenge', () => {
  it('gives everyone the same shape on a day and a new one the next day', () => {
    expect(challengeFor('2026-11-29').name).toBe(challengeFor('2026-11-29').name);
    expect(challengeFor('2026-11-29').name).not.toBe(challengeFor('2026-11-30').name);
  });

  it('scores a well-walked shape high and checks the rules', () => {
    const c = { id: 'test', name: 'Heart', strokes: presetShape('heart') };
    const f = makeFrame(CENTER);
    const target = c.strokes[0].map(([x, y]) => [x, -y] as XY);
    const k = 1600 / polyLength(target);
    const walked = [target.map(([x, y]) => toLngLat(f, [x * k, y * k]))];
    const r = scoreChallenge(c, walked);
    expect(r.counts).toBe(true);
    expect(r.score).toBeGreaterThan(800);
    const short = scoreChallenge(c, [target.map(([x, y]) => toLngLat(f, [x * 200, y * 200]))]);
    expect(short.counts).toBe(false);
  });
});
