import type { Activity } from '../data/activity';
import { daysBetween, localDay, shiftDay, streak } from '../util/days';

/**
 * A day counts towards the streak when you walked or cycled at least this far in one go.
 * Driving draws art but doesn't count: the streak is for health.
 */
export const STREAK_MIN_M = 200;

export const countsForStreak = (a: Pick<Activity, 'mode' | 'walkedM'>) => a.mode !== 'car' && a.walkedM >= STREAK_MIN_M;

/** Days (YYYY-MM-DD) that count, each with the start time of its first walk or ride that counted. */
export function activeDays(acts: Activity[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const a of acts) {
    if (!countsForStreak(a)) continue;
    const at = out.get(a.day);
    if (at === undefined || a.startedAt < at) out.set(a.day, a.startedAt);
  }
  return out;
}

/** The longest run of consecutive days in a set of days. */
export function longestRun(days: Iterable<string>): number {
  let best = 0;
  let run = 0;
  let prev = '';
  for (const d of [...days].sort()) {
    run = prev && daysBetween(prev, d) === 1 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  return best;
}

export interface StreakSummary {
  /** Days in a row up to today, or up to yesterday while today has nothing yet (the streak is still alive). */
  current: number;
  best: number;
  /** Today already counts. */
  today: boolean;
  /** The last 7 days, today last. */
  week: { day: string; active: boolean }[];
}

export function streakSummary(acts: Activity[], today = localDay()): StreakSummary {
  const active = new Set(activeDays(acts).keys());
  const current = streak(active, today);
  return {
    current,
    best: Math.max(current, longestRun(active)),
    today: active.has(today),
    week: Array.from({ length: 7 }, (_, i) => shiftDay(today, i - 6)).map((day) => ({ day, active: active.has(day) })),
  };
}
