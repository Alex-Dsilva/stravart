import { describe, expect, it } from 'vitest';
import { haversine, makeFrame, simplify, thumbPath, toLngLat, toXY, transform, type XY } from './geo';
import { gpxFileName, toGpx } from './gpx';
import { likeness, lengthFactor, progressOrder, scoreWalk } from './score';
import { presetShape } from './shapes';
import { distanceTransform } from './match/raster';
import { sanitizeStyle } from '../map/style';
import type { StyleSpecification } from 'maplibre-gl';

describe('geo', () => {
  it('measures one degree of latitude as about 111.2 km', () => {
    expect(haversine([77.59, 12.0], [77.59, 13.0])).toBeCloseTo(111195, -2);
  });

  it('round-trips the local frame and keeps east-west distances true', () => {
    const f = makeFrame([77.5946, 12.9716]);
    const p: [number, number] = [77.61, 12.98];
    const back = toLngLat(f, toXY(f, p));
    expect(back[0]).toBeCloseTo(p[0], 9);
    expect(back[1]).toBeCloseTo(p[1], 9);
    const [x] = toXY(f, [77.6046, 12.9716]);
    expect(x).toBeCloseTo(haversine([77.5946, 12.9716], [77.6046, 12.9716]), -1);
  });

  it('simplifies a straight line to its ends', () => {
    const line: XY[] = Array.from({ length: 50 }, (_, i) => [i, 0]);
    expect(simplify(line, 0.5)).toEqual([[0, 0], [49, 0]]);
  });

  it('draws a thumbnail path', () => {
    expect(thumbPath([[[77.59, 12.97], [77.6, 12.98]]])).toMatch(/^M[\d.]+ [\d.]+L[\d.]+ [\d.]+$/);
  });
});

describe('gpx', () => {
  it('writes one segment per stroke, escapes the name and adds times', () => {
    const xml = toGpx('Tom & "Jerry"', [[[77.5, 12.9], [77.6, 13.0]], [[77.7, 13.1]]], {
      times: [[0, 1000], [2000]],
      type: 'walking',
      created: 0,
    });
    expect(xml).toContain('<name>Tom &amp; &quot;Jerry&quot;</name>');
    expect(xml.match(/<trkseg>/g)).toHaveLength(2);
    expect(xml.match(/<trkpt /g)).toHaveLength(3);
    expect(xml).toContain('<time>1970-01-01T00:00:01.000Z</time>');
    expect(xml).toContain('lat="12.9000000" lon="77.5000000"');
  });

  it('makes safe file names', () => {
    expect(gpxFileName('  My heart / walk  ')).toBe('My-heart-walk.gpx');
    expect(gpxFileName('***')).toBe('gps-art.gpx');
  });
});

const square: XY[] = [[0, 0], [400, 0], [400, 400], [0, 400], [0, 0]];
const heart = (): XY[] => presetShape('heart')[0].map(([x, y]) => [x, -y] as XY);

describe('score', () => {
  it('gives a shape against itself a likeness of 1', () => {
    expect(likeness(square, square)).toBeCloseTo(1, 5);
  });

  it('gives a far-away copy a likeness near 0', () => {
    expect(likeness(square, transform(square, 0, 1, 200, 200))).toBeLessThan(0.25);
  });

  it('only gives full length credit for 0.85–1.3× the shape', () => {
    expect(lengthFactor(1)).toBe(1);
    expect(lengthFactor(2.5)).toBe(0);
    expect(lengthFactor(1.65)).toBeCloseTo(0.5, 5);
  });

  it('sees steady progress along the shape', () => {
    expect(progressOrder(square, square, true)).toBeGreaterThan(0.95);
  });

  it('scores a good walk of a heart highly even when rotated, scaled and moved', () => {
    const target = heart();
    let seed = 7;
    const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 6;
    const walked = transform(target, 12, 900, 5000, -3000).map(([x, y]) => [x + noise(), y + noise()] as XY);
    const res = scoreWalk(target, walked, true);
    expect(res.score).toBeGreaterThan(800);
    expect(Math.abs(res.rotation - 12)).toBeLessThanOrEqual(5);
  });

  it('scores a scribble low', () => {
    let seed = 3;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const scribble: XY[] = Array.from({ length: 200 }, () => [rand() * 600, rand() * 600]);
    expect(scoreWalk(heart(), scribble, true).score).toBeLessThan(300);
  });
});

describe('distance transform', () => {
  it('matches brute force', () => {
    const w = 23;
    const h = 17;
    const mask = new Uint8Array(w * h);
    let seed = 11;
    for (let i = 0; i < mask.length; i++) mask[i] = (seed = (seed * 16807) % 2147483647) % 13 === 0 ? 1 : 0;
    const d = distanceTransform(mask, w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let best = Infinity;
        for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (mask[j * w + i]) best = Math.min(best, Math.hypot(i - x, j - y));
        expect(d[y * w + x]).toBeCloseTo(best, 4);
      }
    }
  });
});

describe('map style', () => {
  it('removes borders and country/state names but keeps city names', () => {
    const layer = (id: string, sourceLayer: string, filter?: unknown) =>
      ({ id, type: 'line', source: 'openmaptiles', 'source-layer': sourceLayer, filter }) as never;
    const style = {
      version: 8,
      sources: {},
      layers: [
        layer('boundary_2', 'boundary'),
        layer('boundary_disputed', 'boundary'),
        layer('label_country_1', 'place', ['all', ['==', ['get', 'class'], 'country']]),
        layer('label_state', 'place', ['==', ['get', 'class'], 'state']),
        layer('label_other', 'place', ['match', ['get', 'class'], ['country', 'state'], false, true]),
        layer('label_city', 'place', ['==', ['get', 'class'], 'city']),
        layer('road_primary', 'transportation'),
      ],
    } as unknown as StyleSpecification;
    expect(sanitizeStyle(style).layers.map((l) => l.id)).toEqual(['label_other', 'label_city', 'road_primary']);
  });
});
