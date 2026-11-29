import { useEffect, useState } from 'react';
import { dayComplete, deleteGoal, doneToday, goalProgress, goalStreak, listGoals, nextDay, type Goal, type GoalDay } from '../data/goals';
import { fitTo, line, MapBox, multiLine, point, setDots, setLines, useMap } from '../map/MapView';
import type { Guide } from '../record/guide';
import { ConfirmDialog } from '../ui/Dialog';
import { BackIcon, CheckIcon, PlayIcon, PlusIcon, TrashIcon } from '../ui/icons';
import { MapThumb } from '../ui/thumbs';
import { formatDistance, formatPercent } from '../util/format';

const COLORS = { plan: '#d6336c', link: '#7b8494', home: '#2563eb', start: '#1a9e5b' };

export function guideForDay(g: Goal, d: GoalDay): Guide {
  return {
    kind: 'goal',
    title: g.name,
    mode: g.mode,
    art: d.art,
    lead: d.lead,
    rest: g.days.filter((x) => x.n !== d.n).flatMap((x) => x.art),
    start: d.start,
    goalId: g.id,
    day: d.n,
  };
}

export function GoalsScreen({ version, onFollow, onPlan, onChanged }: { version: number; onFollow: (g: Guide) => void; onPlan: () => void; onChanged: () => void }) {
  const [goals, setGoals] = useState<Goal[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const reload = () =>
    listGoals()
      .then(setGoals)
      .catch(() => setFailed(true));
  useEffect(() => {
    reload();
  }, [version]);

  const open = goals?.find((g) => g.id === openId);
  if (open) {
    return (
      <GoalDetail
        goal={open}
        onClose={() => setOpenId(null)}
        onFollow={onFollow}
        onDeleted={() => {
          setOpenId(null);
          reload();
          onChanged();
        }}
      />
    );
  }

  return (
    <div className="screen scroll">
      <header className="screen-head row between">
        <h1>Goals</h1>
        <button className="btn" onClick={onPlan}>
          <PlusIcon size={18} /> New goal
        </button>
      </header>
      {failed && <p className="error">Could not open the goals stored on this phone.</p>}
      {goals && goals.length === 0 && (
        <div className="empty">
          <p>
            <strong>Draw something big and finish it bit by bit.</strong>
          </p>
          <p className="muted">
            Pick a daily distance, say 1 km, and a number of days. The app cuts your shape into daily parts that fit your goal. You can start every day from home: the walk there and back counts too.
          </p>
          <p>
            <button className="btn primary" onClick={onPlan}>
              Plan a goal
            </button>
          </p>
        </div>
      )}
      <ul className="goal-list">
        {goals?.map((g) => (
          <GoalCard key={g.id} goal={g} onOpen={() => setOpenId(g.id)} onFollow={onFollow} />
        ))}
      </ul>
    </div>
  );
}

function GoalCard({ goal, onOpen, onFollow }: { goal: Goal; onOpen: () => void; onFollow: (g: Guide) => void }) {
  const p = goalProgress(goal);
  const next = nextDay(goal);
  const streak = goalStreak(goal);
  return (
    <li className="goal-card">
      <button className="goal-main" onClick={onOpen}>
        <MapThumb lines={goal.days.flatMap((d) => d.done?.drawn ?? [])} faint={goal.days.flatMap((d) => d.art)} className="thumb small" />
        <span className="goal-text">
          <strong>{goal.name}</strong>
          <span className="muted small">
            {goal.finishedAt ? 'Finished' : `${p.daysDone} of ${goal.days.length} days done`} · {formatDistance(goal.dailyM)} a day{goal.home ? ' · from home' : ''}
          </span>
          <span className="bar" role="progressbar" aria-label="Drawn so far" aria-valuenow={Math.round(p.frac * 100)} aria-valuemin={0} aria-valuemax={100}>
            <span style={{ width: `${Math.round(p.frac * 100)}%` }} />
          </span>
          <span className="muted small">
            {formatPercent(p.frac)} drawn{streak > 1 ? ` · ${streak} days in a row` : ''}
          </span>
        </span>
      </button>
      {next && !goal.finishedAt && (
        <div className="row between">
          <span className="small">
            {doneToday(goal) ? (
              <>
                <CheckIcon size={16} /> Done for today
              </>
            ) : (
              `Next: ${formatDistance(next.totalM)}`
            )}
          </span>
          <button className="btn primary" onClick={() => onFollow(guideForDay(goal, next))}>
            <PlayIcon size={18} /> Start day {next.n}
          </button>
        </div>
      )}
    </li>
  );
}

function GoalDetail({ goal, onClose, onFollow, onDeleted }: { goal: Goal; onClose: () => void; onFollow: (g: Guide) => void; onDeleted: () => void }) {
  const { ref, map, error } = useMap();
  const [sel, setSel] = useState((nextDay(goal) ?? goal.days[0]).n);
  const [confirm, setConfirm] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const day = goal.days.find((d) => d.n === sel) ?? goal.days[0];
  const p = goalProgress(goal);

  useEffect(() => {
    if (!map) return;
    fitTo(map, goal.days.flatMap((d) => [...d.art.flat(), ...d.lead.flat()]));
  }, [map, goal]);

  useEffect(() => {
    if (!map) return;
    setLines(map, 'goal-todo', goal.days.filter((d) => !dayComplete(d) && d.n !== sel).map((d) => multiLine(d.art)), { 'line-color': COLORS.plan, 'line-width': 4, 'line-opacity': 0.28 });
    setLines(map, 'goal-lead', day.lead.map((l) => line(l)), { 'line-color': COLORS.link, 'line-width': 3, 'line-dasharray': [1.2, 1.8] });
    setLines(map, 'goal-sel', [multiLine(day.art)], { 'line-color': COLORS.plan, 'line-width': 7, 'line-opacity': 0.5 });
    setLines(map, 'goal-done', [multiLine(goal.days.flatMap((d) => d.done?.drawn ?? []))], { 'line-color': COLORS.plan, 'line-width': 5 });
    setDots(map, 'goal-start', goal.home ? [] : [point(day.start)], { 'circle-radius': 7, 'circle-color': COLORS.start, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 });
    setDots(map, 'goal-home', goal.home ? [point(goal.home)] : [], { 'circle-radius': 8, 'circle-color': COLORS.home, 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 });
  }, [map, goal, sel, day]);

  return (
    <div className="screen map-screen">
      <MapBox mapRef={ref} error={error} />
      <div className="top-bar">
        <button className="btn round" onClick={onClose} aria-label="Back to goals">
          <BackIcon />
        </button>
        <span className="chip">{goal.name}</span>
        <span />
      </div>
      <section className="sheet">
        {notice && <p className="notice">{notice}</p>}
        <div className="stats">
          <div>
            <span className="muted small">Drawn</span>
            <strong>{formatPercent(p.frac)}</strong>
          </div>
          <div>
            <span className="muted small">Days done</span>
            <strong>
              {p.daysDone}/{goal.days.length}
            </strong>
          </div>
          <div>
            <span className="muted small">Moved</span>
            <strong>{formatDistance(p.walkedM)}</strong>
          </div>
        </div>
        <div className="day-chips" role="radiogroup" aria-label="Days">
          {goal.days.map((d) => (
            <button
              key={d.n}
              role="radio"
              aria-checked={d.n === sel}
              aria-label={`Day ${d.n}${dayComplete(d) ? ', done' : ''}`}
              className={`day-chip ${d.n === sel ? 'on' : ''} ${dayComplete(d) ? 'done' : ''}`}
              onClick={() => setSel(d.n)}
            >
              {dayComplete(d) ? <CheckIcon size={16} /> : d.n}
            </button>
          ))}
        </div>
        <p className="small">
          Day {day.n}: {formatDistance(day.totalM)} in all, {formatDistance(day.artM)} of it drawing
          {goal.home ? ', from home and back' : ''}.{day.done ? ` Best try: ${formatPercent(day.done.coverage)} drawn.` : ''}
        </p>
        <div className="row">
          {!goal.finishedAt && (
            <button className="btn primary" onClick={() => onFollow(guideForDay(goal, day))}>
              <PlayIcon size={18} /> {dayComplete(day) ? `Walk day ${day.n} again` : `Start day ${day.n}`}
            </button>
          )}
          <button className="btn danger-ghost" onClick={() => setConfirm(true)}>
            <TrashIcon size={18} /> Delete
          </button>
        </div>
      </section>
      {confirm && (
        <ConfirmDialog
          title="Delete this goal?"
          body={`"${goal.name}" and its progress will be removed from this phone. Finished art stays in your gallery.`}
          confirm="Delete"
          danger
          onCancel={() => setConfirm(false)}
          onConfirm={() => {
            setConfirm(false);
            deleteGoal(goal.id)
              .then(onDeleted)
              .catch(() => setNotice('Could not delete it.'));
          }}
        />
      )}
    </div>
  );
}
