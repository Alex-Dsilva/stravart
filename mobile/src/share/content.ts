import type { LngLat } from '../core/geo';
import type { ArtItem } from '../data/gallery';
import { dayComplete, type Goal, type GoalDay } from '../data/goals';
import { formatDistance, formatDuration, formatPercent } from '../util/format';

/** The app's name on every card (a working title until the store listing is made). */
export const APP_NAME = 'GPS Art';
/** The store link printed on cards; empty until the app is on Google Play. */
export const APP_LINK = '';

export interface Stat {
  label: string;
  value: string;
}

/** What a share card says and shows, whatever its background. */
export interface CardContent {
  title: string;
  subtitle: string; // what and when: "Walked · 30 Nov 2026"
  caption: string; // a line of motivation; the person can change it
  lines: LngLat[][]; // the art, drawn bright
  faint?: LngLat[][]; // the whole plan or drawing, drawn faint behind
  dashed?: LngLat[][]; // walking between lines without drawing
  stats: Stat[]; // at most three
  fileName: string;
  /** False for art with no real place (a collage): no map background. */
  mappable: boolean;
}

const day = (ms: number) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }).format(ms);
const MOVED = { walk: 'Walked', bike: 'Cycled', car: 'Driven' } as const;
const ON = { walk: 'with my walk', bike: 'on my bike', car: 'on a drive' } as const;

/** A file name made from the art's name: "Heart walk" → heart-walk.jpg. */
export function fileNameFor(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  return `${slug || 'gps-art'}.jpg`;
}

const shapeLines = (item: ArtItem): LngLat[][] | undefined =>
  item.shape === undefined ? undefined : Array.isArray(item.shape[0]?.[0]) ? (item.shape as LngLat[][]) : [item.shape as LngLat[]];

export function contentForArt(item: ArtItem): CardContent {
  const base = { title: item.name, lines: item.segments, fileName: fileNameFor(item.name), mappable: item.kind !== 'collage' };
  const moved = item.walkedM !== undefined && item.walkedM > item.distanceM + 50 ? [{ label: 'Moved', value: formatDistance(item.walkedM) }] : [];
  const time = item.durationS ? [{ label: 'Time', value: formatDuration(item.durationS) }] : [];
  if (item.kind === 'route') {
    return {
      ...base,
      subtitle: `Route to ${item.mode === 'walk' ? 'walk' : item.mode === 'bike' ? 'cycle' : 'drive'} · ${day(item.createdAt)}`,
      caption: 'Who’s coming to draw this with me?',
      faint: shapeLines(item),
      dashed: item.links,
      stats: [{ label: 'Distance', value: formatDistance(item.distanceM) }, ...(item.likeness !== undefined ? [{ label: 'Likeness', value: formatPercent(item.likeness) }] : [])],
    };
  }
  if (item.kind === 'goal') {
    return {
      ...base,
      subtitle: `Goal finished · ${day(item.createdAt)}`,
      caption: 'Bit by bit, day by day. Done!',
      faint: shapeLines(item),
      stats: [{ label: 'Drawn', value: formatDistance(item.distanceM) }, ...moved],
    };
  }
  if (item.kind === 'collage') {
    return { ...base, subtitle: `Collage · ${day(item.createdAt)}`, caption: 'Made from pieces of my walks.', stats: [] };
  }
  // A walk: free art, a followed route, or the daily challenge.
  const subtitle = `${MOVED[item.mode]} · ${day(item.createdAt)}`;
  if (item.score !== undefined) {
    return {
      ...base,
      subtitle,
      caption: `Today’s challenge: ${item.score} points.`,
      stats: [{ label: 'Score', value: String(item.score) }, ...(item.likeness !== undefined ? [{ label: 'Likeness', value: formatPercent(item.likeness) }] : []), { label: 'Distance', value: formatDistance(item.distanceM) }],
    };
  }
  if (item.coverage !== undefined) {
    return {
      ...base,
      subtitle,
      caption: item.coverage >= 0.9 ? 'Walked my shape!' : `Walked ${formatPercent(item.coverage)} of my shape.`,
      dashed: item.links,
      stats: [{ label: 'Drawn', value: formatPercent(item.coverage) }, ...moved, ...time].slice(0, 3),
    };
  }
  return {
    ...base,
    subtitle,
    caption: `Drew this ${ON[item.mode]}.`,
    stats: [{ label: 'Drawn', value: formatDistance(item.distanceM) }, ...time, ...moved].slice(0, 3),
  };
}

/** The walking streak added to a card's suggested words, from 2 days in a row: "… 5 days in a row!" */
export function withStreak(c: CardContent, daysInARow: number): CardContent {
  return daysInARow >= 2 ? { ...c, caption: `${c.caption} ${daysInARow} days in a row!` } : c;
}

/** A card for one day of a goal, finished or not. */
export function contentForGoalDay(goal: Goal, d: GoalDay): CardContent {
  const done = d.done;
  const drawn = done?.drawn ?? [];
  const daysDone = goal.days.filter(dayComplete).length;
  return {
    title: goal.name,
    subtitle: `Day ${d.n} of ${goal.days.length} · ${day(done?.at ?? Date.now())}`,
    caption: dayComplete(d) ? `Day ${d.n} done. ${daysDone === goal.days.length ? 'The whole shape is drawn!' : 'One part closer.'}` : `Day ${d.n}: on my way.`,
    lines: drawn,
    faint: goal.days.flatMap((x) => x.art),
    stats: [
      { label: 'Today drawn', value: formatPercent(done?.coverage ?? 0) },
      ...(done ? [{ label: 'Moved', value: formatDistance(done.walkedM) }] : []),
      { label: 'Days done', value: `${daysDone}/${goal.days.length}` },
    ],
    fileName: fileNameFor(`${goal.name} day ${d.n}`),
    mappable: true,
  };
}
