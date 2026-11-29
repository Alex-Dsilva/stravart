import { useEffect, useState } from 'react';
import { CHALLENGE_RULES, challengeFor } from '../core/challenge';
import { listActivity, type Activity } from '../data/activity';
import type { Guide } from '../record/guide';
import { PlayIcon } from '../ui/icons';
import { ShapeThumb } from '../ui/thumbs';
import { localDay, shiftDay, streak } from '../util/days';
import { formatDistance, formatPercent } from '../util/format';

const time = (ms: number) => new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' }).format(ms);
const dayName = (day: string, style: 'short' | 'long') => {
  const [y, m, d] = day.split('-').map(Number);
  return new Intl.DateTimeFormat('en-IN', style === 'short' ? { weekday: 'narrow' } : { weekday: 'long', day: 'numeric', month: 'short' }).format(new Date(y, m - 1, d, 12));
};
/** Health counts walking and cycling, not driving. */
const healthy = (a: Activity) => a.mode !== 'car';

export function ScoresScreen({ version, onFollow }: { version: number; onFollow: (g: Guide) => void }) {
  const [acts, setActs] = useState<Activity[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    listActivity()
      .then(setActs)
      .catch(() => setFailed(true));
  }, [version]);

  const today = localDay();
  const ch = challengeFor(today);
  const all = acts ?? [];
  const attempts = all.filter((a) => a.kind === 'challenge' && a.challengeId === ch.id).sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const best = attempts.find((a) => a.counts);
  const bests = all
    .filter((a) => a.kind === 'challenge' && a.counts)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    .slice(0, 5);
  const followed = all.filter((a) => a.kind === 'route' || a.kind === 'goal').slice(0, 5);

  const week = Array.from({ length: 7 }, (_, i) => shiftDay(today, i - 6)).map((day) => ({
    day,
    km: all.filter((a) => a.day === day && healthy(a)).reduce((s, a) => s + a.walkedM, 0) / 1000,
  }));
  const active = new Set(all.filter((a) => healthy(a) && a.walkedM >= 200).map((a) => a.day));
  const weekKm = week.reduce((s, d) => s + d.km, 0);
  const inARow = streak(active, today);

  return (
    <div className="screen scroll">
      <header className="screen-head">
        <h1>Scores</h1>
      </header>
      {failed && <p className="error">Could not open the scores stored on this phone.</p>}

      <section className="panel">
        <h2 className="h-small">Today’s challenge</h2>
        <div className="row nowrap">
          <ShapeThumb strokes={ch.strokes} className="thumb small" />
          <div className="grow">
            <strong>{ch.name}</strong>
            <p className="muted small">
              Walk this shape anywhere, freehand, in one go: {CHALLENGE_RULES.minM / 1000}–{CHALLENGE_RULES.maxM / 1000} km, at least {CHALLENGE_RULES.minSpanM} m across. Up to 1000
              points for looking like it.
            </p>
          </div>
        </div>
        <div className="row between">
          <span className="small">{best ? `Your best today: ${best.score}` : 'No score today yet'}</span>
          <button
            className="btn primary"
            onClick={() => onFollow({ kind: 'challenge', title: `${ch.name} challenge`, mode: 'walk', challengeId: ch.id, name: ch.name, strokes: ch.strokes })}
          >
            <PlayIcon size={18} /> Start
          </button>
        </div>
      </section>

      <section className="panel">
        <h2 className="h-small">Today’s board</h2>
        {attempts.length === 0 ? (
          <p className="muted small">Your scores for today’s shape show here.</p>
        ) : (
          <ol className="board-list">
            {attempts.map((a, i) => (
              <li key={a.id}>
                <span className="rank">{i + 1}</span>
                <span className="grow">
                  You · {time(a.startedAt)}
                  {!a.counts && <span className="tag">not counted</span>}
                </span>
                <strong className="num">{a.score ?? 0}</strong>
              </li>
            ))}
          </ol>
        )}
        <p className="muted small">Only you for now. A shared board with other players comes with sign-in (planned next, on a free Supabase account).</p>
      </section>

      <section className="panel">
        <h2 className="h-small">Walked or cycled this week</h2>
        <div className="stats">
          <div>
            <span className="muted small">This week</span>
            <strong>{formatDistance(weekKm * 1000)}</strong>
          </div>
          <div>
            <span className="muted small">Active days</span>
            <strong>{week.filter((d) => active.has(d.day)).length} of 7</strong>
          </div>
          <div>
            <span className="muted small">In a row</span>
            <strong>
              {inARow} day{inARow === 1 ? '' : 's'}
            </strong>
          </div>
        </div>
        <WeekChart days={week} today={today} />
      </section>

      <section className="panel">
        <h2 className="h-small">Your best challenge scores</h2>
        {bests.length === 0 ? (
          <p className="muted small">Finish a daily challenge within the rules to get on this list.</p>
        ) : (
          <ol className="board-list">
            {bests.map((a, i) => (
              <li key={a.id}>
                <span className="rank">{i + 1}</span>
                <span className="grow">
                  {a.title} · {dayName(a.day, 'long')}
                </span>
                <strong className="num">{a.score}</strong>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="panel">
        <h2 className="h-small">Routes and goal days</h2>
        {followed.length === 0 ? (
          <p className="muted small">When you follow a route or walk a goal day, how much of it you drew shows here.</p>
        ) : (
          <ul className="board-list">
            {followed.map((a) => (
              <li key={a.id}>
                <span className="grow">
                  {a.title} · {dayName(a.day, 'long')}
                </span>
                <strong className="num">{formatPercent(a.coverage ?? 0)}</strong>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/** Rounded top of the axis: the first of these at or above the week's most. */
function niceTop(max: number): number {
  for (const t of [1, 2, 3, 5, 10, 15, 20, 30, 50, 100, 200]) if (max <= t) return t;
  return Math.ceil(max / 100) * 100;
}

const km1 = (v: number) => (v >= 10 ? v.toFixed(0) : v.toFixed(1));

/**
 * One series, so no legend: the section title says what it is. Columns grow from one baseline
 * with rounded tops; the biggest day carries its value, the others show it on tap or focus,
 * and all of them are in the table.
 */
function WeekChart({ days, today }: { days: { day: string; km: number }[]; today: string }) {
  const [focus, setFocus] = useState<number | null>(null);
  const max = Math.max(...days.map((d) => d.km));
  const top = niceTop(max);
  const peak = max > 0 ? days.findIndex((d) => d.km === max) : -1;
  return (
    <figure className="week-chart">
      <div className="wc-plot">
        <span className="wc-tick" style={{ bottom: '100%' }} aria-hidden>
          {top} km
        </span>
        <span className="wc-grid" style={{ bottom: '100%' }} aria-hidden />
        <span className="wc-grid base" style={{ bottom: 0 }} aria-hidden />
        {days.map((d, i) => (
          <button
            key={d.day}
            className={`wc-col ${focus === i ? 'on' : ''}`}
            aria-label={`${dayName(d.day, 'long')}: ${km1(d.km)} km`}
            onFocus={() => setFocus(i)}
            onBlur={() => setFocus(null)}
            onPointerEnter={() => setFocus(i)}
            onPointerLeave={() => setFocus(null)}
          >
            <span className="wc-bar" style={{ height: `${(d.km / top) * 100}%` }}>
              {i === peak && focus !== i && <span className="wc-cap">{km1(d.km)}</span>}
            </span>
            {focus === i && (
              <span className="wc-tip" role="status">
                <strong>{km1(d.km)} km</strong>
                <span>{dayName(d.day, 'long')}</span>
              </span>
            )}
          </button>
        ))}
      </div>
      <div className="wc-x" aria-hidden>
        {days.map((d) => (
          <span key={d.day} className={d.day === today ? 'today' : ''}>
            {d.day === today ? 'Today' : dayName(d.day, 'short')}
          </span>
        ))}
      </div>
      <details className="wc-table">
        <summary className="small">Show as a table</summary>
        <table className="small">
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col">km</th>
            </tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d.day}>
                <td>{dayName(d.day, 'long')}</td>
                <td className="num">{km1(d.km)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
