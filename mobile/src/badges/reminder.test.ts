import { describe, expect, it } from 'vitest';
import type { Mode } from '../core/match/osm';
import type { Activity } from '../data/activity';
import { DEFAULT_REMINDER, planReminders, REMINDER_DAYS, reminderText } from './reminder';

const at = (local: string) => new Date(local).getTime(); // no zone: local time
const act = (day: string, walkedM = 1000, mode: Mode = 'walk'): Activity => ({
  id: `${day}-${mode}-${walkedM}`,
  kind: 'free',
  mode,
  day,
  startedAt: at(`${day}T08:00:00`),
  durationS: 600,
  walkedM,
  drawnM: walkedM,
  title: 'Walk',
});
const when = (ms: number) => {
  const d = new Date(ms);
  return `${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
};

describe('planReminders', () => {
  it('nothing when the reminder is off', () => {
    expect(planReminders([], at('2026-12-02T10:00:00'), { on: false, hour: 19 })).toEqual([]);
  });

  it('one an evening for the next few days, at the hour', () => {
    const plan = planReminders([], at('2026-12-02T10:00:00'), DEFAULT_REMINDER);
    expect(plan).toHaveLength(REMINDER_DAYS);
    expect(plan.map((r) => when(r.at))).toEqual(['2 19:00', '3 19:00', '4 19:00']);
    expect(new Set(plan.map((r) => r.id)).size).toBe(plan.length);
    expect(plan[0].title).toBe('Time for a short walk?');
  });

  it('skips today once the hour has passed', () => {
    const plan = planReminders([], at('2026-12-02T19:30:00'), DEFAULT_REMINDER);
    expect(plan.map((r) => when(r.at))).toEqual(['3 19:00', '4 19:00']);
  });

  it('today not walked yet: tonight’s keeps the streak that runs to yesterday', () => {
    const acts = [act('2026-11-29'), act('2026-11-30'), act('2026-12-01')];
    const plan = planReminders(acts, at('2026-12-02T10:00:00'), { on: true, hour: 20 });
    expect(when(plan[0].at)).toBe('2 20:00');
    expect(plan[0].title).toBe('Keep your 3-day streak going');
    expect(plan[0].body).toContain('make it 4 days in a row');
    expect(plan[1].title).toBe('Time for a short walk?'); // the streak is gone by then unless you walk
  });

  it('today already counts: none tonight, tomorrow’s keeps the streak', () => {
    const acts = [act('2026-11-30'), act('2026-12-01'), act('2026-12-02', 300)];
    const plan = planReminders(acts, at('2026-12-02T10:00:00'), DEFAULT_REMINDER);
    expect(plan.map((r) => when(r.at))).toEqual(['3 19:00', '4 19:00']);
    expect(plan[0].title).toBe('Keep your 3-day streak going');
    expect(plan[1].title).toBe('Time for a short walk?');
  });

  it('a drive or a short stroll doesn’t count, so tonight’s still comes', () => {
    const acts = [act('2026-12-01'), act('2026-12-02', 9000, 'car'), act('2026-12-02', 150)];
    const plan = planReminders(acts, at('2026-12-02T10:00:00'), DEFAULT_REMINDER);
    expect(when(plan[0].at)).toBe('2 19:00');
    expect(plan[0].title).toBe('Make it 2 days in a row');
  });
});

describe('reminderText', () => {
  it('says what keeps the streak going', () => {
    expect(reminderText(0)).toEqual({ title: 'Time for a short walk?', body: 'Walk or cycle 200 m or more today to start a streak.' });
    expect(reminderText(1).title).toBe('Make it 2 days in a row');
    expect(reminderText(6)).toEqual({ title: 'Keep your 6-day streak going', body: 'Walk or cycle 200 m or more before midnight to make it 7 days in a row.' });
  });
});
