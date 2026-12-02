import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { syncReminders } from '../badges/reminder';
import { markSeen, syncBadges, type BadgeView } from '../badges/store';
import { countsForStreak, streakSummary } from '../badges/streak';
import { CHALLENGE_RULES, scoreChallenge } from '../core/challenge';
import type { Mode } from '../core/match/osm';
import { logActivity, type Activity } from '../data/activity';
import { idbDelete, idbGet, idbPut } from '../data/db';
import { newId, saveArt, type ArtItem } from '../data/gallery';
import { DAY_DONE_AT, recordDay, saveGoal } from '../data/goals';
import { fitTo, line, MapBox, multiLine, point, setDots, setLines, useMap } from '../map/MapView';
import { Coverage, coverageOf, milestoneOf, milestoneText, splitByGuide, type Guide } from '../record/guide';
import { artDistance, MAX_ACCURACY_M, Recorder, segmentsOf, walkedDistance, type Fix } from '../record/recorder';
import { pickSource, type Unfinished } from '../record/sources';
import { moveDrawing, traceLikeness } from '../record/trace';
import { Track } from '../record/track-plugin';
import { ConfirmDialog, Dialog, NameDialog } from '../ui/Dialog';
import { contentForArt, contentForGoalDay, withStreak, type CardContent } from '../share/content';
import { NewBadges } from '../ui/badges';
import { BikeIcon, CarIcon, FlameIcon, LocateIcon, PenDownIcon, PenUpIcon, ShareIcon, WalkIcon } from '../ui/icons';
import { LiveThumb, ShapeThumb } from '../ui/thumbs';
import { localDay } from '../util/days';
import { ShareCard } from './ShareCard';
import { formatDistance, formatDuration, formatPercent } from '../util/format';

const SAFETY_KEY = 'gps-art:safety-seen';
/** The guide of the recording that is open, so it survives the app being closed. */
const GUIDE_KEY = 'liveGuide';

type Notice = { text: string; action?: { label: string; run: () => void } };
type Result = {
  title: string;
  lines: string[];
  good: boolean;
  streak?: number; // days in a row, when this recording made today count
  badges?: BadgeView[]; // earned by this recording
};

/** What a saved recording earned: the streak, if it made today count, and any badges. Never fails. */
async function rewardsFor(act: Activity): Promise<{ streak?: number; badges: BadgeView[]; inARow: number }> {
  void syncReminders(); // today may count now: no reminder tonight
  try {
    const report = await syncBadges();
    const badges = report.added.filter((b) => (b.earnedAt ?? 0) >= act.startedAt);
    await markSeen(badges.map((b) => b.def.id)).catch(() => undefined);
    if (badges.length) navigator.vibrate?.([80, 60, 80, 60, 200]);
    const today = localDay();
    const s = streakSummary(report.history.activities, today);
    const madeToday = act.day === today && countsForStreak(act) && !report.history.activities.some((a) => a.id !== act.id && a.day === today && countsForStreak(a));
    return { streak: madeToday ? s.current : undefined, badges, inARow: s.today ? s.current : 0 };
  } catch {
    return { badges: [], inARow: 0 };
  }
}

const MODES: { id: Mode; label: string; moved: string; Icon: (p: { size?: number }) => React.ReactNode }[] = [
  { id: 'walk', label: 'Walk', moved: 'Walked', Icon: WalkIcon },
  { id: 'bike', label: 'Ride', moved: 'Ridden', Icon: BikeIcon },
  { id: 'car', label: 'Drive', moved: 'Driven', Icon: CarIcon },
];
const modeInfo = (m: Mode) => MODES.find((x) => x.id === m)!;
const START_LABEL: Record<Mode, string> = { walk: 'Start walking', bike: 'Start cycling', car: 'Start driving' };
const NOUN: Record<Mode, string> = { walk: 'walk', bike: 'ride', car: 'drive' };

const COLORS = { plan: '#d6336c', link: '#7b8494', rest: '#1f2937', track: '#0f8f7e', me: '#2563eb', start: '#1a9e5b' };

const openSettings = () => void Track.openAppSettings().catch(() => undefined);

function startProblem(err: unknown): Notice {
  const code = (err as { code?: string }).code;
  if (code === 'NO_PERMISSION') {
    return { text: 'Allow precise location for this app to draw with GPS.', action: { label: 'Open settings', run: openSettings } };
  }
  if (code === 'LOCATION_OFF') return { text: 'Location is off. Turn it on in quick settings, then start again.' };
  return { text: (err as Error)?.message || 'Could not start recording.' };
}

type WakeLockLike = { release(): Promise<void> };

/** Keep the screen on while recording in a browser (the Android app records with it off). */
function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    let lock: WakeLockLike | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<WakeLockLike> } };
    const request = () => nav.wakeLock?.request('screen').then((l) => (lock = l)).catch(() => undefined);
    request();
    const onVisible = () => document.visibilityState === 'visible' && request();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      lock?.release().catch(() => undefined);
    };
  }, [active]);
}

/**
 * Live tracking. Free art: walk, ride or drive and the path draws on the map.
 * Guided: follow a planned route or today's part of a goal (auto pen: only the parts on the
 * plan draw), walk your own drawing from where you stand (the whole walk draws, checked against
 * the drawing), or walk the daily challenge shape freehand.
 */
export function RecordScreen({
  guide: wanted,
  autoStart = false,
  onAutoStarted = () => {},
  onGuideDone,
  onSaved,
}: {
  guide: Guide | null;
  /** A Start button on another tab brought the person here: start recording at once. */
  autoStart?: boolean;
  onAutoStarted?: () => void;
  onGuideDone: () => void;
  onSaved: () => void;
}) {
  const { ref, map, error } = useMap();
  const source = useMemo(pickSource, []);
  const [rec, setRec] = useState<Recorder | null>(null);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const [unfinished, setUnfinished] = useState<Unfinished | null>(null);
  const [active, setActive] = useState<Guide | null>(null); // guide of the open recording
  const [mode, setMode] = useState<Mode>('walk');
  const [dialog, setDialog] = useState<'safety' | 'name' | 'discard' | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [shareable, setShareable] = useState<CardContent | null>(null); // what the result card's Share button shows
  const [sharing, setSharing] = useState(false);
  const [batteryLimited, setBatteryLimited] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [checked, setChecked] = useState(false); // has looked for an unfinished recording
  const following = useRef(true);
  const previewing = useRef(false); // a plan is shown whole: do not jump to the person
  const lastCentred = useRef('');
  const zoomedFor = useRef<string | null>(null); // the recording the map last came down to street level for
  const recRef = useRef<Recorder | null>(null);
  const recorded = useRef<Guide | null>(null); // the route this screen started recording, if any
  recRef.current = rec;

  const guide = rec || unfinished ? active : wanted;
  const planned = guide && guide.kind !== 'challenge' ? guide : null;
  useWakeLock(rec !== null && rec.running && !source.native);

  // On open: follow a recording that is still running, or offer to carry on with an unfinished one.
  useEffect(() => {
    let alive = true;
    (async () => {
      const u = await source.unfinished();
      if (!alive || !u) return;
      const g = (await idbGet<Guide>('meta', GUIDE_KEY).catch(() => undefined)) ?? null;
      if (!alive) return;
      setActive(g);
      if (u.running) {
        const r = new Recorder(source, u.info, u.fixes, refresh);
        await r.start();
        if (alive) setRec(r);
        else r.detach();
      } else if (u.fixes.length > 0) setUnfinished(u);
      else await source.discard(u.info.sid);
    })()
      .catch((err) => console.warn('Could not check for an unfinished recording', err))
      .finally(() => alive && setChecked(true));
    if (source.native) Track.batteryInfo().then((b) => alive && setBatteryLimited(b.optimized)).catch(() => undefined);
    return () => {
      alive = false;
      recRef.current?.detach();
    };
  }, [source]);

  useEffect(() => {
    if (!rec) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [rec]);

  // Centre on the person once when the screen opens; stop following when they pan the map.
  useEffect(() => {
    if (!map) return;
    const stop = () => (following.current = false);
    map.on('dragstart', stop);
    navigator.geolocation?.getCurrentPosition(
      (p) => !previewing.current && map.jumpTo({ center: [p.coords.longitude, p.coords.latitude], zoom: Math.max(map.getZoom(), 16) }),
      () => undefined,
      { enableHighAccuracy: true, timeout: 15_000 },
    );
    return () => {
      map.off('dragstart', stop);
    };
  }, [map]);

  // Show a new plan whole before starting.
  useEffect(() => {
    previewing.current = Boolean(planned) && !rec;
    if (!map || rec || !planned) return;
    following.current = false;
    fitTo(map, [...planned.art.flat(), ...planned.lead.flat()]);
  }, [map, rec, planned]);

  // Which parts of the plan are walked: fed point by point as readings arrive, fresh for each recording.
  const sid = rec?.session.sid;
  // A drawing walked from here counts with the pen down only, within its own (wider) tolerance.
  const trace = planned?.kind === 'trace' ? planned : null;
  const coverage = useMemo(() => (planned && sid ? new Coverage(planned.art, planned.kind === 'trace' ? planned.tol : undefined) : null), [planned, sid]);
  const fed = useRef<{ cov: Coverage | null; n: number }>({ cov: null, n: 0 });
  const accepted: Fix[] = rec?.accepted ?? [];
  if (coverage && rec) {
    if (fed.current.cov !== coverage) fed.current = { cov: coverage, n: 0 };
    for (let i = fed.current.n; i < accepted.length; i++) if (!trace || accepted[i].pen) coverage.add([accepted[i].lng, accepted[i].lat]);
    fed.current.n = accepted.length;
  }

  // The drawing goes where the walk really starts: the first good GPS reading, which can be
  // some way from the phone's first guess on the Draw tab.
  const firstFix = accepted[0];
  useEffect(() => {
    if (!rec || !firstFix || active?.kind !== 'trace' || active.anchored) return;
    const moved = { ...moveDrawing(active, [firstFix.lng, firstFix.lat]), anchored: true };
    setActive(moved);
    idbPut('meta', moved, GUIDE_KEY).catch(() => undefined);
  }, [rec, firstFix, active]);

  const frac = coverage?.fraction ?? 0;
  const planArtM = useMemo(() => (planned ? artDistance(planned.art) : 0), [planned]);

  // Cheer at 25, 50, 75 and 100% drawn, with a short buzz. A recording picked up again starts
  // from where it is, without cheers for the past.
  const cheered = useRef<{ sid: string; at: number } | null>(null);
  const cheerTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(cheerTimer.current), []);
  useEffect(() => {
    if (!rec || !coverage) return;
    const m = milestoneOf(coverage.fraction);
    if (cheered.current?.sid !== rec.session.sid) {
      cheered.current = { sid: rec.session.sid, at: m };
      return;
    }
    if (m <= cheered.current.at) return;
    cheered.current.at = m;
    const text = milestoneText(m, planned?.kind === 'goal' ? 'today’s part' : planned?.kind === 'trace' ? 'your shape' : 'the route');
    setNotice({ text });
    navigator.vibrate?.(m >= 100 ? [120, 80, 120, 80, 240] : [90, 60, 90]);
    clearTimeout(cheerTimer.current);
    cheerTimer.current = setTimeout(() => setNotice((n) => (n?.text === text ? null : n)), 8000);
  });

  const { segments } = segmentsOf(accepted);
  const last = rec?.last;

  useEffect(() => {
    if (!map) return;
    setLines(map, 'guide-rest', guide?.kind === 'goal' ? guide.rest.map((l) => line(l)) : [], { 'line-color': COLORS.rest, 'line-width': 2, 'line-opacity': 0.3 });
    setLines(map, 'guide-lead', planned ? planned.lead.map((l) => line(l)) : [], { 'line-color': COLORS.link, 'line-width': 3, 'line-dasharray': [1.2, 1.8] });
    setLines(map, 'guide-art', planned ? [multiLine(planned.art)] : [], { 'line-color': COLORS.plan, 'line-width': 8, 'line-opacity': 0.3 });
    setLines(map, 'guide-done', coverage && rec ? [multiLine(coverage.doneLines())] : [], { 'line-color': COLORS.plan, 'line-width': 5 });
    // Following a plan, the whole track shows thin; free art and a drawing walked from here show the pen-down lines.
    const trackLines = planned && !trace ? [accepted.map((f) => [f.lng, f.lat] as [number, number])] : segments;
    setLines(map, 'track', [multiLine(trackLines.filter((l) => l.length > 1))], { 'line-color': COLORS.track, 'line-width': trace ? 4 : planned ? 3 : 6 });
    const start = planned ? (planned.kind === 'goal' ? planned.start : planned.art[0]?.[0]) : undefined;
    setDots(map, 'guide-start', start && !rec ? [point(start)] : [], { 'circle-radius': 7, 'circle-color': COLORS.start, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 });
    setDots(map, 'me', last ? [point([last.lng, last.lat])] : [], { 'circle-radius': 8, 'circle-color': COLORS.me, 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 });
    const key = last ? `${last.lng},${last.lat}` : '';
    if (last && following.current && key !== lastCentred.current) {
      lastCentred.current = key;
      // The first follow of each recording also comes down to street level: it can cut short the
      // zoom to a plan that was still animating, which left the map at city level.
      const sidNow = rec?.session.sid ?? '';
      const zoomIn = zoomedFor.current !== sidNow;
      zoomedFor.current = sidNow;
      map.easeTo({ center: [last.lng, last.lat], ...(zoomIn ? { zoom: Math.max(map.getZoom(), 16) } : {}), duration: 500 });
    }
  });

  const begin = async (u: Unfinished | null) => {
    setNotice(null);
    setResult(null);
    setShareable(null);
    if (source.native) {
      const perms = await Track.requestPermissions({ permissions: ['location', 'notifications'] }).catch(() => null);
      if (perms && perms.location === 'denied') return setNotice(startProblem({ code: 'NO_PERMISSION' }));
    }
    const g = u ? active : wanted;
    const r = new Recorder(source, u?.info ?? null, u?.fixes ?? [], refresh, g ? g.mode : mode);
    try {
      await r.start();
      following.current = true;
      if (!u) {
        recorded.current = g;
        setActive(g);
        if (g) await idbPut('meta', g, GUIDE_KEY).catch(() => undefined);
        else await idbDelete('meta', GUIDE_KEY).catch(() => undefined);
      }
      setRec(r);
      setUnfinished(null);
    } catch (err) {
      setNotice(startProblem(err));
    }
  };

  const restart = () => rec?.start().catch((err) => setNotice(startProblem(err)));

  const startPressed = () => {
    let seen = false;
    try {
      seen = localStorage.getItem(SAFETY_KEY) === '1';
    } catch {
      /* storage unavailable */
    }
    if (seen && (guide?.mode ?? mode) !== 'car') begin(null);
    else setDialog('safety');
  };

  // Sent here by a Start button: start at once, unless a recording is already open.
  useEffect(() => {
    if (!autoStart || !checked) return;
    onAutoStarted();
    if (!recRef.current && !unfinished && wanted) startPressed();
    else if (wanted && wanted !== recorded.current)
      setNotice({ text: 'Your earlier recording is still open. Finish it or throw it away, then start the new one.' });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per press
  }, [autoStart, checked]);

  /** Forget the recording and its guide once saved or thrown away. */
  const close = async (r: Recorder) => {
    await r.discard().catch(() => undefined);
    await idbDelete('meta', GUIDE_KEY).catch(() => undefined);
    setRec(null);
    setActive(null);
    // Keep a route sent here while an older recording was open: it is still to walk.
    if (wanted && wanted === recorded.current) onGuideDone();
    recorded.current = null;
  };

  const stats = (r: Recorder) => {
    const acc = r.accepted;
    const end = acc[acc.length - 1];
    return { acc, walkedM: walkedDistance(acc), durationS: end ? (end.t - r.session.startedAt) / 1000 : 0 };
  };

  const activity = (r: Recorder, a: Omit<Activity, 'id' | 'mode' | 'day' | 'startedAt' | 'durationS' | 'walkedM'>): Activity => {
    const s = stats(r);
    return { id: newId(), mode: r.mode, day: localDay(r.session.startedAt), startedAt: r.session.startedAt, durationS: s.durationS, walkedM: s.walkedM, ...a };
  };

  const finish = async () => {
    if (!rec) return;
    await rec.stop().catch(() => undefined);
    if (guide?.kind === 'goal') await saveGoalDay(rec, guide);
    else setDialog('name');
  };

  const saveGoalDay = async (r: Recorder, g: Extract<Guide, { kind: 'goal' }>) => {
    const { acc, walkedM } = stats(r);
    const split = splitByGuide(acc, g.art);
    const cov = coverageOf(g.art, acc);
    try {
      const goal = await recordDay(g.goalId, g.day, { at: Date.now(), coverage: cov, walkedM, drawn: split.art });
      const act = activity(r, { kind: 'goal', title: `${g.title}, day ${g.day}`, drawnM: artDistance(split.art), coverage: cov, goalId: g.goalId });
      await logActivity(act);
      const walkedDay = goal?.days.find((d) => d.n === g.day);
      let card: CardContent | null = goal && walkedDay ? contentForGoalDay(goal, walkedDay) : null;
      if (goal?.finishedAt && !goal.artId) {
        const item: ArtItem = {
          id: newId(),
          kind: 'goal',
          name: goal.name,
          createdAt: goal.finishedAt,
          mode: goal.mode,
          segments: goal.days.flatMap((d) => d.done?.drawn ?? []),
          shape: goal.shape,
          distanceM: goal.days.reduce((s, d) => s + artDistance(d.done?.drawn ?? []), 0),
          walkedM: goal.days.reduce((s, d) => s + (d.done?.walkedM ?? 0), 0),
          likeness: goal.likeness,
        };
        await saveArt(item);
        await saveGoal({ ...goal, artId: item.id });
        card = contentForArt(item); // the whole finished shape
      }
      const won = await rewardsFor(act);
      await close(r);
      onSaved();
      setShareable(card && withStreak(card, won.inARow));
      const ok = cov >= DAY_DONE_AT;
      setResult({
        good: ok,
        title: goal?.finishedAt ? `${g.title} is finished!` : ok ? `Day ${g.day} done` : `Day ${g.day} is not finished yet`,
        lines: [
          `You drew ${formatPercent(cov)} of today’s part and moved ${formatDistance(walkedM)}.`,
          goal?.finishedAt ? 'The whole shape is in your gallery.' : ok ? 'See your progress in Goals.' : `Draw at least ${formatPercent(DAY_DONE_AT)} of it to count the day. You can try again any time.`,
        ],
        streak: won.streak,
        badges: won.badges,
      });
    } catch {
      setNotice({ text: 'Could not save this day. Is the phone storage full?' });
    }
  };

  const save = async (name: string) => {
    setDialog(null);
    if (!rec) return;
    const { acc, walkedM, durationS } = stats(rec);
    const base = { id: newId(), name, createdAt: rec.session.startedAt, mode: rec.mode, walkedM, durationS };
    let item: ArtItem;
    let act: Activity;
    let res: Result | null = null;
    if (guide?.kind === 'route') {
      const split = splitByGuide(acc, guide.art);
      const cov = coverageOf(guide.art, acc);
      item = { ...base, kind: 'walk', segments: split.art, links: split.travel, distanceM: artDistance(split.art), coverage: cov };
      act = activity(rec, { kind: 'route', title: name, drawnM: item.distanceM, coverage: cov, shape: guide.shape, artId: item.id });
      res = { good: cov >= DAY_DONE_AT, title: `You drew ${formatPercent(cov)} of the route`, lines: [`${formatDistance(item.distanceM)} drawn, ${formatDistance(walkedM)} moved.`] };
    } else if (guide?.kind === 'trace') {
      // The whole walk is the art (pen-down lines); the drawing it followed is kept with it.
      const parts = segmentsOf(acc);
      const cov = coverageOf(guide.art, acc.filter((f) => f.pen), guide.tol);
      const like = traceLikeness(guide.art, parts.segments);
      item = { ...base, kind: 'walk', segments: parts.segments, times: parts.times, shape: guide.art, distanceM: artDistance(parts.segments), coverage: cov, likeness: like };
      act = activity(rec, { kind: 'trace', title: name, drawnM: item.distanceM, coverage: cov, likeness: like, shape: guide.shape, artId: item.id });
      res = {
        good: cov >= DAY_DONE_AT,
        title: `You drew ${formatPercent(cov)} of your shape`,
        lines: [`Your walk looks ${formatPercent(like)} like your drawing.`, `${formatDistance(item.distanceM)} drawn, ${formatDistance(walkedM)} moved.`],
      };
    } else if (guide?.kind === 'challenge') {
      const parts = segmentsOf(acc);
      const s = scoreChallenge({ id: guide.challengeId, name: guide.name, strokes: guide.strokes }, parts.segments);
      item = { ...base, kind: 'walk', segments: parts.segments, times: parts.times, distanceM: artDistance(parts.segments), score: s.score, likeness: s.likeness };
      act = activity(rec, {
        kind: 'challenge',
        title: name,
        drawnM: item.distanceM,
        score: s.score,
        likeness: s.likeness,
        counts: s.counts,
        challengeId: guide.challengeId,
        shape: guide.name,
        artId: item.id,
      });
      res = {
        good: s.counts,
        title: `Score ${s.score} / 1000`,
        lines: [s.counts ? 'It counts for today’s board.' : `Not counted: ${s.reason}`, `Looks ${formatPercent(s.likeness)} like the ${guide.name.toLowerCase()}.`],
      };
    } else {
      const parts = segmentsOf(acc);
      item = { ...base, kind: 'walk', segments: parts.segments, times: parts.times, distanceM: artDistance(parts.segments) };
      act = activity(rec, { kind: 'free', title: name, drawnM: item.distanceM, artId: item.id });
      res = { good: true, title: 'Saved to your gallery', lines: [`${formatDistance(item.distanceM)} drawn, ${formatDistance(walkedM)} moved.`] };
    }
    try {
      await saveArt(item);
      await logActivity(act);
      const won = await rewardsFor(act);
      await close(rec);
      onSaved();
      setShareable(withStreak(contentForArt(item), won.inARow));
      setResult(res && { ...res, streak: won.streak, badges: won.badges });
    } catch {
      setNotice({ text: 'Could not save. Is the phone storage full?' });
    }
  };

  const discard = async () => {
    setDialog(null);
    if (rec) await close(rec);
  };

  const age = last ? Math.round((now - last.t) / 1000) : 0;
  const gps =
    rec?.problem ??
    (!last
      ? 'Looking for GPS…'
      : age > 15
        ? `No GPS reading for ${age} s`
        : last.acc > MAX_ACCURACY_M
          ? `Weak GPS (±${Math.round(last.acc)} m), not drawing`
          : `GPS good (±${Math.round(last.acc)} m)`);

  const batteryHint = source.native && batteryLimited && (
    <p className="muted small">
      Battery saving can stop recording when the screen is off.{' '}
      <button className="btn inline" onClick={openSettings}>
        Allow background activity
      </button>
    </p>
  );
  const curMode = rec?.mode ?? guide?.mode ?? mode;
  const chipIdle = guide
    ? guide.kind === 'challenge'
      ? 'Daily challenge'
      : guide.kind === 'goal'
        ? `Day ${guide.day}`
        : guide.kind === 'trace'
          ? 'Your drawing'
          : 'Follow route'
    : 'Free art';
  const penFree = !guide || guide.kind === 'trace'; // the pen is yours to lift: free art and your own drawing

  return (
    <div className="screen map-screen">
      <MapBox mapRef={ref} error={error} />

      <div className="top-bar">
        <span className="chip">{rec ? gps : chipIdle}</span>
        <button
          className="btn round"
          aria-label="Follow my location"
          onClick={() => {
            following.current = true;
            if (last) map?.easeTo({ center: [last.lng, last.lat] });
          }}
        >
          <LocateIcon />
        </button>
      </div>
      {planned && rec && (
        <div className="corner-map" role="img" aria-label={`Progress: ${formatPercent(frac)} drawn`}>
          <LiveThumb plan={planned.art} lead={planned.lead} done={coverage ? coverage.doneLines() : []} me={last ? [last.lng, last.lat] : null} className="thumb corner" />
        </div>
      )}
      {guide?.kind === 'challenge' && (
        <div className="corner-map" role="img" aria-label={`Shape to walk: ${guide.name}`}>
          <ShapeThumb strokes={guide.strokes} className="thumb corner" />
        </div>
      )}

      <section className="sheet" aria-live="polite">
        {notice && (
          <div className="notice">
            <p>{notice.text}</p>
            {notice.action && (
              <button className="btn inline" onClick={notice.action.run}>
                {notice.action.label}
              </button>
            )}
          </div>
        )}
        {!rec && result && (
          <div className={`result ${result.good ? 'good' : ''}`}>
            <strong>{result.title}</strong>
            {result.lines.map((l) => (
              <p key={l} className="small">
                {l}
              </p>
            ))}
            {result.streak !== undefined && (
              <p className="streak-line">
                <FlameIcon size={18} /> {result.streak > 1 ? `${result.streak} days in a row!` : 'Day 1 of a new streak. Walk or cycle tomorrow for day 2.'}
              </p>
            )}
            {result.badges && result.badges.length > 0 && <NewBadges badges={result.badges} />}
            {shareable && (
              <div className="row">
                <button className="btn primary" onClick={() => setSharing(true)}>
                  <ShareIcon size={18} /> Share picture
                </button>
              </div>
            )}
          </div>
        )}
        {!rec && unfinished && (
          <>
            <p>
              You have an unfinished {active ? active.title.toLowerCase() : 'recording'} ({formatDistance(walkedDistance(unfinished.fixes))}). Carry on with it?
            </p>
            <div className="row">
              <button className="btn primary" onClick={() => begin(unfinished)}>
                Carry on
              </button>
              <button
                className="btn ghost"
                onClick={() => {
                  source.discard(unfinished.info.sid).catch(() => undefined);
                  idbDelete('meta', GUIDE_KEY).catch(() => undefined);
                  setUnfinished(null);
                  setActive(null);
                }}
              >
                Throw away
              </button>
            </div>
          </>
        )}
        {!rec && !unfinished && guide && (
          <>
            <GuideIntro guide={guide} />
            {batteryHint}
            <div className="row">
              <button className="btn primary" onClick={startPressed}>
                {guide.kind === 'goal' ? `Start day ${guide.day}` : guide.kind === 'challenge' ? 'Start the challenge' : START_LABEL[guide.mode]}
              </button>
              <button className="btn ghost" onClick={onGuideDone}>
                Not now
              </button>
            </div>
          </>
        )}
        {!rec && !unfinished && !guide && (
          <>
            <p>Free art: walk, ride or drive, and your path draws on the map. Lift the pen to move without drawing.</p>
            <fieldset className="segmented" aria-label="How are you moving?">
              {MODES.map(({ id, label, Icon }) => (
                <label key={id} className={mode === id ? 'on' : ''}>
                  <input type="radio" name="live-mode" checked={mode === id} onChange={() => setMode(id)} />
                  <Icon size={20} /> {label}
                </label>
              ))}
            </fieldset>
            <p className="muted small">
              {mode === 'car'
                ? 'A passenger holds the phone. Never use it while driving.'
                : source.native
                  ? 'You can lock the phone. The notification shows the distance and has a pen button.'
                  : 'In a browser, keep this page open with the screen on.'}
            </p>
            {batteryHint}
            <button className="btn primary wide" onClick={startPressed}>
              Start drawing
            </button>
          </>
        )}
        {rec && (
          <>
            {planned && (
              <div className="progress-big">
                <div className="row between nowrap">
                  <strong className="big-num">{formatPercent(frac)}</strong>
                  <span className="small">{planned.kind === 'goal' ? `of day ${planned.day}’s part drawn` : planned.kind === 'trace' ? 'of your shape drawn' : 'of the route drawn'}</span>
                </div>
                <span className="bar" role="progressbar" aria-label="Drawn so far" aria-valuenow={Math.round(frac * 100)} aria-valuemin={0} aria-valuemax={100}>
                  <span style={{ width: `${Math.round(frac * 100)}%` }} />
                </span>
              </div>
            )}
            <div className="stats">
              <div>
                <span className="muted small">{planned ? 'Drawing left' : 'Drawn'}</span>
                <strong>{planned ? formatDistance(planArtM * (1 - frac)) : formatDistance(artDistance(segments))}</strong>
              </div>
              <div>
                <span className="muted small">{modeInfo(curMode).moved}</span>
                <strong>{formatDistance(walkedDistance(accepted))}</strong>
              </div>
              <div>
                <span className="muted small">Time</span>
                <strong>{formatDuration((now - rec.session.startedAt) / 1000)}</strong>
              </div>
            </div>
            {rec.running ? (
              <div className="row">
                {penFree && (
                  <button className={`btn ${rec.session.pen ? '' : 'primary'}`} onClick={() => rec.setPen(!rec.session.pen)}>
                    {rec.session.pen ? (
                      <>
                        <PenUpIcon size={18} /> Lift pen
                      </>
                    ) : (
                      <>
                        <PenDownIcon size={18} /> Pen down
                      </>
                    )}
                  </button>
                )}
                <button className="btn primary" onClick={finish}>
                  Finish
                </button>
              </div>
            ) : (
              <div className="row">
                <button className="btn primary" onClick={restart}>
                  Carry on recording
                </button>
                <button className="btn" onClick={finish}>
                  Finish
                </button>
              </div>
            )}
            {penFree && rec.running && !rec.session.pen && <p className="muted small">Pen is up: moving without drawing.</p>}
            {planned && !trace && <p className="muted small">Auto pen: only where you follow the pink line is drawn. It turns solid as you go.</p>}
            {trace && (
              <p className="muted small">
                Follow the pink outline as closely as the streets let you: passing within about {trace.tol} m counts, and it turns solid as you go. Lift the pen to move without drawing.
              </p>
            )}
            {guide?.kind === 'challenge' && <p className="muted small">One unbroken line: the pen stays down. The shape is in the corner.</p>}
          </>
        )}
      </section>

      {sharing && shareable && <ShareCard content={shareable} onClose={() => setSharing(false)} />}
      {dialog === 'safety' && (
        <Dialog title="Before you start" onClose={() => setDialog(null)}>
          <ul className="dialog-body list">
            {curMode === 'car' ? (
              <>
                <li>A passenger holds the phone. The driver never touches it.</li>
                <li>Follow traffic rules; the drawing is not worth a risky turn.</li>
              </>
            ) : (
              <>
                <li>Watch the road, not the screen. Stop before you look at the map.</li>
                <li>Only use paths and roads you would normally {curMode === 'bike' ? 'ride' : 'walk'} on, and cross at crossings.</li>
                <li>Go in daylight or well-lit areas, and tell someone where you are going.</li>
              </>
            )}
            {source.native && <li>Don’t swipe the app away from recent apps while recording.</li>}
          </ul>
          {batteryHint}
          <div className="row end">
            <button
              className="btn primary"
              onClick={() => {
                try {
                  localStorage.setItem(SAFETY_KEY, '1');
                } catch {
                  /* storage unavailable */
                }
                setDialog(null);
                begin(null);
              }}
            >
              I understand, start
            </button>
          </div>
        </Dialog>
      )}
      {dialog === 'name' && rec && (
        <NameDialog
          title="Save to your gallery"
          initial={
            guide?.kind === 'challenge'
              ? `${guide.name} challenge`
              : guide?.kind === 'route'
                ? `${guide.title} walk`
                : guide?.kind === 'trace'
                  ? `${guide.shape ?? 'Drawing'} ${NOUN[rec.mode]}`
                  : `${modeInfo(rec.mode).label} ${formatDistance(artDistance(segments))}`
          }
          confirm="Save"
          onDone={save}
          onCancel={() => setDialog('discard')}
        />
      )}
      {dialog === 'discard' && (
        <ConfirmDialog
          title="Throw this recording away?"
          body="It will not be saved."
          confirm="Throw away"
          danger
          onConfirm={discard}
          onCancel={() => setDialog('name')}
        />
      )}
    </div>
  );
}

function GuideIntro({ guide }: { guide: Guide }) {
  if (guide.kind === 'challenge') {
    return (
      <div className="row nowrap">
        <ShapeThumb strokes={guide.strokes} className="thumb small" />
        <div>
          <strong>Today’s shape: {guide.name}</strong>
          <p className="small muted">
            Walk it anywhere, freehand and in one go, {CHALLENGE_RULES.minM / 1000}–{CHALLENGE_RULES.maxM / 1000} km. The map won’t show it: draw it from memory.
          </p>
        </div>
      </div>
    );
  }
  if (guide.kind === 'trace') {
    return (
      <>
        <strong>{guide.title}, from where you are</strong>
        <p className="small muted">
          Your drawing is on the map, starting at the green dot. Walk along the pink outline as closely as the streets let you: your whole walk is drawn, and you see how
          much of the shape you’ve covered.
        </p>
      </>
    );
  }
  if (guide.kind === 'goal') {
    return (
      <>
        <strong>
          {guide.title}: day {guide.day}
        </strong>
        <p className="small muted">Walk the grey dashes to the pink part, draw it, then carry on along the dashes. Your line draws itself only on the pink part.</p>
      </>
    );
  }
  return (
    <>
      <strong>{guide.title}</strong>
      <p className="small muted">Go to the green dot and follow the pink line. Grey dashes are for getting from one part to the next without drawing.</p>
    </>
  );
}
