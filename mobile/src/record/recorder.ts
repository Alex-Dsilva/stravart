import { haversine, pathLengthM, type LngLat } from '../core/geo';
import type { Mode } from '../core/match/osm';
import { newId } from '../data/gallery';
import type { TrackSource, Update } from './sources';

/** One GPS reading. `pen` false = walking without drawing (pen up). */
export interface Fix {
  t: number;
  lat: number;
  lng: number;
  acc: number;
  pen: boolean;
  spd?: number;
  mock?: boolean;
}

export interface SessionInfo {
  sid: string;
  startedAt: number;
  pen: boolean;
  mode?: Mode; // how the person moves; missing in walks recorded before rides and drives existed
}

export const MAX_ACCURACY_M = 20; // weaker readings are not drawn

/**
 * Per way of moving: closer than `minStep` metres to the last point = standing still or
 * jitter; faster than `maxSpeed` m/s between points = a GPS jump.
 * TrackService.java has the same table for the distance in its notification.
 */
export const LIMITS: Record<Mode, { minStep: number; maxSpeed: number }> = {
  walk: { minStep: 3, maxSpeed: 12 },
  bike: { minStep: 4, maxSpeed: 25 },
  car: { minStep: 8, maxSpeed: 60 },
};

/**
 * The readings good enough to draw with: precise, actually moving, no impossible jumps.
 * Pure, so the drawing can be rebuilt from the raw readings at any time.
 */
export function acceptFixes(raw: Fix[], mode: Mode = 'walk'): Fix[] {
  const { minStep, maxSpeed } = LIMITS[mode];
  const out: Fix[] = [];
  for (const f of raw) {
    if (!(f.acc <= MAX_ACCURACY_M)) continue;
    const prev = out[out.length - 1];
    if (prev) {
      const d = haversine([prev.lng, prev.lat], [f.lng, f.lat]);
      const dt = (f.t - prev.t) / 1000;
      if (prev.pen === f.pen && d < minStep) continue;
      if (dt <= 0 || d / dt > maxSpeed) continue;
    }
    out.push(f);
  }
  return out;
}

/** Pen-down stretches as separate lines, with matching timestamps. */
export function segmentsOf(fixes: Fix[]): { segments: LngLat[][]; times: number[][] } {
  const segments: LngLat[][] = [];
  const times: number[][] = [];
  let open = false;
  for (const f of fixes) {
    if (!f.pen) {
      open = false;
      continue;
    }
    if (!open) {
      segments.push([]);
      times.push([]);
      open = true;
    }
    segments[segments.length - 1].push([f.lng, f.lat]);
    times[times.length - 1].push(f.t);
  }
  const keep = segments.map((s) => s.length > 1);
  return { segments: segments.filter((_, i) => keep[i]), times: times.filter((_, i) => keep[i]) };
}

export const artDistance = (segments: LngLat[][]) => segments.reduce((sum, s) => sum + pathLengthM(s), 0);

export function walkedDistance(fixes: Fix[]): number {
  let total = 0;
  for (let i = 1; i < fixes.length; i++) total += haversine([fixes[i - 1].lng, fixes[i - 1].lat], [fixes[i].lng, fixes[i].lat]);
  return total;
}

/** One walk being recorded: raw readings from a source (Android service or browser GPS). */
export class Recorder {
  readonly session: SessionInfo;
  readonly raw: Fix[];
  running = false;
  problem: string | null = null;
  private cache = { n: -1, fixes: [] as Fix[] };

  constructor(
    private source: TrackSource,
    session: SessionInfo | null,
    raw: Fix[],
    private onChange: () => void,
    mode: Mode = 'walk',
  ) {
    this.session = session ? { mode, ...session } : { sid: newId(), startedAt: Date.now(), pen: true, mode };
    this.raw = raw.slice();
  }

  get mode(): Mode {
    return this.session.mode ?? 'walk';
  }

  /** Readings good enough to draw with (recomputed only when new readings arrive). */
  get accepted(): Fix[] {
    if (this.cache.n !== this.raw.length) this.cache = { n: this.raw.length, fixes: acceptFixes(this.raw, this.mode) };
    return this.cache.fixes;
  }

  get last(): Fix | undefined {
    return this.raw[this.raw.length - 1];
  }

  async start(): Promise<void> {
    await this.source.start({ ...this.session }, this.raw.length, (u) => this.apply(u));
    this.running = true;
    this.problem = null;
    this.onChange();
  }

  private apply(u: Update): void {
    if (u.fixes?.length) this.raw.push(...u.fixes);
    if (u.pen !== undefined) this.session.pen = u.pen;
    if (u.running !== undefined) this.running = u.running;
    if (u.problem !== undefined) this.problem = u.problem;
    this.onChange();
  }

  setPen(pen: boolean): void {
    this.session.pen = pen;
    this.source.setPen(pen).catch((err) => console.warn('Could not change the pen', err));
    this.onChange();
  }

  /** Stop recording (the readings stay until saved or discarded). */
  async stop(): Promise<void> {
    await this.source.stop();
    this.running = false;
  }

  /** Stop showing updates here, e.g. when leaving the screen. A native recording keeps going. */
  detach(): void {
    this.source.detach();
  }

  discard(): Promise<void> {
    return this.source.discard(this.session.sid);
  }
}
