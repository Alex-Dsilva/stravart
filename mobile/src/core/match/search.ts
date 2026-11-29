import { cleanDrawing } from '../cleanup';
import { startMatch } from './client';
import { GOAL_LIKENESS, searchArea, type MatchedRoute, type MatchRequest, type Stage } from './matcher';

/**
 * A route search as the person sees it. The drawing is searched as drawn. A cleaned-up copy of
 * the drawing (shake smoothed out, see cleanup.ts) is searched too, on the same streets, when no
 * option is alike enough: as soon as the quick first pass falls short (alongside the deeper
 * search), when the search ends short, or when it is still going after `CLEAN_AFTER_MS`. The
 * person gets whichever set of routes looks more alike, with the other one a tap away. If the
 * drawing as drawn reaches the goal after all, the copy is not needed and is stopped.
 */
export const CLEAN_AFTER_MS = 35_000;

export interface Found {
  routes: MatchedRoute[];
  /** These routes follow the cleaned-up copy of the drawing. */
  cleaned: boolean;
}

export interface Outcome {
  shown: Found;
  /** The other set, when both searches found routes. */
  other?: Found;
  /** The cleaned-up search is still running; a final outcome follows. */
  pending: boolean;
}

export interface Handlers {
  progress: (stage: Stage, frac: number, best?: number) => void;
  /** The best options so far of the search for the drawing as drawn. */
  partial: (routes: MatchedRoute[]) => void;
  /** The cleaned-up copy is being searched too. */
  cleaning: () => void;
  /** Routes to show; comes twice when the cleaned-up search finishes last (first with `pending`). */
  done: (o: Outcome) => void;
  error: (message: string) => void;
}

const bestOf = (routes: MatchedRoute[] | null | undefined) => (routes?.length ? Math.max(...routes.map((r) => r.likeness)) : 0);

export function findRoutes(req: MatchRequest, on: Handlers, opts: { cleanAfterMs?: number; start?: typeof startMatch } = {}) {
  const start = opts.start ?? startMatch;
  const base: MatchRequest = { ...req, area: req.area ?? searchArea(req) };
  let stage: Stage = 'roads';
  let drawn: MatchedRoute[] | null = null; // final routes of each search
  let drawnSoFar: MatchedRoute[] = [];
  let cleaned: MatchedRoute[] | null = null;
  let cleanedSoFar: MatchedRoute[] = [];
  let second: ReturnType<typeof startMatch> | null = null;
  let due = false; // the cleaned-up search waits for the streets
  let over = false; // finished, stopped or failed: late messages are ignored

  /** Show the better of the two sets (ties go to the drawing as drawn). */
  const present = (a: MatchedRoute[] | null, b: MatchedRoute[] | null, pending: boolean) => {
    const sets: Found[] = [];
    if (a?.length) sets.push({ routes: a, cleaned: false });
    if (b?.length) sets.push({ routes: b, cleaned: true });
    if (!pending) {
      over = true;
      clearTimeout(timer);
    }
    if (sets.length === 0) return on.error('Could not trace this shape here. Try another spot or distance.');
    if (sets.length === 2 && bestOf(sets[1].routes) > bestOf(sets[0].routes)) sets.reverse();
    on.done({ shown: sets[0], other: sets[1], pending });
  };

  const startCleaned = () => {
    if (over || second || bestOf(drawn ?? drawnSoFar) >= GOAL_LIKENESS) return;
    if (stage === 'roads') {
      due = true;
      return;
    }
    const tidy = cleanDrawing(req.strokes);
    if (!tidy.changed) return;
    second = start({ ...base, strokes: tidy.strokes }, () => {}, (r) => (cleanedSoFar = r));
    on.cleaning();
    second.result.then(
      (r) => {
        if (over) return;
        cleaned = r;
        if (drawn) present(drawn, r, false);
        else if (bestOf(r) >= GOAL_LIKENESS) {
          first.cancel(); // the cleaned-up copy is alike enough: no need to wait
          present(drawnSoFar, r, false);
        }
      },
      () => {
        if (over) return;
        cleaned = []; // a failed second try changes nothing
        if (drawn) present(drawn, null, false);
      },
    );
  };

  const timer = setTimeout(startCleaned, opts.cleanAfterMs ?? CLEAN_AFTER_MS);
  const first = start(
    base,
    (s, frac, best) => {
      if (over) return;
      const deeper = s === 'deep' && stage !== 'deep'; // the first pass found nothing alike enough
      stage = s;
      if ((due && s !== 'roads') || deeper) {
        due = false;
        startCleaned();
      }
      on.progress(s, frac, best);
    },
    (r) => {
      drawnSoFar = r;
      if (!over) on.partial(r);
    },
  );
  first.result.then(
    (r) => {
      if (over) return;
      drawn = r;
      if (bestOf(r) >= GOAL_LIKENESS) {
        second?.cancel(); // alike enough as drawn: the copy is not needed
        return present(r, null, false);
      }
      startCleaned(); // ended short: try the copy now if it is not running yet
      if (second && !cleaned) present(r, null, true);
      else present(r, cleaned, false);
    },
    (err: Error) => {
      if (over || err.name === 'AbortError') return;
      over = true;
      clearTimeout(timer);
      second?.cancel();
      on.error(err.message);
    },
  );

  return {
    /** Stop both searches; nothing more is reported. */
    cancel: () => {
      over = true;
      clearTimeout(timer);
      first.cancel();
      second?.cancel();
    },
    /** Stop now and show the best routes found so far. */
    takeSoFar: () => {
      if (over) return;
      const a = drawn ?? drawnSoFar;
      const b = cleaned ?? cleanedSoFar;
      first.cancel();
      second?.cancel();
      present(a, b, false);
    },
  };
}
