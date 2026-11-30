import { describe, expect, it } from 'vitest';
import type { LngLat } from '../core/geo';
import type { ArtItem } from '../data/gallery';
import type { Goal } from '../data/goals';
import { contentForArt, contentForGoalDay, fileNameFor } from './content';
import { boxProjector, CARD_SIZE, layout, wrap, type Background, type Format } from './draw';

const square: LngLat[] = [
  [77.59, 12.97],
  [77.6, 12.97],
  [77.6, 12.98],
  [77.59, 12.98],
  [77.59, 12.97],
];
const walk = (extra: Partial<ArtItem> = {}): ArtItem => ({
  id: '1',
  kind: 'walk',
  name: 'Morning heart',
  createdAt: Date.UTC(2026, 10, 30, 6),
  mode: 'walk',
  segments: [square],
  distanceM: 3200,
  walkedM: 3900,
  durationS: 2700,
  ...extra,
});

describe('what a share card says', () => {
  it('a free walk: distance drawn, time, and how far you moved', () => {
    const c = contentForArt(walk());
    expect(c.title).toBe('Morning heart');
    expect(c.subtitle).toMatch(/^Walked · 30 Nov 2026$/);
    expect(c.stats.map((s) => s.label)).toEqual(['Drawn', 'Time', 'Moved']);
    expect(c.stats[0].value).toBe('3.2 km');
    expect(c.caption).toBe('Drew this with my walk.');
    expect(c.mappable).toBe(true);
  });

  it('a followed route: how much of it was drawn', () => {
    const c = contentForArt(walk({ coverage: 0.86, links: [square] }));
    expect(c.stats[0]).toEqual({ label: 'Drawn', value: '86%' });
    expect(c.caption).toBe('Walked 86% of my shape.');
    expect(c.dashed).toHaveLength(1);
  });

  it('the daily challenge: the score first', () => {
    const c = contentForArt(walk({ score: 812, likeness: 0.81 }));
    expect(c.stats.map((s) => `${s.label} ${s.value}`)).toEqual(['Score 812', 'Likeness 81%', 'Distance 3.2 km']);
    expect(c.caption).toContain('812 points');
  });

  it('a ride says cycled, a collage has no map', () => {
    expect(contentForArt(walk({ mode: 'bike' })).subtitle).toMatch(/^Cycled/);
    expect(contentForArt(walk({ kind: 'collage' })).mappable).toBe(false);
  });

  it('a goal day: today’s share and the days done', () => {
    const goal = {
      id: 'g',
      name: 'Flower',
      createdAt: 0,
      mode: 'walk',
      dailyM: 1000,
      shape: [square],
      likeness: 0.8,
      days: [
        { n: 1, art: [square], lead: [], start: square[0], artM: 600, totalM: 900, done: { at: Date.UTC(2026, 10, 29), coverage: 1, walkedM: 950, drawn: [square] } },
        { n: 2, art: [square], lead: [], start: square[0], artM: 600, totalM: 900 },
      ],
    } as Goal;
    const c = contentForGoalDay(goal, goal.days[0]);
    expect(c.subtitle).toMatch(/^Day 1 of 2/);
    expect(c.caption).toBe('Day 1 done. One part closer.');
    expect(c.stats.find((s) => s.label === 'Days done')?.value).toBe('1/2');
    expect(c.faint).toHaveLength(2);
  });

  it('names the picture after the art', () => {
    expect(fileNameFor('Heart walk!')).toBe('heart-walk.jpg');
    expect(fileNameFor('☆☆')).toBe('gps-art.jpg');
  });
});

describe('card layout', () => {
  const inside = (b: { x: number; y: number; w: number; h: number }, w: number, h: number) => b.x >= 0 && b.y >= 0 && b.x + b.w <= w && b.y + b.h <= h;

  it('keeps everything on the card, the words below the art', () => {
    for (const format of ['square', 'story'] as Format[]) {
      for (const bg of ['art', 'photo', 'map'] as Background[]) {
        const L = layout(format, bg);
        const { w, h } = CARD_SIZE[format];
        expect([L.w, L.h]).toEqual([w, h]);
        if (L.art) expect(inside(L.art, w, h)).toBe(true);
        if (L.sticker) expect(inside(L.sticker, w, h)).toBe(true);
        expect(L.statLabel).toBeLessThan(h);
        expect(L.title).toBeLessThan(L.statValue);
        if (L.art) expect(L.art.y + L.art.h).toBeLessThan(L.caption);
        if (L.sticker) expect(L.sticker.y + L.sticker.h).toBeLessThan(L.title - L.size.title);
      }
    }
  });

  it('fits the art into its box without stretching it', () => {
    const box = { x: 100, y: 200, w: 800, h: 400 };
    const at = boxProjector([[square]], box, 20)!;
    const pts = square.map(at);
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const width = Math.max(...xs) - Math.min(...xs);
    const height = Math.max(...ys) - Math.min(...ys);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(box.x + 20 - 1e-6);
    expect(Math.max(...ys)).toBeLessThanOrEqual(box.y + box.h - 20 + 1e-6);
    // a square on the ground stays (nearly) square on the card: 0.01° of longitude is shorter than of latitude
    expect(width / height).toBeCloseTo(Math.cos((12.975 * Math.PI) / 180), 2);
    // north is up
    expect(at([77.59, 12.98])[1]).toBeLessThan(at([77.59, 12.97])[1]);
  });

  it('wraps words onto lines that fit, the last one taking the rest', () => {
    const ctx = { measureText: (s: string) => ({ width: s.length * 10 }) as TextMetrics };
    expect(wrap(ctx, 'one two three four five', 100, 2)).toEqual(['one two', 'three four five']);
    expect(wrap(ctx, 'short', 100, 2)).toEqual(['short']);
    expect(wrap(ctx, 'one two three', 100, 1)).toEqual(['one two three']);
  });
});
