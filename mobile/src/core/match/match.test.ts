import { describe, expect, it } from 'vitest';
import { makeFrame, toLngLat, type LngLat, type XY } from '../geo';
import { presetShape, type Stroke } from '../shapes';
import { buildGraph, nearestNodes, type Graph } from './graph';
import { matchShape } from './matcher';
import { parseOverpass, wayAccess, type Way } from './osm';
import { pruneLoops, traceShape } from './route';

const CENTER: LngLat = [77.5946, 12.9716]; // Bengaluru

/** Streets every `spacing` m over a `size` m square around CENTER. Node ids are shared at crossings. */
function gridCity(
  opts: { size?: number; spacing?: number; tags?: (dir: 'h' | 'v', index: number) => Record<string, string> } = {},
): Way[] {
  const size = opts.size ?? 4000;
  const spacing = opts.spacing ?? 80;
  const f = makeFrame(CENTER);
  const n = Math.floor(size / spacing) + 1;
  const half = ((n - 1) * spacing) / 2;
  const id = (i: number, j: number) => 1 + j * n + i;
  const at = (i: number, j: number): LngLat => toLngLat(f, [i * spacing - half, j * spacing - half]);
  const ways: Way[] = [];
  for (let j = 0; j < n; j++) {
    ways.push({
      id: ways.length + 1,
      tags: { highway: 'residential', ...opts.tags?.('h', j) },
      nodes: Array.from({ length: n }, (_, i) => id(i, j)),
      coords: Array.from({ length: n }, (_, i) => at(i, j)),
    });
  }
  for (let i = 0; i < n; i++) {
    ways.push({
      id: ways.length + 1,
      tags: { highway: 'residential', ...opts.tags?.('v', i) },
      nodes: Array.from({ length: n }, (_, j) => id(i, j)),
      coords: Array.from({ length: n }, (_, j) => at(i, j)),
    });
  }
  return ways;
}

function arcsAreValid(g: Graph, nodes: number[]): boolean {
  for (let k = 1; k < nodes.length; k++) {
    let ok = false;
    for (let e = g.first[nodes[k - 1]]; e < g.first[nodes[k - 1] + 1]; e++) if (g.to[e] === nodes[k]) ok = true;
    if (!ok) return false;
  }
  return true;
}

const squareStroke: Stroke[] = [[[0.2, 0.2], [0.8, 0.2], [0.8, 0.8], [0.2, 0.8], [0.2, 0.2]]];

describe('road access', () => {
  it('applies walking, cycling and driving rules', () => {
    expect(wayAccess({ highway: 'motorway' }, 'walk')).toBeNull();
    expect(wayAccess({ highway: 'residential', access: 'private' }, 'walk')).toBeNull();
    expect(wayAccess({ highway: 'residential', access: 'private', foot: 'yes' }, 'walk')).not.toBeNull();
    expect(wayAccess({ highway: 'footway' }, 'bike')).toBeNull();
    expect(wayAccess({ highway: 'footway', bicycle: 'yes' }, 'bike')).not.toBeNull();
    expect(wayAccess({ highway: 'steps' }, 'bike')).toBeNull();
    expect(wayAccess({ highway: 'footway' }, 'car')).toBeNull();
    expect(wayAccess({ highway: 'primary', oneway: 'yes' }, 'car')).toMatchObject({ fwd: true, back: false });
    expect(wayAccess({ highway: 'primary', oneway: '-1' }, 'car')).toMatchObject({ fwd: false, back: true });
    expect(wayAccess({ highway: 'primary', oneway: 'yes' }, 'walk')).toMatchObject({ fwd: true, back: true });
    expect(wayAccess({ highway: 'residential', junction: 'roundabout' }, 'car')).toMatchObject({ back: false });
    expect(wayAccess({ highway: 'residential', oneway: 'yes', 'oneway:bicycle': 'no' }, 'bike')).toMatchObject({ back: true });
    expect(wayAccess({ highway: 'motorway' }, 'car')).toMatchObject({ fwd: true, back: false });
  });

  it('parses Overpass output and drops broken ways', () => {
    const ways = parseOverpass({
      elements: [
        { type: 'way', id: 1, tags: { highway: 'residential', name: 'x' }, nodes: [1, 2], geometry: [{ lat: 1, lon: 2 }, { lat: 1.1, lon: 2.1 }] },
        { type: 'way', id: 2, tags: { highway: 'residential' }, nodes: [1, 2, 3], geometry: [{ lat: 1, lon: 2 }] },
        { type: 'node', id: 3 },
      ],
    });
    expect(ways).toHaveLength(1);
    expect(ways[0].tags).toEqual({ highway: 'residential' });
    expect(ways[0].coords[1]).toEqual([2.1, 1.1]);
  });
});

describe('road graph', () => {
  it('keeps only the largest connected part', () => {
    const f = makeFrame(CENTER);
    const far: Way = {
      id: 999,
      tags: { highway: 'residential' },
      nodes: [900001, 900002],
      coords: [toLngLat(f, [20000, 0]), toLngLat(f, [20100, 0])],
    };
    const g = buildGraph([...gridCity({ size: 800 }), far], 'walk', CENTER);
    expect(g.box.maxX).toBeLessThan(1000);
  });

  it('splits long segments so nodes are at most 40 m apart', () => {
    const g = buildGraph(gridCity({ size: 400, spacing: 100 }), 'walk', CENTER);
    for (let v = 0; v < g.n; v++) {
      for (let e = g.first[v]; e < g.first[v + 1]; e++) expect(g.len[e]).toBeLessThanOrEqual(40.0001);
    }
  });
});

describe('route tracing', () => {
  it('cuts spurs the drawing does not need, and keeps the ones it does', () => {
    const g = buildGraph(gridCity({ size: 400, spacing: 40 }), 'walk', CENTER);
    const at = (x: number, y: number) => nearestNodes(g, x, y, 1, 1)[0];
    const west = [-160, -120, -80, -40, 0].map((x) => at(x, 0));
    const spur = [40, 80, 120, 80, 40, 0].map((y) => at(0, y));
    const east = [40, 80, 120, 160].map((x) => at(x, 0));
    const path = [...west, ...spur, ...east];
    const straight: XY[] = [[-160, 0], [160, 0]];
    expect(pruneLoops(g, path, straight, 16)).toEqual([...west, ...east]);
    const letterT: XY[] = [[-160, 0], [0, 0], [0, 120], [0, 0], [160, 0]];
    expect(pruneLoops(g, path, letterT, 16)).toEqual(path);
  });

  it('follows one-way streets when driving', () => {
    const ways = gridCity({ tags: (_dir, i) => ({ oneway: i % 2 === 0 ? 'yes' : '-1' }) });
    const g = buildGraph(ways, 'car', CENTER);
    const placed: XY[] = [[-400, -400], [400, -400], [400, 400], [-400, 400], [-400, -400]];
    const trace = traceShape(g, placed, true);
    expect(trace).not.toBeNull();
    expect(arcsAreValid(g, trace!.nodes)).toBe(true);
    expect(trace!.length).toBeGreaterThan(3000);
  });
});

describe('matcher', () => {
  const city = gridCity();

  it('finds a near-perfect square in a grid city', () => {
    const t0 = performance.now();
    const routes = matchShape({ strokes: squareStroke, mode: 'walk', targetM: 2400, center: CENTER }, city);
    const ms = performance.now() - t0;
    expect(routes.length).toBeGreaterThan(0);
    expect(routes[0].likeness).toBeGreaterThan(0.9);
    expect(routes[0].distanceM).toBeGreaterThan(1500);
    expect(routes[0].distanceM).toBeLessThan(3200);
    console.log(`square: likeness ${routes[0].likeness.toFixed(3)}, ${Math.round(routes[0].distanceM)} m, ${Math.round(ms)} ms`);
  });

  it('finds a recognisable heart', () => {
    const t0 = performance.now();
    const routes = matchShape({ strokes: presetShape('heart'), mode: 'walk', targetM: 5000, center: CENTER }, city);
    const ms = performance.now() - t0;
    expect(routes[0].likeness).toBeGreaterThan(0.6);
    // closed shape → route ends where it started
    const p = routes[0].path;
    expect(p[0]).toEqual(p[p.length - 1]);
    console.log(`heart: likeness ${routes.map((r) => r.likeness.toFixed(3)).join(', ')}, ${Math.round(routes[0].distanceM)} m, ${Math.round(ms)} ms`);
  });

  it('refuses areas without roads', () => {
    expect(() => matchShape({ strokes: squareStroke, mode: 'walk', targetM: 2000, center: CENTER }, [])).toThrow(/Not enough roads/);
  });

  it('stops after the first pass when an option already looks alike enough', () => {
    const stages = new Set<string>();
    const routes = matchShape({ strokes: squareStroke, mode: 'walk', targetM: 2400, center: CENTER }, city, (stage) => stages.add(stage));
    expect(Math.max(...routes.map((r) => r.likeness))).toBeGreaterThanOrEqual(0.91);
    expect(stages.has('deep')).toBe(false);
  });

  it('searches deeper when no option is alike enough, sharing the best so far', () => {
    let deep = 0;
    let lastBest = 0;
    const partials: number[][] = [];
    const routes = matchShape(
      { strokes: presetShape('heart'), mode: 'walk', targetM: 3000, center: CENTER },
      city,
      (stage, _frac, best) => {
        if (stage !== 'deep') return;
        deep++;
        expect(best).toBeGreaterThanOrEqual(lastBest); // the best so far never gets worse
        lastBest = best ?? 0;
      },
      { goal: 1.01, maxTraces: 14, onPartial: (r) => partials.push(r.map((x) => x.likeness)) },
    );
    expect(deep).toBe(14 - 6); // every placement after the first six
    expect(partials.length).toBeGreaterThan(0);
    expect(routes.length).toBeGreaterThan(0);
    expect(routes.length).toBeLessThanOrEqual(3);
    // The final options are at least as good as any shared on the way.
    expect(Math.max(...routes.map((r) => r.likeness))).toBeGreaterThanOrEqual(Math.max(...partials.flat()) - 1e-9);
  });

  it('lists options that reach the goal first', () => {
    const routes = matchShape({ strokes: presetShape('heart'), mode: 'walk', targetM: 4000, center: CENTER }, city, undefined, { goal: 0.85, maxTraces: 20 });
    const reached = routes.map((r) => r.likeness >= 0.85);
    // once an option misses the goal, no later one reaches it
    expect(reached.indexOf(false) === -1 || !reached.slice(reached.indexOf(false)).includes(true)).toBe(true);
  });
});
