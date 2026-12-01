import { useEffect, useState } from 'react';
import { loadReminder, REMINDER_HOURS, saveReminder, syncReminders, type ReminderSettings, type ReminderState } from '../badges/reminder';
import { STREAK_MIN_M } from '../badges/streak';
import { Track } from '../record/track-plugin';
import { BellIcon } from './icons';

const hourLabel = (h: number) => new Intl.DateTimeFormat('en-IN', { hour: 'numeric' }).format(new Date(2026, 0, 1, h));

/** The evening reminder setting, for the streak card: off or an hour, and whether Android lets it through. */
export function ReminderControl() {
  const [s, setS] = useState<ReminderSettings | null>(null);
  const [state, setState] = useState<ReminderState | null>(null);

  useEffect(() => {
    let alive = true;
    loadReminder().then((v) => alive && setS(v));
    syncReminders().then((v) => alive && setState(v));
    return () => {
      alive = false;
    };
  }, []);

  if (!s) return null;

  const change = async (value: string) => {
    const next: ReminderSettings = value === 'off' ? { ...s, on: false } : { on: true, hour: Number(value) };
    setS(next);
    await saveReminder(next).catch(() => undefined);
    setState(await syncReminders({ ask: next.on }));
  };

  return (
    <div className="reminder">
      <label className="row nowrap">
        <BellIcon size={18} />
        <span className="grow">Evening reminder</span>
        <select value={s.on ? String(s.hour) : 'off'} onChange={(e) => change(e.target.value)}>
          <option value="off">Off</option>
          {REMINDER_HOURS.map((h) => (
            <option key={h} value={h}>
              {hourLabel(h)}
            </option>
          ))}
        </select>
      </label>
      {s.on && state === 'blocked' ? (
        <p className="small">
          Notifications are off for this app.{' '}
          <button className="btn inline" onClick={() => void Track.openAppSettings().catch(() => undefined)}>
            Open settings
          </button>
        </p>
      ) : s.on ? (
        <p className="muted small">
          {state === 'web' ? 'Reminders come from the Android app.' : `Only on days you haven’t walked or cycled ${STREAK_MIN_M} m yet.`}
          {state === 'error' && ' Could not set it just now.'}
        </p>
      ) : null}
    </div>
  );
}
