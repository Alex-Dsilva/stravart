import type { Mode } from '../core/match/osm';
import { idbAll, idbPut } from './db';

/** One finished recording, for scores and health stats. Stays on the phone. */
export interface Activity {
  id: string;
  /** trace: your own drawing walked from where you stood, without a street search */
  kind: 'free' | 'route' | 'trace' | 'goal' | 'challenge';
  mode: Mode;
  day: string; // local date, YYYY-MM-DD
  startedAt: number;
  durationS: number;
  walkedM: number; // everything moved
  drawnM: number; // pen down
  title: string;
  score?: number; // challenge, 0–1000
  likeness?: number;
  coverage?: number; // route, trace or goal day: share of the planned line walked
  counts?: boolean; // challenge: within the rules
  challengeId?: string;
  /** Which of the app's shapes this was, when known ("Heart"): the challenge's, or the drawing a route or trace followed. */
  shape?: string;
  goalId?: string;
  artId?: string;
}

export const logActivity = (a: Activity) => idbPut('activity', a);

export async function listActivity(): Promise<Activity[]> {
  return (await idbAll<Activity>('activity')).sort((a, b) => b.startedAt - a.startedAt);
}
