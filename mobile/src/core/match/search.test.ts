import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { presetShape } from '../shapes';
import { shaky } from '../testing/shaky';
import type { startMatch } from './client';
import type { MatchedRoute, MatchRequest, Stage } from './matcher';
import { CLEAN_AFTER_MS, findRoutes, type Handlers, type Outcome } from './search';

/** A stand-in for the background search that the test drives by hand. */
interface Run {
  req: MatchRequest;
  progress: (stage: Stage, frac: number, best?: number) => void;
  partial: (r: MatchedRoute[]) => void;
  resolve: (r: MatchedRoute[]) => void;
  cancelled: boolean;
}

function fakeSearches() {
  const runs: Run[] = [];
  const start: typeof startMatch = (req, onProgress, onPartial = () => {}) => {
    let resolve!: (r: MatchedRoute[]) => void;
    let reject!: (e: Error) => void;
    const result = new Promise<MatchedRoute[]>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    const run: Run = { req, progress: onProgress, partial: onPartial, resolve, cancelled: false };
    runs.push(run);
    return {
      result,
      cancel: () => {
        run.cancelled = true;
        reject(new DOMException('Cancelled', 'AbortError'));
      },
    };
  };
  return { runs, start };
}

const route = (likeness: number): MatchedRoute => ({ path: [], art: [], links: [], shape: [], distanceM: 4000, artM: 4000, likeness, rotation: 0 });

function recorder() {
  const outcomes: Outcome[] = [];
  const errors: string[] = [];
  let cleaning = 0;
  const on: Handlers = {
    progress: () => {},
    partial: () => {},
    cleaning: () => cleaning++,
    done: (o) => outcomes.push(o),
    error: (m) => errors.push(m),
  };
  return { on, outcomes, errors, cleanings: () => cleaning };
}

const shakyHeart = { strokes: [shaky(presetShape('heart')[0], 3)], mode: 'walk' as const, targetM: 4000, center: [77.5946, 12.9716] as [number, number] };
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe('searching with a cleaned-up drawing', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('leaves the drawing alone when an option reaches 91%', async () => {
    const { runs, start } = fakeSearches();
    const r = recorder();
    findRoutes(shakyHeart, r.on, { start });
    runs[0].progress('trace', 0.5, 0.93);
    await tick(10_000);
    runs[0].resolve([route(0.93)]);
    await tick(CLEAN_AFTER_MS);
    expect(runs).toHaveLength(1);
    expect(r.outcomes).toEqual([{ shown: { routes: [route(0.93)], cleaned: false }, other: undefined, pending: false }]);
  });

  it('tries a cleaned-up copy, on the same streets, as soon as the first pass falls short', async () => {
    const { runs, start } = fakeSearches();
    const r = recorder();
    findRoutes(shakyHeart, r.on, { start });
    runs[0].progress('trace', 1, 0.84);
    expect(runs).toHaveLength(1);
    runs[0].progress('deep', 0, 0.84); // nothing at 91%: the deeper search starts, and so does the copy
    expect(runs).toHaveLength(2);
    expect(r.cleanings()).toBe(1);
    expect(runs[1].req.area).toEqual(runs[0].req.area);
    expect(runs[1].req.strokes).not.toEqual(runs[0].req.strokes);
    // The copy is alike enough: show it at once and stop the first search.
    runs[1].resolve([route(0.93)]);
    await tick(0);
    expect(runs[0].cancelled).toBe(true);
    expect(r.outcomes.at(-1)?.shown).toEqual({ routes: [route(0.93)], cleaned: true });
    expect(r.outcomes.at(-1)?.pending).toBe(false);
  });

  it('tries the copy when the search ends short', async () => {
    const { runs, start } = fakeSearches();
    const r = recorder();
    findRoutes(shakyHeart, r.on, { start });
    runs[0].progress('trace', 1, 0.85);
    runs[0].resolve([route(0.85)]);
    await tick(0);
    expect(runs).toHaveLength(2);
    expect(r.outcomes).toEqual([{ shown: { routes: [route(0.85)], cleaned: false }, other: undefined, pending: true }]);
    runs[1].resolve([route(0.9)]);
    await tick(0);
    expect(r.outcomes.at(-1)).toEqual({ shown: { routes: [route(0.9)], cleaned: true }, other: { routes: [route(0.85)], cleaned: false }, pending: false });
  });

  it('tries the copy when the search is still in its first pass after 35 s', async () => {
    const { runs, start } = fakeSearches();
    const r = recorder();
    findRoutes(shakyHeart, r.on, { start });
    runs[0].progress('trace', 0.3);
    await tick(CLEAN_AFTER_MS - 1);
    expect(runs).toHaveLength(1);
    await tick(1);
    expect(runs).toHaveLength(2);
  });

  it('stops the copy when the drawing as drawn reaches 91% after all', async () => {
    const { runs, start } = fakeSearches();
    const r = recorder();
    findRoutes(shakyHeart, r.on, { start });
    runs[0].progress('deep', 0, 0.86);
    expect(runs).toHaveLength(2);
    runs[0].resolve([route(0.92)]);
    await tick(0);
    expect(runs[1].cancelled).toBe(true);
    expect(r.outcomes).toEqual([{ shown: { routes: [route(0.92)], cleaned: false }, other: undefined, pending: false }]);
  });

  it('shows the drawing’s routes while the copy is still searched, then the better set', async () => {
    const { runs, start } = fakeSearches();
    const r = recorder();
    findRoutes(shakyHeart, r.on, { start });
    runs[0].progress('deep', 0.3, 0.8);
    runs[0].resolve([route(0.84)]);
    await tick(0);
    expect(r.outcomes).toHaveLength(1);
    expect(r.outcomes[0]).toMatchObject({ shown: { cleaned: false }, pending: true });
    runs[1].resolve([route(0.89)]);
    await tick(0);
    expect(r.outcomes).toHaveLength(2);
    expect(r.outcomes[1]).toEqual({ shown: { routes: [route(0.89)], cleaned: true }, other: { routes: [route(0.84)], cleaned: false }, pending: false });
  });

  it('keeps the drawing as drawn when it does as well', async () => {
    const { runs, start } = fakeSearches();
    const r = recorder();
    findRoutes(shakyHeart, r.on, { start });
    runs[0].progress('deep', 0.3, 0.8);
    runs[1].resolve([route(0.82)]);
    runs[0].resolve([route(0.86)]);
    await tick(0);
    expect(r.outcomes.at(-1)).toMatchObject({ shown: { cleaned: false }, other: { cleaned: true }, pending: false });
  });

  it('waits for the streets before searching the copy', async () => {
    const { runs, start } = fakeSearches();
    const r = recorder();
    findRoutes(shakyHeart, r.on, { start });
    runs[0].progress('roads', 0);
    await tick(CLEAN_AFTER_MS + 5000);
    expect(runs).toHaveLength(1); // still downloading: a second search would download again
    runs[0].progress('search', 0.2);
    expect(runs).toHaveLength(2);
  });

  it('never searches again for a drawing that is already clean', async () => {
    const { runs, start } = fakeSearches();
    const r = recorder();
    findRoutes({ ...shakyHeart, strokes: presetShape('heart') }, r.on, { start });
    runs[0].progress('deep', 0.3, 0.8);
    runs[0].resolve([route(0.8)]);
    await tick(CLEAN_AFTER_MS + 1000);
    expect(runs).toHaveLength(1);
    expect(r.outcomes).toEqual([{ shown: { routes: [route(0.8)], cleaned: false }, other: undefined, pending: false }]);
  });

  it('does not search again once an option is alike enough', async () => {
    const { runs, start } = fakeSearches();
    const r = recorder();
    findRoutes(shakyHeart, r.on, { start });
    runs[0].partial([route(0.92)]);
    runs[0].progress('trace', 1, 0.92);
    await tick(CLEAN_AFTER_MS + 1000);
    expect(runs).toHaveLength(1);
  });

  it('stops on request and shows the best so far', async () => {
    const { runs, start } = fakeSearches();
    const r = recorder();
    const job = findRoutes(shakyHeart, r.on, { start });
    runs[0].progress('deep', 0.3, 0.8);
    runs[0].partial([route(0.8)]);
    job.takeSoFar();
    await tick(0);
    expect(runs.every((run) => run.cancelled)).toBe(true);
    expect(r.outcomes).toEqual([{ shown: { routes: [route(0.8)], cleaned: false }, other: undefined, pending: false }]);
    await tick(CLEAN_AFTER_MS);
    expect(r.outcomes).toHaveLength(1); // stopped searches stay stopped
  });
});
