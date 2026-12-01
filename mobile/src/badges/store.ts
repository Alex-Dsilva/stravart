import { listActivity } from '../data/activity';
import { idbGet, idbPut } from '../data/db';
import { listArt } from '../data/gallery';
import { listGoals } from '../data/goals';
import { localDay } from '../util/days';
import { BADGES, evaluate, type BadgeDef, type Derived, type History, type Progress } from './badges';

const KEY = 'badges'; // in the meta store

/** Earned badges as stored on the phone, by id: kept for good once earned. */
export type Earned = Record<string, { at: number; seen: boolean }>;

/** The stored badges plus any the history earns now (marked not seen yet). */
export function mergeEarned(stored: Earned, derived: Map<string, Derived>): { next: Earned; added: string[] } {
  const next: Earned = { ...stored };
  const added: string[] = [];
  for (const [id, d] of derived) {
    if (d.at === undefined || next[id]) continue;
    next[id] = { at: d.at, seen: false };
    added.push(id);
  }
  return { next, added };
}

export interface BadgeView {
  def: BadgeDef;
  earnedAt?: number;
  /** Earned, but not shown to the person yet. */
  isNew: boolean;
  progress?: Progress;
  shapes?: string[];
}

export interface BadgeReport {
  badges: BadgeView[]; // all of them, in display order
  added: BadgeView[]; // earned since the last check
  history: History;
}

/** Work out the badges from everything saved, and store any newly earned ones. */
export async function syncBadges(today = localDay()): Promise<BadgeReport> {
  const [activities, goals, art, stored] = await Promise.all([listActivity(), listGoals(), listArt(), idbGet<Earned>('meta', KEY)]);
  const history = { activities, goals, art };
  const derived = evaluate(history, today);
  const { next, added } = mergeEarned(stored ?? {}, derived);
  if (added.length) await idbPut('meta', next, KEY);
  const badges = BADGES.map((def): BadgeView => {
    const e = next[def.id];
    const d = derived.get(def.id) ?? {};
    return { def, earnedAt: e?.at, isNew: Boolean(e && !e.seen), progress: e ? undefined : d.progress, shapes: d.shapes };
  });
  return { badges, added: badges.filter((b) => added.includes(b.def.id)), history };
}

/** Remember that these badges have been shown. */
export async function markSeen(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const stored = (await idbGet<Earned>('meta', KEY)) ?? {};
  let changed = false;
  for (const id of ids) {
    if (stored[id] && !stored[id].seen) {
      stored[id] = { ...stored[id], seen: true };
      changed = true;
    }
  }
  if (changed) await idbPut('meta', stored, KEY);
}
