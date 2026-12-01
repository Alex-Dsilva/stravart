import { challengeFor, shapeLibrary } from '../core/challenge';
import type { Activity } from '../data/activity';
import type { ArtItem } from '../data/gallery';
import { DAY_DONE_AT, dayComplete, type Goal } from '../data/goals';
import { daysBetween, localDay } from '../util/days';
import { formatDistance, formatPercent } from '../util/format';
import { activeDays, STREAK_MIN_M, streakSummary } from './streak';

/**
 * Badges, worked out from what is already saved on the phone: the log of recordings, the goals
 * and the gallery. Nothing extra is tracked. Once earned, a badge is kept (store.ts), even if
 * the art that earned it is deleted later.
 */

export type BadgeGroup = 'streak' | 'month' | 'challenge' | 'milestone';
export type BadgeIcon = 'star' | 'heart' | 'shapes' | 'pencil' | 'route' | 'check' | 'walk' | 'calendar' | 'flag' | 'sunrise' | 'scissors';

export interface BadgeDef {
  id: string;
  group: BadgeGroup;
  name: string; // "7 days in a row"
  short: string; // under the medallion: "7 days"
  how: string; // how to earn it
  mark?: string; // a number on the medallion ("7")…
  icon?: BadgeIcon; // …or an icon
}

export const GROUPS: { id: BadgeGroup; title: string }[] = [
  { id: 'streak', title: 'Days in a row' },
  { id: 'month', title: 'Distance in one month' },
  { id: 'challenge', title: 'Daily challenge' },
  { id: 'milestone', title: 'Milestones' },
];

export const STREAK_DAYS = [3, 7, 30, 100];
const MONTH_KM = [10, 25, 50, 100];
const HIGH_SCORE = 800;
const LONG_WALK_M = 5000;
const WHOLE_ROUTE = 0.98; // as the "all drawn" cheer: GPS rarely catches every metre
const EARLY_HOURS = [5, 7]; // a start from 5:00 to 6:59 in the morning
/** The daily challenge shapes, all of which earn a badge. */
export const SHAPE_NAMES = shapeLibrary().map((s) => s.name);

export const BADGES: BadgeDef[] = [
  ...STREAK_DAYS.map(
    (n): BadgeDef => ({
      id: `streak-${n}`,
      group: 'streak',
      name: `${n} days in a row`,
      short: `${n} days`,
      how: `Walk or cycle on ${n} days in a row. Any walk or ride of ${STREAK_MIN_M} m or more counts for the day.`,
      mark: String(n),
    }),
  ),
  ...MONTH_KM.map(
    (n): BadgeDef => ({
      id: `month-${n}`,
      group: 'month',
      name: `${n} km in a month`,
      short: `${n} km`,
      how: `Walk or cycle ${n} km in all within one calendar month.`,
      mark: String(n),
    }),
  ),
  { id: 'challenge', group: 'challenge', name: 'First challenge', short: 'First challenge', how: 'Walk a daily challenge shape within the rules.', icon: 'star' },
  {
    id: 'heart',
    group: 'challenge',
    name: 'First heart',
    short: 'First heart',
    how: 'Walk a heart: the Heart daily challenge, or a heart you drew, as a route or from where you are (draw at least 60% of it).',
    icon: 'heart',
  },
  { id: 'high-score', group: 'challenge', name: `${HIGH_SCORE} points`, short: `${HIGH_SCORE} points`, how: `Score ${HIGH_SCORE} or more in a daily challenge.`, mark: String(HIGH_SCORE) },
  {
    id: 'all-shapes',
    group: 'challenge',
    name: `All ${SHAPE_NAMES.length} shapes`,
    short: `All ${SHAPE_NAMES.length} shapes`,
    how: `Walk every daily challenge shape within the rules. There are ${SHAPE_NAMES.length}, and a different one comes up each day.`,
    icon: 'shapes',
  },
  { id: 'first-art', group: 'milestone', name: 'First drawing', short: 'First drawing', how: 'Save your first walk, ride or drive.', icon: 'pencil' },
  { id: 'route', group: 'milestone', name: 'First route', short: 'First route', how: 'Follow a route you found and draw at least 60% of it.', icon: 'route' },
  { id: 'route-all', group: 'milestone', name: 'Whole route', short: 'Whole route', how: `Draw a whole route: ${formatPercent(WHOLE_ROUTE)} or more of it.`, icon: 'check' },
  { id: 'long-walk', group: 'milestone', name: '5 km walk', short: '5 km walk', how: `Walk ${LONG_WALK_M / 1000} km or more in one go.`, icon: 'walk' },
  { id: 'goal-day', group: 'milestone', name: 'First goal day', short: 'First goal day', how: 'Finish a day of a goal: draw at least 60% of the day’s part.', icon: 'calendar' },
  { id: 'goal-done', group: 'milestone', name: 'Goal finished', short: 'Goal finished', how: 'Finish every day of a goal.', icon: 'flag' },
  { id: 'early', group: 'milestone', name: 'Early bird', short: 'Early bird', how: 'Start a walk or ride between 5 and 7 in the morning.', icon: 'sunrise' },
  { id: 'collage', group: 'milestone', name: 'Collage', short: 'Collage', how: 'Make a collage from parts of your walks.', icon: 'scissors' },
];

export interface Progress {
  now: number;
  of: number;
  text: string; // "Now 2 days in a row", "12.3 km this month"
}

export interface Derived {
  at?: number; // when it was earned
  progress?: Progress; // how far along, while not earned
  shapes?: string[]; // the challenge shapes walked so far (all-shapes)
}

export interface History {
  activities: Activity[];
  goals: Goal[];
  art: ArtItem[];
}

/** Which app shape a recording was: saved with it, or (older challenges) the day's challenge shape. */
const shapeOf = (a: Activity) => a.shape ?? (a.kind === 'challenge' && a.challengeId ? challengeFor(a.challengeId).name : undefined);

/** Every badge: when it was earned (the first time the history met it), or how far along it is. */
export function evaluate({ activities, goals, art }: History, today = localDay()): Map<string, Derived> {
  const out = new Map<string, Derived>(BADGES.map((b) => [b.id, {}]));
  const earn = (id: string, at: number) => {
    const d = out.get(id)!;
    if (d.at === undefined || at < d.at) d.at = at;
  };
  const acts = [...activities].sort((a, b) => a.startedAt - b.startedAt);

  let longest = 0;
  let bestRoute = 0;
  let bestScore = 0;
  const shapes = new Set<string>();
  const monthM = new Map<string, number>();
  for (const a of acts) {
    earn('first-art', a.startedAt);
    if (a.mode !== 'car') {
      const month = a.day.slice(0, 7);
      const total = (monthM.get(month) ?? 0) + a.walkedM;
      monthM.set(month, total);
      for (const km of MONTH_KM) if (total >= km * 1000) earn(`month-${km}`, a.startedAt);
      const hour = new Date(a.startedAt).getHours();
      if (a.walkedM >= STREAK_MIN_M && hour >= EARLY_HOURS[0] && hour < EARLY_HOURS[1]) earn('early', a.startedAt);
    }
    if (a.mode === 'walk') {
      longest = Math.max(longest, a.walkedM);
      if (a.walkedM >= LONG_WALK_M) earn('long-walk', a.startedAt);
    }
    const cov = a.coverage ?? 0;
    const shape = shapeOf(a);
    if (a.kind === 'route') {
      bestRoute = Math.max(bestRoute, cov);
      if (cov >= DAY_DONE_AT) earn('route', a.startedAt);
      if (cov >= WHOLE_ROUTE) earn('route-all', a.startedAt);
      if (cov >= DAY_DONE_AT && shape === 'Heart') earn('heart', a.startedAt);
    }
    if (a.kind === 'trace' && cov >= DAY_DONE_AT && shape === 'Heart') earn('heart', a.startedAt);
    if (a.kind === 'goal' && cov >= DAY_DONE_AT) earn('goal-day', a.startedAt);
    if (a.kind === 'challenge' && a.counts) {
      earn('challenge', a.startedAt);
      bestScore = Math.max(bestScore, a.score ?? 0);
      if ((a.score ?? 0) >= HIGH_SCORE) earn('high-score', a.startedAt);
      if (shape) shapes.add(shape);
      if (shape === 'Heart') earn('heart', a.startedAt);
      if (SHAPE_NAMES.every((n) => shapes.has(n))) earn('all-shapes', a.startedAt);
    }
  }

  // Streaks: earned on the day the run reached the length, at the walk or ride that made that day count.
  const firsts = activeDays(acts);
  let run = 0;
  let prev = '';
  for (const day of [...firsts.keys()].sort()) {
    run = prev && daysBetween(prev, day) === 1 ? run + 1 : 1;
    prev = day;
    for (const n of STREAK_DAYS) if (run >= n) earn(`streak-${n}`, firsts.get(day)!);
  }

  for (const g of goals) {
    for (const d of g.days) if (d.done && dayComplete(d)) earn('goal-day', d.done.at);
    if (g.finishedAt) {
      earn('goal-done', g.finishedAt);
      if (g.shapeName === 'Heart') earn('heart', g.finishedAt);
    }
  }
  for (const it of art) {
    if (it.kind === 'collage') earn('collage', it.createdAt);
    if (it.kind === 'goal') earn('goal-done', it.createdAt);
  }

  // How far along the ones not earned yet are.
  const progress = (id: string, now: number, of: number, text: string) => {
    const d = out.get(id)!;
    if (d.at === undefined && now > 0) d.progress = { now, of, text };
  };
  const s = streakSummary(acts, today);
  for (const n of STREAK_DAYS) progress(`streak-${n}`, s.current, n, `Now ${s.current} day${s.current === 1 ? '' : 's'} in a row`);
  const thisMonth = monthM.get(today.slice(0, 7)) ?? 0;
  for (const km of MONTH_KM) progress(`month-${km}`, thisMonth / 1000, km, `${formatDistance(thisMonth)} so far this month`);
  progress('high-score', bestScore, HIGH_SCORE, `Your best so far: ${bestScore}`);
  progress('all-shapes', shapes.size, SHAPE_NAMES.length, `${shapes.size} of ${SHAPE_NAMES.length} shapes walked`);
  out.get('all-shapes')!.shapes = [...shapes];
  progress('route-all', bestRoute, WHOLE_ROUTE, `Your best so far: ${formatPercent(bestRoute)} of a route`);
  progress('long-walk', longest, LONG_WALK_M, `Your longest walk: ${formatDistance(longest)}`);
  const closest = goals
    .filter((g) => !g.finishedAt && g.days.length > 0)
    .map((g) => ({ g, done: g.days.filter(dayComplete).length }))
    .sort((a, b) => b.done / b.g.days.length - a.done / a.g.days.length)[0];
  if (closest) progress('goal-done', closest.done, closest.g.days.length, `${closest.g.name}: ${closest.done} of ${closest.g.days.length} days done`);
  return out;
}

/** The next streak badge not earned yet above `current` days, if any. */
export function nextStreakBadge(current: number, earned: (id: string) => boolean): number | undefined {
  return STREAK_DAYS.find((n) => n > current && !earned(`streak-${n}`));
}
