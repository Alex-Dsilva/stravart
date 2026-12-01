import { makeFrame, resampleBySpacing, toLngLat, toXY, type Frame, type LngLat, type XY } from '../core/geo';
import type { Mode } from '../core/match/osm';
import type { Stroke } from '../core/shapes';
import type { Fix } from './recorder';

/** What the Live screen is following, if anything. Free art has no guide. */
export type Guide =
  | { kind: 'route'; title: string; mode: Mode; art: LngLat[][]; lead: LngLat[][]; plannedM: number; likeness: number; shape?: string }
  | { kind: 'goal'; title: string; mode: Mode; art: LngLat[][]; lead: LngLat[][]; rest: LngLat[][]; start: LngLat; goalId: string; day: number }
  /**
   * Your own drawing walked from where you stand, with no street search (see trace.ts): the whole
   * walk is the art, checked against the drawing within `tol` metres. `anchored` once the drawing
   * has been moved to the first good GPS reading.
   */
  | { kind: 'trace'; title: string; mode: Mode; art: LngLat[][]; lead: LngLat[][]; plannedM: number; tol: number; shape?: string; anchored?: boolean }
  | { kind: 'challenge'; title: string; mode: 'walk'; challengeId: string; name: string; strokes: Stroke[] };

/** How close (metres) the walk must pass for a planned line to count as drawn. GPS is often 5–15 m off. */
export const GUIDE_TOL_M = 25;
const SPACING_M = 8;

/**
 * The last progress milestone (25, 50, 75 or 100 %) reached at `fraction` drawn, or 0.
 * "All drawn" counts from 98%: GPS rarely catches every metre.
 */
export function milestoneOf(fraction: number): number {
  if (fraction >= 0.98) return 100;
  return [75, 50, 25].find((m) => fraction >= m / 100) ?? 0;
}

/** A cheer for reaching a milestone; `what` is what is being drawn ("the route"). */
export function milestoneText(m: number, what: string): string {
  if (m >= 100) return `All of ${what} is drawn! Tap Finish to save it.`;
  if (m >= 75) return '75% drawn. Nearly there!';
  if (m >= 50) return `Halfway! 50% of ${what} is drawn.`;
  return `A quarter of ${what} is drawn. Keep going!`;
}

/**
 * Which parts of the planned lines have been walked, updated point by point.
 * The planned lines are cut into samples every 8 m; a sample is drawn once the walk
 * passes within the tolerance. A grid makes each new GPS point cheap to check.
 */
export class Coverage {
  private f: Frame;
  private samples: XY[] = [];
  private lineStart: number[] = [];
  private hit: Uint8Array;
  private grid = new Map<number, number[]>();
  private hits = 0;
  private last: XY | null = null;

  constructor(art: LngLat[][], private tol = GUIDE_TOL_M) {
    const all = art.flat();
    const c: LngLat = all.length ? [all.reduce((s, p) => s + p[0], 0) / all.length, all.reduce((s, p) => s + p[1], 0) / all.length] : [0, 0];
    this.f = makeFrame(c);
    for (const line of art) {
      if (line.length < 2) continue;
      this.lineStart.push(this.samples.length);
      this.samples.push(...resampleBySpacing(line.map((p) => toXY(this.f, p)), SPACING_M));
    }
    this.lineStart.push(this.samples.length);
    this.hit = new Uint8Array(this.samples.length);
    this.samples.forEach(([x, y], i) => {
      const k = this.key(Math.floor(x / tol), Math.floor(y / tol));
      const cell = this.grid.get(k);
      if (cell) cell.push(i);
      else this.grid.set(k, [i]);
    });
  }

  private key(cx: number, cy: number): number {
    return (cx + 50_000) * 100_000 + (cy + 50_000);
  }

  private mark(x: number, y: number): void {
    const cx = Math.floor(x / this.tol);
    const cy = Math.floor(y / this.tol);
    const t2 = this.tol * this.tol;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const i of this.grid.get(this.key(cx + dx, cy + dy)) ?? []) {
          if (!this.hit[i] && (this.samples[i][0] - x) ** 2 + (this.samples[i][1] - y) ** 2 <= t2) {
            this.hit[i] = 1;
            this.hits++;
          }
        }
      }
    }
  }

  /** Add the next walked point; the stretch from the previous one is filled in. */
  add(p: LngLat): void {
    const q = toXY(this.f, p);
    if (this.last) {
      const d = Math.hypot(q[0] - this.last[0], q[1] - this.last[1]);
      const steps = Math.ceil(d / (this.tol / 2));
      for (let s = 1; s < steps; s++) this.mark(this.last[0] + ((q[0] - this.last[0]) * s) / steps, this.last[1] + ((q[1] - this.last[1]) * s) / steps);
    }
    this.mark(q[0], q[1]);
    this.last = q;
  }

  /** Break the stretch (pen lifted or a gap): the next point is not joined to the last. */
  lift(): void {
    this.last = null;
  }

  /** Share of the planned lines drawn, 0–1. */
  get fraction(): number {
    return this.samples.length ? this.hits / this.samples.length : 0;
  }

  /** Is a point within the tolerance of the planned lines? */
  near(p: LngLat): boolean {
    const [x, y] = toXY(this.f, p);
    const cx = Math.floor(x / this.tol);
    const cy = Math.floor(y / this.tol);
    const t2 = this.tol * this.tol;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const i of this.grid.get(this.key(cx + dx, cy + dy)) ?? []) {
          if ((this.samples[i][0] - x) ** 2 + (this.samples[i][1] - y) ** 2 <= t2) return true;
        }
      }
    }
    return false;
  }

  /** The drawn parts of the planned lines, for the map. */
  doneLines(): LngLat[][] {
    const out: LngLat[][] = [];
    for (let l = 0; l + 1 < this.lineStart.length; l++) {
      let run: LngLat[] = [];
      for (let i = this.lineStart[l]; i < this.lineStart[l + 1]; i++) {
        if (this.hit[i]) run.push(toLngLat(this.f, this.samples[i]));
        else {
          if (run.length > 1) out.push(run);
          run = [];
        }
      }
      if (run.length > 1) out.push(run);
    }
    return out;
  }
}

/** Share of the planned lines that a finished walk covered. */
export function coverageOf(art: LngLat[][], fixes: Fix[], tol = GUIDE_TOL_M): number {
  const cov = new Coverage(art, tol);
  for (const f of fixes) cov.add([f.lng, f.lat]);
  return cov.fraction;
}

/**
 * Auto pen for guided walks: the walk is drawing (pen down) where it follows the planned
 * lines, and just getting about (pen up) elsewhere, e.g. from home to the start.
 */
export function splitByGuide(fixes: Fix[], art: LngLat[][], tol = GUIDE_TOL_M): { art: LngLat[][]; travel: LngLat[][] } {
  const cov = new Coverage(art, tol);
  const out = { art: [] as LngLat[][], travel: [] as LngLat[][] };
  let run: LngLat[] = [];
  let runNear: boolean | null = null;
  for (const f of fixes) {
    const p: LngLat = [f.lng, f.lat];
    const near = cov.near(p);
    if (runNear !== null && near !== runNear) {
      run.push(p); // share the turning point so the two parts join up
      if (run.length > 1) (runNear ? out.art : out.travel).push(run);
      run = [p];
    } else run.push(p);
    runNear = near;
  }
  if (run.length > 1 && runNear !== null) (runNear ? out.art : out.travel).push(run);
  return out;
}
