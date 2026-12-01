import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { listActivity, type Activity } from '../data/activity';
import { idbGet, idbPut } from '../data/db';
import { localDay } from '../util/days';
import { STREAK_MIN_M, streakSummary } from './streak';

/**
 * The evening streak reminder: a notification at the chosen hour on days that don't count for
 * the streak yet. Everything is planned on the phone; nothing goes to a server.
 */

export interface ReminderSettings {
  on: boolean;
  hour: number; // local time, 24-hour clock
}

export const DEFAULT_REMINDER: ReminderSettings = { on: true, hour: 19 };
export const REMINDER_HOURS = [17, 18, 19, 20, 21];
/** Evenings planned ahead. Using the app tops them up, so someone who stops using it gets no more than this. */
export const REMINDER_DAYS = 3;
/** Opens the Live tab when the notification is tapped. */
export const OPEN_LIVE = 'live';

const ID_BASE = 7100; // ids ID_BASE … ID_BASE + 99 are ours
const KEY = 'reminder';
const CHANNEL = 'streak';
const ICON = 'ic_stat_streak';
const ICON_COLOR = '#d9480f'; // --badge-streak

export interface PlannedReminder {
  id: number;
  at: number; // epoch ms
  title: string;
  body: string;
}

/** What the notification says, given the streak still alive that evening. */
export function reminderText(streak: number): { title: string; body: string } {
  if (streak >= 2) {
    return { title: `Keep your ${streak}-day streak going`, body: `Walk or cycle ${STREAK_MIN_M} m or more before midnight to make it ${streak + 1} days in a row.` };
  }
  if (streak === 1) return { title: 'Make it 2 days in a row', body: `You were out yesterday. Walk or cycle ${STREAK_MIN_M} m or more before midnight.` };
  return { title: 'Time for a short walk?', body: `Walk or cycle ${STREAK_MIN_M} m or more today to start a streak.` };
}

/**
 * One reminder an evening for the next few days. None today once today counts or the hour has
 * passed. Each assumes no walk before it, so tomorrow's mentions the streak only when today
 * already counts; a walk re-plans them all. Pure.
 */
export function planReminders(acts: Activity[], now: number, s: ReminderSettings): PlannedReminder[] {
  if (!s.on) return [];
  const { current, today: done } = streakSummary(acts, localDay(now));
  const out: PlannedReminder[] = [];
  for (let k = 0; k < REMINDER_DAYS; k++) {
    const at = new Date(now);
    at.setDate(at.getDate() + k);
    at.setHours(s.hour, 0, 0, 0);
    if (at.getTime() <= now || (k === 0 && done)) continue;
    const alive = k === 0 || (k === 1 && done) ? current : 0;
    out.push({ id: ID_BASE + k, at: at.getTime(), ...reminderText(alive) });
  }
  return out;
}

export async function loadReminder(): Promise<ReminderSettings> {
  const s = await idbGet<ReminderSettings>('meta', KEY).catch(() => undefined);
  return s && typeof s.on === 'boolean' && typeof s.hour === 'number' ? s : DEFAULT_REMINDER;
}

export const saveReminder = (s: ReminderSettings) => idbPut('meta', s, KEY);

/** on: planned · off: turned off · blocked: notifications are off for the app · web: only the Android app reminds. */
export type ReminderState = 'on' | 'off' | 'blocked' | 'web' | 'error';

/**
 * Bring the planned notifications in line with the settings and the walks saved so far.
 * `ask`: may show Android's notification permission prompt (when the person turns the
 * reminder on). One at a time: start-up, coming back to the app and a save can overlap. Never throws.
 */
let queue: Promise<unknown> = Promise.resolve();
export function syncReminders(opts: { ask?: boolean } = {}): Promise<ReminderState> {
  const run = queue.then(() => sync(opts));
  queue = run.catch(() => undefined);
  return run.catch((err) => {
    console.warn('Could not plan the streak reminder', err);
    return 'error' as const;
  });
}

async function sync({ ask = false }: { ask?: boolean }): Promise<ReminderState> {
  if (!Capacitor.isNativePlatform()) return 'web';
  const settings = await loadReminder();
  let allowed = (await LocalNotifications.checkPermissions()).display === 'granted';
  if (settings.on && !allowed && ask) allowed = (await LocalNotifications.requestPermissions()).display === 'granted';

  const pending = await LocalNotifications.getPending();
  const ours = pending.notifications.filter((n) => n.id >= ID_BASE && n.id < ID_BASE + 100);
  if (ours.length) await LocalNotifications.cancel({ notifications: ours.map((n) => ({ id: n.id })) });
  if (!settings.on) return 'off';
  if (!allowed) return 'blocked';

  const plan = planReminders(await listActivity(), Date.now(), settings);
  if (plan.length === 0) return 'on';
  await LocalNotifications.createChannel({
    id: CHANNEL,
    name: 'Streak reminder',
    description: 'An evening reminder on days your walks don’t count for the streak yet',
    importance: 3,
  });
  // Exact timing only where Android already allows it (always before Android 12). Asking for it
  // would open the "Alarms & reminders" settings screen; a normal alarm may come a little late.
  const exact = await LocalNotifications.checkExactNotificationSetting()
    .then((r) => r.exact_alarm === 'granted')
    .catch(() => false);
  await LocalNotifications.schedule({
    notifications: plan.map((r) => ({
      id: r.id,
      title: r.title,
      body: r.body,
      schedule: { at: new Date(r.at), allowWhileIdle: true },
      channelId: CHANNEL,
      smallIcon: ICON,
      iconColor: ICON_COLOR,
      isExactNotification: exact,
      extra: { open: OPEN_LIVE },
    })),
  });
  return 'on';
}

/** Call `open` when a reminder is tapped. Returns a function that stops listening. */
export function onReminderTap(open: () => void): () => void {
  if (!Capacitor.isNativePlatform()) return () => {};
  let stopped = false;
  let remove: (() => void) | null = null;
  LocalNotifications.addListener('localNotificationActionPerformed', (a) => {
    if (a.notification.extra?.open === OPEN_LIVE) open();
  })
    .then((h) => {
      if (stopped) h.remove();
      else remove = () => void h.remove();
    })
    .catch(() => undefined);
  return () => {
    stopped = true;
    remove?.();
  };
}
