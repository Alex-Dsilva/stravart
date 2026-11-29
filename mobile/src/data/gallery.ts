import type { LngLat } from '../core/geo';
import type { Mode } from '../core/match/osm';
import { idbAll, idbDelete, idbPut } from './db';

/** One piece of art in the on-phone gallery. */
export interface ArtItem {
  id: string;
  /** route: planned from a drawing · walk: recorded with GPS · goal: a finished multi-day goal · collage: made from parts */
  kind: 'route' | 'walk' | 'goal' | 'collage';
  name: string;
  createdAt: number;
  mode: Mode;
  segments: LngLat[][]; // the art (pen down); a walk has one segment per pen-down stretch
  links?: LngLat[][]; // pen-up parts (walking between lines), shown as grey dashes
  times?: number[][]; // walk only, epoch ms per point
  shape?: LngLat[] | LngLat[][]; // the drawing as placed on the map (one line in older items)
  distanceM: number; // drawn length
  walkedM?: number; // everything moved, pen up included
  durationS?: number;
  likeness?: number;
  score?: number; // daily challenge, 0–1000
  coverage?: number; // share of a planned line that was walked, 0–1
}

/** The placed drawing as a list of lines, whatever version saved it. */
export function shapeLines(item: Pick<ArtItem, 'shape'>): LngLat[][] {
  const s = item.shape;
  if (!s || s.length === 0) return [];
  return typeof s[0][0] === 'number' ? [s as LngLat[]] : (s as LngLat[][]);
}

export function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function listArt(): Promise<ArtItem[]> {
  return (await idbAll<ArtItem>('gallery')).sort((a, b) => b.createdAt - a.createdAt);
}

export const saveArt = (item: ArtItem) => idbPut('gallery', item);

export const deleteArt = async (id: string) => {
  await idbDelete('gallery', id);
};
