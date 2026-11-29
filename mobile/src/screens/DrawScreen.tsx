import { useEffect, useRef, useState } from 'react';
import type { LngLat } from '../core/geo';
import { gpxFileName, toGpx } from '../core/gpx';
import { startMatch } from '../core/match/client';
import { prepareShape, searchRange, type MatchedRoute, type MatchRequest, type Stage } from '../core/match/matcher';
import type { Mode } from '../core/match/osm';
import { presetShape, type PresetName, type Stroke } from '../core/shapes';
import { newId, saveArt, type ArtItem } from '../data/gallery';
import { saveGoal, type Goal } from '../data/goals';
import { fitTo, line, MapBox, multiLine, point, setDots, setLines, useMap } from '../map/MapView';
import type { Guide } from '../record/guide';
import { NameDialog } from '../ui/Dialog';
import { BackIcon, BikeIcon, CarIcon, HomeIcon, LocateIcon, PlayIcon, ShareIcon, TrashIcon, UndoIcon, WalkIcon } from '../ui/icons';
import { formatDistance, formatPercent } from '../util/format';
import { shareTextFile } from '../util/share';
import { Board } from './Board';

export interface Drawing {
  strokes: Stroke[];
  mode: Mode;
  km: number; // in one go: route length
  plan: 'once' | 'days';
  dailyKm: number; // over several days: the daily distance goal
  days: number;
  fromHome: boolean; // every day starts and ends at home
}

export const DISTANCE: Record<Mode, { min: number; max: number; step: number; start: number }> = {
  walk: { min: 1, max: 10, step: 0.5, start: 4 },
  bike: { min: 5, max: 30, step: 1, start: 12 },
  car: { min: 10, max: 30, step: 1, start: 20 },
};

/** Daily goals for walking and cycling (goals are for health, so no driving). */
export const DAILY = {
  walk: { min: 0.5, max: 5, step: 0.5, start: 1 },
  bike: { min: 2, max: 20, step: 1, start: 5 },
};
export const DAYS = { min: 2, max: 30, start: 7 };
/** For now the whole goal must fit in one download from the public street server. */
export const MAX_GOAL_KM = { walk: 20, bike: 60 };

export const NEW_DRAWING: Drawing = { strokes: [], mode: 'walk', km: DISTANCE.walk.start, plan: 'once', dailyKm: DAILY.walk.start, days: DAYS.start, fromHome: false };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const goalMode = (m: Mode): 'walk' | 'bike' => (m === 'bike' ? 'bike' : 'walk');

/**
 * Share of each day's walk that draws when days start from home. A drawing whose lines all
 * start and end in its middle (the flower) is walked straight from the door; anything else
 * needs walking there and back.
 */
export function homeShare(strokes: Stroke[]): number {
  const shape = prepareShape(strokes);
  if (!shape) return 0.5;
  const near = (p: [number, number]) => Math.hypot(p[0], p[1]) < 0.15 * shape.radius;
  return shape.lines.every((l) => near(l.pts[0]) && near(l.pts[l.pts.length - 1])) ? 0.85 : 0.5;
}

/** How long the drawing should be for a goal. */
export function goalTargetM(d: Drawing): number {
  const km = Math.min(d.days * d.dailyKm, MAX_GOAL_KM[goalMode(d.mode)]);
  return km * 1000 * (d.fromHome ? homeShare(d.strokes) : 1);
}

const MODES: { id: Mode; label: string; Icon: (p: { size?: number }) => React.ReactNode }[] = [
  { id: 'walk', label: 'Walk', Icon: WalkIcon },
  { id: 'bike', label: 'Cycle', Icon: BikeIcon },
  { id: 'car', label: 'Drive', Icon: CarIcon },
];

const GPX_TYPE = { walk: 'walking', bike: 'cycling', car: 'driving' } as const;

const PRESETS: { name: PresetName; glyph: string; label: string }[] = [
  { name: 'heart', glyph: '♥', label: 'Heart' },
  { name: 'star', glyph: '★', label: 'Star' },
  { name: 'flower', glyph: '✿', label: 'Flower' },
  { name: 'circle', glyph: '●', label: 'Circle' },
];

export function DrawScreen({
  drawing,
  onChange,
  onSaved,
  onFollow,
  onGoalSaved,
}: {
  drawing: Drawing;
  onChange: (d: Drawing) => void;
  onSaved: () => void;
  onFollow: (g: Guide) => void;
  onGoalSaved: () => void;
}) {
  const [step, setStep] = useState<'board' | 'map'>('board');
  return step === 'board' ? (
    <BoardStep drawing={drawing} onChange={onChange} onNext={() => setStep('map')} />
  ) : (
    <MapStep drawing={drawing} onBack={() => setStep('board')} onSaved={onSaved} onFollow={onFollow} onGoalSaved={onGoalSaved} />
  );
}

function BoardStep({ drawing, onChange, onNext }: { drawing: Drawing; onChange: (d: Drawing) => void; onNext: () => void }) {
  const overDays = drawing.plan === 'days';
  const gm = goalMode(drawing.mode);
  const range = DISTANCE[drawing.mode];
  const daily = DAILY[gm];
  const maxDays = clamp(Math.floor(MAX_GOAL_KM[gm] / drawing.dailyKm), DAYS.min, DAYS.max);
  const ready = prepareShape(drawing.strokes) !== null;
  const petals = overDays && drawing.fromHome ? clamp(drawing.days, 3, 12) : 6;
  const preset = (name: PresetName) => onChange({ ...drawing, strokes: presetShape(name, petals) });

  const setPlan = (plan: Drawing['plan']) => {
    const mode: Mode = plan === 'days' && drawing.mode === 'car' ? 'walk' : drawing.mode;
    onChange({ ...drawing, plan, mode, km: mode === drawing.mode ? drawing.km : DISTANCE[mode].start });
  };
  const setMode = (mode: Mode) => {
    const g = goalMode(mode);
    const dailyKm = g === gm ? drawing.dailyKm : DAILY[g].start;
    onChange({ ...drawing, mode, km: DISTANCE[mode].start, dailyKm, days: clamp(drawing.days, DAYS.min, Math.floor(MAX_GOAL_KM[g] / dailyKm)) });
  };
  const setDaily = (dailyKm: number) =>
    onChange({ ...drawing, dailyKm, days: clamp(drawing.days, DAYS.min, Math.max(DAYS.min, Math.floor(MAX_GOAL_KM[gm] / dailyKm))) });

  return (
    <div className="screen scroll">
      <header className="screen-head">
        <h1>Draw a shape</h1>
      </header>

      <div className={`board-wrap ${overDays ? 'more-controls' : ''}`}>
        <Board strokes={drawing.strokes} onChange={(strokes) => onChange({ ...drawing, strokes })} />
        {drawing.strokes.length === 0 && (
          <p className="board-hint">
            <span>
              Draw here. Lift your finger to start a new line:
              <br />
              grey dashes show where you walk without drawing.
            </span>
          </p>
        )}
      </div>

      <div className="toolbar">
        <button className="btn tool" onClick={() => onChange({ ...drawing, strokes: drawing.strokes.slice(0, -1) })} disabled={!drawing.strokes.length}>
          <UndoIcon />
          <span>Undo</span>
        </button>
        <button className="btn tool" onClick={() => onChange({ ...drawing, strokes: [] })} disabled={!drawing.strokes.length}>
          <TrashIcon />
          <span>Clear</span>
        </button>
        {PRESETS.map(({ name, glyph, label }) => (
          <button key={name} className="btn tool" onClick={() => preset(name)}>
            <span className="glyph" aria-hidden>
              {glyph}
            </span>
            <span>{label}</span>
          </button>
        ))}
      </div>

      <fieldset className="segmented two" aria-label="Finish it">
        {(
          [
            ['once', 'In one go'],
            ['days', 'Over several days'],
          ] as const
        ).map(([id, label]) => (
          <label key={id} className={drawing.plan === id ? 'on' : ''}>
            <input type="radio" name="plan" checked={drawing.plan === id} onChange={() => setPlan(id)} />
            {label}
          </label>
        ))}
      </fieldset>

      <fieldset className="segmented" aria-label="How will you travel?">
        {MODES.map(({ id, label, Icon }) => {
          const off = overDays && id === 'car';
          return (
            <label key={id} className={`${drawing.mode === id ? 'on' : ''} ${off ? 'off' : ''}`}>
              <input type="radio" name="mode" checked={drawing.mode === id} disabled={off} onChange={() => setMode(id)} />
              <Icon size={20} /> {label}
            </label>
          );
        })}
      </fieldset>

      {!overDays && (
        <label className="field">
          <span>
            Route length <strong>about {drawing.km} km</strong>
          </span>
          <input type="range" min={range.min} max={range.max} step={range.step} value={drawing.km} onChange={(e) => onChange({ ...drawing, km: Number(e.target.value) })} />
        </label>
      )}

      {overDays && (
        <>
          <label className="field">
            <span>
              Daily goal <strong>{drawing.dailyKm} km a day</strong>
            </span>
            <input type="range" min={daily.min} max={daily.max} step={daily.step} value={drawing.dailyKm} onChange={(e) => setDaily(Number(e.target.value))} />
          </label>
          <label className="field">
            <span>
              Finish in <strong>{drawing.days} days</strong>
            </span>
            <input type="range" min={DAYS.min} max={maxDays} step={1} value={Math.min(drawing.days, maxDays)} onChange={(e) => onChange({ ...drawing, days: Number(e.target.value) })} />
          </label>
          <label className="check">
            <input type="checkbox" checked={drawing.fromHome} onChange={(e) => onChange({ ...drawing, fromHome: e.target.checked })} />
            <span>
              <HomeIcon size={18} /> Start and finish every day at home
            </span>
          </label>
          <p className="muted small">
            About {Math.round(Math.min(drawing.days * drawing.dailyKm, MAX_GOAL_KM[gm]))} km in all, a part each day.{' '}
            {drawing.fromHome
              ? 'The walk to the shape and back counts towards your daily goal. Tip: the Flower draws one petal a day from your door.'
              : 'Each day carries on where the last one stopped.'}
          </p>
        </>
      )}

      {drawing.mode === 'car' && <p className="muted small">Drive routes: a passenger handles the phone. Never use it while driving.</p>}
      <div className="sticky-action">
        <button className="btn primary wide" disabled={!ready} onClick={onNext}>
          {overDays && drawing.fromHome ? 'Choose your home on the map' : 'Choose where on the map'}
        </button>
      </div>
    </div>
  );
}

type Search =
  | { state: 'idle' }
  | { state: 'busy'; stage: Stage; frac: number; cancel: () => void }
  | { state: 'done'; routes: MatchedRoute[]; selected: number }
  | { state: 'error'; message: string };

const STAGE_TEXT: Record<Stage, string> = {
  roads: 'Downloading streets for this area…',
  search: 'Trying positions, angles and sizes…',
  trace: 'Tracing real streets…',
};

export const COLORS = { route: '#d6336c', routeAlt: '#f08cae', alt: '#7b8494', shape: '#1f2937', link: '#7b8494', start: '#1a9e5b', home: '#2563eb' };

function MapStep({
  drawing,
  onBack,
  onSaved,
  onFollow,
  onGoalSaved,
}: {
  drawing: Drawing;
  onBack: () => void;
  onSaved: () => void;
  onFollow: (g: Guide) => void;
  onGoalSaved: () => void;
}) {
  const { ref, map, error } = useMap();
  const [search, setSearch] = useState<Search>({ state: 'idle' });
  const [dialog, setDialog] = useState<'save' | 'goal' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [home, setHome] = useState<LngLat | null>(null);
  const cancelRef = useRef<() => void>(() => {});
  useEffect(() => () => cancelRef.current(), []);
  const overDays = drawing.plan === 'days';
  const fromHome = overDays && drawing.fromHome;
  const modeLabel = MODES.find((m) => m.id === drawing.mode)!.label;

  const request = (center: LngLat): MatchRequest => ({
    strokes: drawing.strokes,
    mode: drawing.mode,
    center,
    targetM: overDays ? goalTargetM(drawing) : drawing.km * 1000,
    plan: overDays ? { dailyM: drawing.dailyKm * 1000, fromHome } : undefined,
  });

  // Draw results on the map.
  useEffect(() => {
    if (!map) return;
    const routes = search.state === 'done' ? search.routes : [];
    const sel = search.state === 'done' ? search.selected : -1;
    const chosen = routes[sel];
    setLines(map, 'alt-routes', routes.filter((_, i) => i !== sel).map((r) => multiLine(r.art)), { 'line-color': COLORS.alt, 'line-width': 3, 'line-opacity': 0.5 });
    setLines(map, 'shape', chosen ? chosen.shape.map((l) => line(l)) : [], { 'line-color': COLORS.shape, 'line-width': 2, 'line-opacity': 0.4 });
    const leads = chosen ? (chosen.days ? chosen.days.flatMap((d) => d.lead) : chosen.links) : [];
    setLines(map, 'links', leads.map((l) => line(l)), { 'line-color': COLORS.link, 'line-width': 3, 'line-dasharray': [1.2, 1.8] });
    const art = chosen ? (chosen.days ? chosen.days.map((d) => multiLine(d.art, { tone: d.n % 2 ? 'a' : 'b' })) : [multiLine(chosen.art)]) : [];
    setLines(map, 'route', art, { 'line-color': ['match', ['get', 'tone'], 'b', COLORS.routeAlt, COLORS.route], 'line-width': 5 });
    const starts = !chosen ? [] : chosen.days ? (fromHome ? [] : chosen.days.map((d) => point(d.start))) : [point(chosen.path[0])];
    setDots(map, 'start', starts, { 'circle-radius': 6, 'circle-color': COLORS.start, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 });
    setDots(map, 'home', fromHome && home ? [point(home)] : [], { 'circle-radius': 8, 'circle-color': COLORS.home, 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 });
  }, [map, search, home, fromHome]);

  const find = () => {
    if (!map) return;
    const c = map.getCenter();
    const center: LngLat = [c.lng, c.lat];
    setHome(fromHome ? center : null);
    const job = startMatch(request(center), (stage, frac) => setSearch((s) => (s.state === 'busy' ? { ...s, stage, frac } : s)));
    cancelRef.current = job.cancel;
    setSearch({ state: 'busy', stage: 'roads', frac: 0, cancel: job.cancel });
    job.result
      .then((routes) => {
        setSearch({ state: 'done', routes, selected: 0 });
        fitTo(map, [...routes.flatMap((r) => r.path), ...(fromHome ? [center] : [])]);
      })
      .catch((err: Error) => {
        if (err.name === 'AbortError') setSearch({ state: 'idle' });
        else setSearch({ state: 'error', message: err.message });
      });
  };

  const locate = () => {
    navigator.geolocation?.getCurrentPosition(
      (p) => map?.flyTo({ center: [p.coords.longitude, p.coords.latitude], zoom: 15 }),
      () => setNotice('Could not get your location. Check that location is on.'),
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  };

  const chosen = search.state === 'done' ? search.routes[search.selected] : null;

  const save = async (name: string) => {
    setDialog(null);
    if (!chosen) return;
    const item: ArtItem = {
      id: newId(),
      kind: 'route',
      name,
      createdAt: Date.now(),
      mode: drawing.mode,
      segments: chosen.art,
      links: chosen.links,
      shape: chosen.shape,
      distanceM: chosen.distanceM,
      likeness: chosen.likeness,
    };
    try {
      await saveArt(item);
      onSaved();
      setNotice('Saved to your gallery.');
    } catch {
      setNotice('Could not save. Is the phone storage full?');
    }
  };

  const startGoal = async (name: string) => {
    setDialog(null);
    if (!chosen?.days) return;
    const goal: Goal = {
      id: newId(),
      name,
      createdAt: Date.now(),
      mode: drawing.mode,
      dailyM: drawing.dailyKm * 1000,
      home: fromHome && home ? home : undefined,
      shape: chosen.shape,
      likeness: chosen.likeness,
      days: chosen.days,
    };
    try {
      await saveGoal(goal);
      onGoalSaved();
    } catch {
      setNotice('Could not save the goal. Is the phone storage full?');
    }
  };

  const goNow = () =>
    chosen &&
    onFollow({
      kind: 'route',
      title: `Route ${formatDistance(chosen.distanceM)}`,
      mode: drawing.mode,
      art: chosen.art,
      lead: chosen.links,
      plannedM: chosen.distanceM,
      likeness: chosen.likeness,
    });

  const exportGpx = () => {
    if (!chosen) return;
    const name = `Route ${formatDistance(chosen.distanceM)}`;
    shareTextFile(gpxFileName(name), toGpx(name, [chosen.path], { type: GPX_TYPE[drawing.mode] }), 'application/gpx+xml').catch(() =>
      setNotice('Could not export the GPX file.'),
    );
  };

  const range = searchRange({ mode: drawing.mode, plan: overDays ? { dailyM: drawing.dailyKm * 1000, fromHome } : undefined });
  const days = chosen?.days ?? [];
  const over = days.filter((d) => d.totalM > drawing.dailyKm * 1000 * 1.1).length;

  return (
    <div className="screen map-screen">
      <MapBox mapRef={ref} error={error} />
      {search.state !== 'done' && <div className={`crosshair ${fromHome ? 'home' : ''}`} aria-hidden />}

      <div className="top-bar">
        <button className="btn round" onClick={onBack} aria-label="Back to drawing">
          <BackIcon />
        </button>
        <span className="chip">{overDays ? `${modeLabel} · ${drawing.days} days × ${drawing.dailyKm} km` : `${modeLabel} · about ${drawing.km} km`}</span>
        <button className="btn round" onClick={locate} aria-label="Go to my location">
          <LocateIcon />
        </button>
      </div>

      <section className="sheet" aria-live="polite">
        {notice && (
          <p className="notice" onClick={() => setNotice(null)}>
            {notice}
          </p>
        )}
        {search.state === 'idle' && (
          <>
            {fromHome ? (
              <p>
                Put the cross on your home, then find routes. Every day’s walk starts and ends there. The shape is placed within about {Math.round(range)} m of it. Your home stays on this phone.
              </p>
            ) : (
              <p>Move the map so the cross is near where you want to start. Routes are searched within about {range / 1000} km of it.</p>
            )}
            <button className="btn primary wide" onClick={find} disabled={!map}>
              Find routes
            </button>
          </>
        )}
        {search.state === 'busy' && (
          <>
            <p>{STAGE_TEXT[search.stage]}</p>
            <progress value={stageProgress(search.stage, search.frac)} max={1} />
            <button className="btn ghost wide" onClick={search.cancel}>
              Cancel
            </button>
          </>
        )}
        {search.state === 'error' && (
          <>
            <p className="error">{search.message}</p>
            <button className="btn primary wide" onClick={find}>
              Try again here
            </button>
          </>
        )}
        {search.state === 'done' && chosen && (
          <>
            <div className="choices" role="radiogroup" aria-label="Route options">
              {search.routes.map((r, i) => (
                <button
                  key={i}
                  role="radio"
                  aria-checked={i === search.selected}
                  className={`choice ${i === search.selected ? 'on' : ''}`}
                  onClick={() => setSearch({ ...search, selected: i })}
                >
                  <strong>{formatPercent(r.likeness)}</strong>
                  <span>{r.days ? `${r.days.length} days` : formatDistance(r.distanceM)}</span>
                </button>
              ))}
            </div>
            {!overDays && (
              <p className="muted small">
                Likeness: how closely the streets follow your drawing (thin line).{chosen.links.length > 0 && ' Grey dashes: walk there without drawing.'} The green dot is the start.
              </p>
            )}
            {overDays && (
              <>
                <p className="small">
                  {days.length} days, about {formatDistance(days.reduce((s, d) => s + d.totalM, 0) / Math.max(1, days.length))} a day. {formatDistance(chosen.artM)} of drawing in all
                  {fromHome ? '; grey dashes are the walk from home and back.' : ', each day’s part in turn (green dots: where each day starts).'}
                </p>
                <ol className="day-list small">
                  {days.slice(0, 3).map((d) => (
                    <li key={d.n}>
                      Day {d.n}: {formatDistance(d.totalM)} ({formatDistance(d.artM)} drawing)
                    </li>
                  ))}
                  {days.length > 3 && <li className="muted">…and {days.length - 3} more</li>}
                </ol>
                {over > 0 && (
                  <p className="muted small">
                    {over === 1 ? 'One day runs' : `${over} days run`} over your goal: those parts are far from {fromHome ? 'home' : 'the rest'}. A smaller shape or a bigger daily goal avoids it.
                  </p>
                )}
              </>
            )}
            <div className="row">
              {overDays ? (
                <button className="btn primary" onClick={() => setDialog('goal')}>
                  Start this goal
                </button>
              ) : (
                <>
                  <button className="btn primary" onClick={goNow}>
                    <PlayIcon size={18} /> Go now
                  </button>
                  <button className="btn" onClick={() => setDialog('save')}>
                    Save
                  </button>
                  <button className="btn" onClick={exportGpx}>
                    <ShareIcon size={18} /> GPX
                  </button>
                </>
              )}
              <button className="btn ghost" onClick={() => setSearch({ state: 'idle' })}>
                Search again
              </button>
            </div>
          </>
        )}
      </section>

      {dialog === 'save' && chosen && (
        <NameDialog title="Save to gallery" initial={`Route ${formatDistance(chosen.distanceM)}`} confirm="Save" onDone={save} onCancel={() => setDialog(null)} />
      )}
      {dialog === 'goal' && chosen && (
        <NameDialog
          title="Name your goal"
          initial={`${chosen.days?.length ?? drawing.days}-day ${modeLabel.toLowerCase()} goal`}
          confirm="Start goal"
          onDone={startGoal}
          onCancel={() => setDialog(null)}
        />
      )}
    </div>
  );
}

function stageProgress(stage: Stage, frac: number): number {
  if (stage === 'roads') return 0.05 + 0.25 * frac;
  if (stage === 'search') return 0.3 + 0.3 * frac;
  return 0.6 + 0.4 * frac;
}
