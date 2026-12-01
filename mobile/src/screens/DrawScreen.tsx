import { useEffect, useRef, useState } from 'react';
import { shapeName } from '../core/cleanup';
import type { LngLat } from '../core/geo';
import { gpxFileName, toGpx } from '../core/gpx';
import { GOAL_LIKENESS, prepareShape, searchRange, type MatchedRoute, type MatchRequest, type Stage } from '../core/match/matcher';
import { CLEAN_AFTER_MS, findRoutes, type Found, type Outcome } from '../core/match/search';
import type { Mode } from '../core/match/osm';
import { presetShape, type PresetName, type Stroke } from '../core/shapes';
import { newId, saveArt, type ArtItem } from '../data/gallery';
import { saveGoal, type Goal } from '../data/goals';
import { FIT_PADDING, fitTo, line, MapBox, multiLine, point, setDots, setLines, useMap } from '../map/MapView';
import type { Guide } from '../record/guide';
import { placeDrawing } from '../record/trace';
import { NameDialog } from '../ui/Dialog';
import { BackIcon, BikeIcon, CarIcon, HomeIcon, LocateIcon, PlayIcon, RouteIcon, ShareIcon, TrashIcon, UndoIcon, WalkIcon } from '../ui/icons';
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

const MODES: { id: Mode; label: string; start: string; Icon: (p: { size?: number }) => React.ReactNode }[] = [
  { id: 'walk', label: 'Walk', start: 'Start walking', Icon: WalkIcon },
  { id: 'bike', label: 'Cycle', start: 'Start cycling', Icon: BikeIcon },
  { id: 'car', label: 'Drive', start: 'Start driving', Icon: CarIcon },
];

/** The drawing with another way of travelling; distances switch to that mode's usual ones. */
export function withMode(d: Drawing, mode: Mode): Drawing {
  if (mode === d.mode) return d;
  const g = goalMode(mode);
  const dailyKm = g === goalMode(d.mode) ? d.dailyKm : DAILY[g].start;
  return { ...d, mode, km: DISTANCE[mode].start, dailyKm, days: clamp(d.days, DAYS.min, Math.floor(MAX_GOAL_KM[g] / dailyKm)) };
}

/** A route length about half as long again, to suggest when the streets cannot follow the shape; null at the longest. */
export function biggerKm(d: Drawing): number | null {
  const r = DISTANCE[d.mode];
  const next = Math.min(r.max, Math.ceil((d.km * 1.5) / r.step) * r.step);
  return next > d.km ? next : null;
}

const GPX_TYPE = { walk: 'walking', bike: 'cycling', car: 'driving' } as const;
const HERE_LABEL: Record<Mode, string> = { walk: 'Walk it here', bike: 'Cycle it here', car: 'Drive it here' };

/**
 * The drawing as a guide to walk from `here` straight away, without a street search: placed
 * north up, starting where the person stands, sized to the route length.
 */
export function traceGuide(d: Drawing, here: LngLat): Extract<Guide, { kind: 'trace' }> | null {
  const placed = placeDrawing(d.strokes, here, d.km * 1000);
  if (!placed) return null;
  const shape = shapeName(d.strokes) ?? undefined;
  return { kind: 'trace', title: shape ?? 'Your drawing', mode: d.mode, ...placed, shape };
}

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
    <BoardStep drawing={drawing} onChange={onChange} onNext={() => setStep('map')} onFollow={onFollow} />
  ) : (
    <MapStep drawing={drawing} onChange={onChange} onBack={() => setStep('board')} onSaved={onSaved} onFollow={onFollow} onGoalSaved={onGoalSaved} />
  );
}

function BoardStep({ drawing, onChange, onNext, onFollow }: { drawing: Drawing; onChange: (d: Drawing) => void; onNext: () => void; onFollow: (g: Guide) => void }) {
  const [locating, setLocating] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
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
  const setMode = (mode: Mode) => onChange(withMode(drawing, mode));

  /** Put the drawing on the map where the person stands and start following it. */
  const walkHere = () => {
    if (!navigator.geolocation) return setProblem('This phone can’t share its location.');
    setLocating(true);
    setProblem(null);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLocating(false);
        const g = traceGuide(drawing, [p.coords.longitude, p.coords.latitude]);
        if (g) onFollow(g);
        else setProblem('Draw a bigger shape first.');
      },
      () => {
        setLocating(false);
        setProblem('Could not get your location. Check that location is on, then try again.');
      },
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 30_000 },
    );
  };
  const setDaily = (dailyKm: number) =>
    onChange({ ...drawing, dailyKm, days: clamp(drawing.days, DAYS.min, Math.max(DAYS.min, Math.floor(MAX_GOAL_KM[gm] / dailyKm))) });

  return (
    <div className="screen scroll">
      <header className="screen-head">
        <h1>Draw a shape</h1>
        <p className="muted small">{overDays ? 'Then walk a part of it each day.' : 'Walk it where you are, or find streets shaped like it.'}</p>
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
        {problem && (
          <p className="error small" role="alert">
            {problem}
          </p>
        )}
        {overDays ? (
          <button className="btn primary wide" disabled={!ready} onClick={onNext}>
            {drawing.fromHome ? 'Choose your home on the map' : 'Choose where on the map'}
          </button>
        ) : (
          <div className="row nowrap two-actions">
            <button className="btn primary" disabled={!ready || locating} onClick={walkHere}>
              <PlayIcon size={18} /> {locating ? 'Finding you…' : HERE_LABEL[drawing.mode]}
            </button>
            <button className="btn" disabled={!ready} onClick={onNext}>
              <RouteIcon size={18} /> Find a route
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

type Search =
  | { state: 'idle' }
  | {
      state: 'busy';
      stage: Stage;
      frac: number;
      best?: number;
      partial?: MatchedRoute[];
      cleaning?: boolean; // a cleaned-up copy of the drawing is searched too
      stop: () => void;
      takeSoFar: () => void;
    }
  | {
      state: 'done';
      routes: MatchedRoute[];
      selected: number;
      cleaned: boolean; // these routes follow the cleaned-up copy
      other?: Found; // the other set, a tap away
      pending: boolean; // the cleaned-up copy is still being searched
    }
  | { state: 'error'; message: string };

/** Development builds: the browser tests shorten the wait before the cleaned-up search. */
function cleanAfterMs(): number {
  if (import.meta.env.DEV) {
    try {
      const v = Number(localStorage.getItem('gps-art:clean-after-ms'));
      if (v > 0) return v;
    } catch {
      /* storage unavailable */
    }
  }
  return CLEAN_AFTER_MS;
}

const bestLikeness = (routes: MatchedRoute[]) => Math.max(0, ...routes.map((r) => r.likeness));

const STAGE_TEXT: Record<Stage, string> = {
  roads: 'Downloading streets for this area…',
  search: 'Trying positions, angles and sizes…',
  trace: 'Tracing real streets…',
  deep: `Looking for a closer match (${Math.round(GOAL_LIKENESS * 100)}% or more)…`,
};

export const COLORS = { route: '#d6336c', routeAlt: '#f08cae', alt: '#7b8494', shape: '#1f2937', link: '#7b8494', start: '#1a9e5b', home: '#2563eb' };

function MapStep({
  drawing,
  onChange,
  onBack,
  onSaved,
  onFollow,
  onGoalSaved,
}: {
  drawing: Drawing;
  onChange: (d: Drawing) => void;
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
  const lastCenter = useRef<LngLat | null>(null); // where the last search was centred
  useEffect(() => () => cancelRef.current(), []);
  const overDays = drawing.plan === 'days';
  const fromHome = overDays && drawing.fromHome;
  const modeInfo = MODES.find((m) => m.id === drawing.mode)!;
  const modeLabel = modeInfo.label;

  const request = (d: Drawing, center: LngLat): MatchRequest => ({
    strokes: d.strokes,
    mode: d.mode,
    center,
    targetM: d.plan === 'days' ? goalTargetM(d) : d.km * 1000,
    plan: d.plan === 'days' ? { dailyM: d.dailyKm * 1000, fromHome: d.fromHome } : undefined,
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

  // Fit the routes into the part of the map the results sheet leaves free, measured once the
  // sheet has grown to its new size (it can cover more than half the screen).
  const sheetRef = useRef<HTMLElement>(null);
  const fitRoutes = search.state === 'done' ? search.routes : null;
  useEffect(() => {
    if (!map || !fitRoutes) return;
    const free = map.getContainer().clientHeight - FIT_PADDING.top - 140; // keep at least 140 px of map
    const bottom = Math.max(40, Math.min((sheetRef.current?.offsetHeight ?? 300) + 16, free));
    fitTo(map, [...fitRoutes.flatMap((r) => r.path), ...(fromHome && lastCenter.current ? [lastCenter.current] : [])], { ...FIT_PADDING, bottom });
  }, [map, fitRoutes, fromHome]);

  /** The routes on screen, to tell a final answer that keeps them from one that replaces them. */
  const onScreen = useRef<MatchedRoute[] | null>(null);
  const show = (o: Outcome) => {
    const same = onScreen.current === o.shown.routes;
    const replaced = onScreen.current !== null && !same;
    onScreen.current = o.shown.routes;
    if (same) {
      setSearch((s) => (s.state === 'done' ? { ...s, other: o.other, pending: o.pending } : s));
      return;
    }
    setSearch({ state: 'done', routes: o.shown.routes, selected: 0, cleaned: o.shown.cleaned, other: o.other, pending: o.pending });
    if (replaced && o.shown.cleaned) setNotice('Closer routes found with a cleaned-up copy of your drawing.');
  };

  /**
   * Search around the cross. With `changed` settings (another way of travelling, a bigger size)
   * search again where the last search was, and keep the settings.
   */
  const find = (changed?: Drawing) => {
    if (!map) return;
    cancelRef.current(); // a cleaned-up search may still be running
    const d = changed ?? drawing;
    if (changed) onChange(changed);
    const c = map.getCenter();
    const center: LngLat = changed && lastCenter.current ? lastCenter.current : [c.lng, c.lat];
    lastCenter.current = center;
    const homeToo = d.plan === 'days' && d.fromHome;
    setHome(homeToo ? center : null);
    setNotice(null);
    onScreen.current = null;
    const job = findRoutes(
      request(d, center),
      {
        progress: (stage, frac, best) => setSearch((s) => (s.state === 'busy' ? { ...s, stage, frac, best } : s)),
        partial: (partial) => setSearch((s) => (s.state === 'busy' ? { ...s, partial } : s)),
        cleaning: () => setSearch((s) => (s.state === 'busy' ? { ...s, cleaning: true } : s)),
        done: show,
        error: (message) => setSearch({ state: 'error', message }),
      },
      { cleanAfterMs: cleanAfterMs() },
    );
    cancelRef.current = job.cancel;
    const stop = () => {
      job.cancel();
      setSearch({ state: 'idle' });
    };
    setSearch({ state: 'busy', stage: 'roads', frac: 0, stop, takeSoFar: job.takeSoFar });
  };

  /** Switch between the routes for the drawing as drawn and for its cleaned-up copy. */
  const swap = () => {
    if (search.state !== 'done' || !search.other) return;
    const other = search.other;
    onScreen.current = other.routes;
    setSearch({ ...search, routes: other.routes, cleaned: other.cleaned, other: { routes: search.routes, cleaned: search.cleaned }, selected: 0 });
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
      shapeName: shapeName(drawing.strokes) ?? undefined,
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
      shape: shapeName(drawing.strokes) ?? undefined,
    });

  const exportGpx = () => {
    if (!chosen) return;
    const name = `Route ${formatDistance(chosen.distanceM)}`;
    shareTextFile(gpxFileName(name), toGpx(name, [chosen.path], { type: GPX_TYPE[drawing.mode] }), 'application/gpx+xml').catch(() =>
      setNotice('Could not export the GPX file.'),
    );
  };

  const range = searchRange({ mode: drawing.mode, plan: overDays ? { dailyM: drawing.dailyKm * 1000, fromHome } : undefined });
  const top = search.state === 'done' ? Math.max(...search.routes.map((r) => r.likeness)) : 0;
  const bigger = biggerKm(drawing);
  const offSize = chosen && !overDays ? (chosen.distanceM > drawing.km * 1250 ? 'longer' : chosen.distanceM < drawing.km * 750 ? 'shorter' : null) : null;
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

      <section className="sheet" aria-live="polite" ref={sheetRef}>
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
            <button className="btn primary wide" onClick={() => find()} disabled={!map}>
              Find routes
            </button>
          </>
        )}
        {search.state === 'busy' && (
          <>
            <p>{STAGE_TEXT[search.stage]}</p>
            <progress value={stageProgress(search.stage, search.frac)} max={1} />
            {search.stage === 'deep' && search.best !== undefined && <p className="muted small">Best so far: {formatPercent(search.best)} alike.</p>}
            {search.cleaning && (
              <p className="muted small">
                No option is {Math.round(GOAL_LIKENESS * 100)}% alike yet, so a cleaned-up copy of your drawing (shake smoothed out) is being searched too.
              </p>
            )}
            <div className="row">
              {search.stage === 'deep' && search.partial && search.partial.length > 0 && (
                <button className="btn" onClick={search.takeSoFar}>
                  Show the best so far
                </button>
              )}
              <button className="btn ghost" onClick={search.stop}>
                Cancel
              </button>
            </div>
          </>
        )}
        {search.state === 'error' && (
          <>
            <p className="error">{search.message}</p>
            <button className="btn primary wide" onClick={() => find()}>
              Try again here
            </button>
          </>
        )}
        {search.state === 'done' && chosen && (
          <>
            {search.other && (
              <fieldset className="segmented two" aria-label="Routes for">
                {([false, true] as const).map((clean) => {
                  const routes = search.cleaned === clean ? search.routes : search.other!.routes;
                  return (
                    <label key={String(clean)} className={search.cleaned === clean ? 'on' : ''}>
                      <input type="radio" name="which-drawing" checked={search.cleaned === clean} onChange={swap} />
                      {clean ? 'Cleaned up' : 'Your drawing'} · {formatPercent(bestLikeness(routes))}
                    </label>
                  );
                })}
              </fieldset>
            )}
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
            {search.pending && <p className="muted small">Also searching a cleaned-up copy of your drawing…</p>}
            {search.cleaned && <p className="muted small">These routes follow a cleaned-up copy of your drawing, with the shake smoothed out (thin line on the map).</p>}
            {top < GOAL_LIKENESS && !search.pending && (
              <div className="notice">
                <p>
                  Closest match here: {formatPercent(top)}.{' '}
                  {overDays
                    ? 'A bigger shape (more days or a longer daily walk) fits the streets better.'
                    : bigger
                      ? 'A bigger shape fits the streets better.'
                      : 'Try another area or a simpler shape.'}
                </p>
                {!overDays && bigger && (
                  <button className="btn inline" onClick={() => find({ ...drawing, km: bigger })}>
                    Try {bigger} km here
                  </button>
                )}
              </div>
            )}
            {!overDays && (
              <p className="muted small">
                %: how closely the streets follow your drawing (thin line). Green dot: the start.{chosen.links.length > 0 && ' Grey dashes: walk without drawing.'}
                {offSize && ` This one is ${offSize} than the ${drawing.km} km you asked for: the shape fits the streets better at that size.`}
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
            <fieldset className="segmented" aria-label="How will you go? Changing it finds new routes here.">
              {MODES.map(({ id, label, Icon }) => {
                const off = overDays && id === 'car';
                return (
                  <label key={id} className={`${drawing.mode === id ? 'on' : ''} ${off ? 'off' : ''}`}>
                    <input type="radio" name="go-mode" checked={drawing.mode === id} disabled={off} onChange={() => find(withMode(drawing, id))} />
                    <Icon size={20} /> {label}
                  </label>
                );
              })}
            </fieldset>
            <div className="row">
              {overDays ? (
                <button className="btn primary" onClick={() => setDialog('goal')}>
                  Start this goal
                </button>
              ) : (
                <>
                  <button className="btn primary" onClick={goNow}>
                    <PlayIcon size={18} /> {modeInfo.start}
                  </button>
                  <button className="btn" onClick={() => setDialog('save')}>
                    Save
                  </button>
                  <button className="btn" onClick={exportGpx}>
                    <ShareIcon size={18} /> GPX
                  </button>
                </>
              )}
              <button
                className="btn ghost"
                onClick={() => {
                  cancelRef.current();
                  setSearch({ state: 'idle' });
                }}
              >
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
  if (stage === 'search') return 0.3 + 0.2 * frac;
  if (stage === 'trace') return 0.5 + 0.2 * frac;
  return 0.7 + 0.3 * frac;
}
