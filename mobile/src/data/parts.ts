import type { LngLat } from '../core/geo';
import { idbAll, idbDelete, idbPut } from './db';

/** A stretch collected from a walk or route, to build collages with. */
export interface Part {
  id: string;
  name: string;
  createdAt: number;
  lines: LngLat[][];
  lengthM: number;
  fromArt?: string;
}

export async function listParts(): Promise<Part[]> {
  return (await idbAll<Part>('parts')).sort((a, b) => b.createdAt - a.createdAt);
}

export const savePart = (p: Part) => idbPut('parts', p);

export const deletePart = async (id: string) => {
  await idbDelete('parts', id);
};
