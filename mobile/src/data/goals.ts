import type { LngLat } from '../core/geo';
import type { Mode } from '../core/match/osm';
import type { DayPlan } from '../core/match/plan';
import { localDay, streak } from '../util/days';
import { idbAll, idbDelete, idbGet, idbPut } from './db';

/**
 * A big shape finished over several days, a part each day, sized to a daily distance goal.
 * Everything stays on the phone (the home point too).
 */

/** Share of a day's line that must be walked for the day to count. */
export const DAY_DONE_AT = 0.6;

export interface DayResult {
  at: number;
  coverage: number; // share of the day's planned line walked
  walkedM: number;
  drawn: LngLat[][]; // the GPS line where it followed the plan
}

export interface GoalDay extends DayPlan {
  done?: DayResult;
}

export interface Goal {
  id: string;
  name: string;
  createdAt: number;
  mode: Mode;
  dailyM: number;
  home?: LngLat; // days start and end here
  shape: LngLat[][]; // the drawing as placed on the map
  shapeName?: string; // which of the app's shapes the drawing is, if it is one ("Heart")
  likeness: number;
  days: GoalDay[];
  finishedAt?: number;
  artId?: string; // gallery item made when finished
}

export const dayComplete = (d: GoalDay) => (d.done?.coverage ?? 0) >= DAY_DONE_AT;

export const nextDay = (g: Goal): GoalDay | undefined => g.days.find((d) => !dayComplete(d));

export function goalProgress(g: Goal) {
  const total = g.days.reduce((s, d) => s + d.artM, 0);
  const drawn = g.days.reduce((s, d) => s + d.artM * Math.min(1, d.done?.coverage ?? 0), 0);
  return {
    total,
    drawn,
    frac: total > 0 ? drawn / total : 0,
    daysDone: g.days.filter(dayComplete).length,
    walkedM: g.days.reduce((s, d) => s + (d.done?.walkedM ?? 0), 0),
  };
}

/** Days in a row (to today or yesterday) on which a day of this goal was completed. */
export const goalStreak = (g: Goal, today = localDay()) =>
  streak(new Set(g.days.filter(dayComplete).map((d) => localDay(d.done!.at))), today);

export const doneToday = (g: Goal, today = localDay()) => g.days.some((d) => dayComplete(d) && localDay(d.done!.at) === today);

export async function listGoals(): Promise<Goal[]> {
  const all = await idbAll<Goal>('goals');
  return all.sort((a, b) => Number(Boolean(a.finishedAt)) - Number(Boolean(b.finishedAt)) || b.createdAt - a.createdAt);
}

export const getGoal = (id: string) => idbGet<Goal>('goals', id);
export const saveGoal = (g: Goal) => idbPut('goals', g);
export const deleteGoal = async (id: string) => {
  await idbDelete('goals', id);
};

/** Store a walked day (the better of two attempts wins). Returns the updated goal. */
export async function recordDay(goalId: string, n: number, result: DayResult): Promise<Goal | null> {
  const g = await getGoal(goalId);
  const day = g?.days.find((d) => d.n === n);
  if (!g || !day) return null;
  if (!day.done || result.coverage >= day.done.coverage) day.done = result;
  if (!g.finishedAt && g.days.every(dayComplete)) g.finishedAt = Date.now();
  await saveGoal(g);
  return g;
}
