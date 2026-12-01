import { describe, expect, it } from 'vitest';
import type { Activity } from '../data/activity';
import type { ArtItem } from '../data/gallery';
import type { Goal, GoalDay } from '../data/goals';
import { BADGES, evaluate, GROUPS, nextStreakBadge, SHAPE_NAMES, type History } from './badges';
import { mergeEarned } from './store';
import { streakSummary } from './streak';

/** Local time on a day, so the tests pass in any time zone. */
const at = (day: string, hour = 8, min = 0) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d, hour, min).getTime();
};
let n = 0;
const act = (day: string, extra: Partial<Activity> = {}, hour = 8): Activity => ({
  id: `a${n++}`,
  kind: 'free',
  mode: 'walk',
  day,
  startedAt: at(day, hour),
  durationS: 1200,
  walkedM: 1500,
  drawnM: 1400,
  title: 'Walk',
  ...extra,
});
const history = (activities: Activity[], more: Partial<History> = {}): History => ({ activities, goals: [], art: [], ...more });
const earnedIds = (h: History, today = '2026-11-30') =>
  [...evaluate(h, today)]
    .filter(([, d]) => d.at !== undefined)
    .map(([id]) => id)
    .sort();

describe('streaks', () => {
  it('counts walks and rides of 200 m or more, not drives', () => {
    const s = streakSummary(
      [act('2026-11-28'), act('2026-11-29', { mode: 'bike', walkedM: 3000 }), act('2026-11-30', { mode: 'car', walkedM: 5000 }), act('2026-11-30', { walkedM: 150 })],
      '2026-11-30',
    );
    expect(s).toMatchObject({ current: 2, best: 2, today: false });
  });

  it('stays alive until the end of today, and a missed day breaks it', () => {
    const acts = [act('2026-11-26'), act('2026-11-27'), act('2026-11-29')];
    expect(streakSummary(acts, '2026-11-30')).toMatchObject({ current: 1, best: 2, today: false });
    expect(streakSummary(acts, '2026-12-01')).toMatchObject({ current: 0, best: 2 });
    expect(streakSummary([...acts, act('2026-11-30')], '2026-11-30')).toMatchObject({ current: 2, today: true });
  });

  it('shows the last seven days, today last', () => {
    const { week } = streakSummary([act('2026-11-24'), act('2026-11-30')], '2026-11-30');
    expect(week.map((d) => d.day)).toEqual(['2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30']);
    expect(week.map((d) => d.active)).toEqual([true, false, false, false, false, false, true]);
  });
});

describe('badges', () => {
  it('has unique ids, and every group has badges', () => {
    expect(new Set(BADGES.map((b) => b.id)).size).toBe(BADGES.length);
    for (const g of GROUPS) expect(BADGES.some((b) => b.group === g.id)).toBe(true);
    expect(SHAPE_NAMES).toHaveLength(12);
  });

  it('a first drive earns the first drawing, and nothing for health', () => {
    expect(earnedIds(history([act('2026-11-30', { mode: 'car', walkedM: 30000 })]))).toEqual(['first-art']);
  });

  it('three days in a row earn the 3-day badge, at the walk that made the third day count', () => {
    const third = act('2026-11-29', {}, 18);
    const d = evaluate(history([act('2026-11-27'), act('2026-11-28', { walkedM: 150 }, 6), act('2026-11-28', {}, 9), act('2026-11-29', { walkedM: 120 }, 7), third]), '2026-11-29');
    expect(d.get('streak-3')?.at).toBe(third.startedAt);
    expect(d.get('streak-7')?.at).toBeUndefined();
    expect(d.get('streak-7')?.progress).toEqual({ now: 3, of: 7, text: 'Now 3 days in a row' });
    expect(d.get('early')?.at).toBeUndefined(); // the early walks were too short
  });

  it('adds up distance within one calendar month, walking and cycling only', () => {
    const h = history([
      act('2026-10-31', { walkedM: 8000 }),
      act('2026-11-01', { walkedM: 4000 }),
      act('2026-11-10', { mode: 'car', walkedM: 30000 }),
      act('2026-11-15', { mode: 'bike', walkedM: 7000 }),
    ]);
    const d = evaluate(h, '2026-11-20');
    expect(d.get('month-10')?.at).toBe(at('2026-11-15'));
    expect(d.get('month-25')?.at).toBeUndefined();
    expect(d.get('month-25')?.progress).toEqual({ now: 11, of: 25, text: '11 km so far this month' });
  });

  it('daily challenges: the first one, the heart, a high score and the shapes walked', () => {
    const heart = act('2026-11-29', { kind: 'challenge', counts: true, shape: 'Heart', score: 810 });
    const d = evaluate(
      history([
        act('2026-11-28', { kind: 'challenge', counts: true, shape: 'Square', score: 640 }),
        act('2026-11-28', { kind: 'challenge', counts: false, shape: 'Star', score: 900 }, 10), // broke the rules: doesn't count
        heart,
      ]),
      '2026-11-30',
    );
    expect(d.get('challenge')?.at).toBe(at('2026-11-28'));
    expect(d.get('heart')?.at).toBe(heart.startedAt);
    expect(d.get('high-score')?.at).toBe(heart.startedAt);
    expect(d.get('all-shapes')).toMatchObject({ progress: { now: 2, of: 12 } });
    expect(d.get('all-shapes')?.shapes?.sort()).toEqual(['Heart', 'Square']);
  });

  it('an older challenge saved without its shape is named from the day’s shape', () => {
    // 2026-01-01 was the first day of the rotation: the Heart.
    expect(evaluate(history([act('2026-01-01', { kind: 'challenge', counts: true, challengeId: '2026-01-01', score: 500 })])).get('heart')?.at).toBe(at('2026-01-01'));
  });

  it('all 12 shapes, earned at the last new one', () => {
    const acts = SHAPE_NAMES.map((shape, i) => act(`2026-11-${String(i + 1).padStart(2, '0')}`, { kind: 'challenge', counts: true, shape, score: 500 }));
    expect(evaluate(history(acts)).get('all-shapes')?.at).toBe(acts[11].startedAt);
  });

  it('routes: followed, drawn whole, and a heart route', () => {
    const half = act('2026-11-27', { kind: 'route', coverage: 0.5, shape: 'Heart' });
    expect(earnedIds(history([half]))).toEqual(['first-art']);
    const d = evaluate(history([half, act('2026-11-28', { kind: 'route', coverage: 0.7, shape: 'Heart' }), act('2026-11-29', { kind: 'route', coverage: 0.99 })]));
    expect(d.get('route')?.at).toBe(at('2026-11-28'));
    expect(d.get('heart')?.at).toBe(at('2026-11-28'));
    expect(d.get('route-all')?.at).toBe(at('2026-11-29'));
  });

  it('a heart drawing walked from where you are earns the heart, not the route badges', () => {
    const d = evaluate(history([act('2026-11-28', { kind: 'trace', coverage: 0.5, shape: 'Heart' }), act('2026-11-29', { kind: 'trace', coverage: 0.99, shape: 'Heart' })]));
    expect(d.get('heart')?.at).toBe(at('2026-11-29'));
    expect(d.get('route')?.at).toBeUndefined();
    expect(d.get('route-all')?.at).toBeUndefined();
  });

  it('goals: a day done, a goal finished (a heart), and how close an open goal is', () => {
    const day = (k: number, done?: number): GoalDay => ({ n: k, art: [], lead: [], start: [0, 0], artM: 500, totalM: 800, ...(done ? { done: { at: done, coverage: 0.8, walkedM: 900, drawn: [] } } : {}) });
    const goal = (extra: Partial<Goal>): Goal => ({ id: 'g', name: 'Flower', createdAt: 0, mode: 'walk', dailyM: 1000, shape: [], likeness: 0.9, days: [], ...extra }) as Goal;
    const d = evaluate(
      history([], {
        goals: [
          goal({ id: 'heart', shapeName: 'Heart', days: [day(1, at('2026-11-20')), day(2, at('2026-11-21'))], finishedAt: at('2026-11-21', 9) }),
          goal({ days: [day(1, at('2026-11-25')), day(2, at('2026-11-26')), day(3), day(4), day(5)] }),
        ],
      }),
    );
    expect(d.get('goal-day')?.at).toBe(at('2026-11-20'));
    expect(d.get('goal-done')?.at).toBe(at('2026-11-21', 9));
    expect(d.get('heart')?.at).toBe(at('2026-11-21', 9));
    const open = evaluate(history([], { goals: [goal({ days: [day(1, at('2026-11-25')), day(2, at('2026-11-26')), day(3), day(4), day(5)] })] }));
    expect(open.get('goal-done')?.progress?.text).toBe('Flower: 2 of 5 days done');
  });

  it('a collage, an early walk and a long walk', () => {
    const collage = { id: 'c', kind: 'collage', name: 'Mine', createdAt: at('2026-11-30', 12), mode: 'walk', segments: [], distanceM: 0 } as ArtItem;
    const d = evaluate(
      history([act('2026-11-28', {}, 4), act('2026-11-29', {}, 7), act('2026-11-29', { walkedM: 5200 }, 6), act('2026-11-30', { mode: 'bike', walkedM: 20000 })], { art: [collage] }),
    );
    expect(d.get('collage')?.at).toBe(collage.createdAt);
    expect(d.get('early')?.at).toBe(at('2026-11-29', 6)); // not 4:00, not 7:00
    expect(d.get('long-walk')?.at).toBe(at('2026-11-29', 6)); // the ride doesn't count
    expect(evaluate(history([act('2026-11-28', { walkedM: 3200 })])).get('long-walk')?.progress?.text).toBe('Your longest walk: 3.2 km');
  });

  it('keeps badges once earned, and marks new ones as not seen yet', () => {
    const derived = evaluate(history([act('2026-11-27'), act('2026-11-28'), act('2026-11-29')]));
    const { next, added } = mergeEarned({ 'first-art': { at: 1, seen: true }, collage: { at: 2, seen: true } }, derived);
    expect(added).toEqual(['streak-3']);
    expect(next['first-art']).toEqual({ at: 1, seen: true }); // the stored date stays
    expect(next.collage).toEqual({ at: 2, seen: true }); // the collage was deleted since: the badge stays
    expect(next['streak-3']).toEqual({ at: at('2026-11-29'), seen: false });
  });

  it('the next streak badge to aim for', () => {
    const none = () => false;
    expect(nextStreakBadge(0, none)).toBe(3);
    expect(nextStreakBadge(3, (id) => id === 'streak-3')).toBe(7);
    expect(nextStreakBadge(5, (id) => id === 'streak-7')).toBe(30);
    expect(nextStreakBadge(120, none)).toBeUndefined();
  });
});
