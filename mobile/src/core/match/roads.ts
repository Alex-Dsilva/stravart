import { idbGet, idbPut } from '../../data/db';
import { overpassQuery, parseOverpass, type BBox, type Mode, type Way } from './osm';

/**
 * Development road source: the public Overpass API, cached on the phone for a week.
 * Fine for testing by one person; replaced by prebuilt road files before testers join
 * (the public servers ask apps to keep traffic very low).
 */
const ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const WEEK_MS = 7 * 24 * 3600 * 1000;
const STEP = 0.01; // degrees; snapping lets nearby searches share one download

export function snapBBox(b: BBox): BBox {
  const down = (v: number) => Math.floor(v / STEP) * STEP;
  const up = (v: number) => Math.ceil(v / STEP) * STEP;
  return [down(b[0]), down(b[1]), up(b[2]), up(b[3])];
}

export async function fetchWays(mode: Mode, bbox: BBox): Promise<Way[]> {
  const area = snapBBox(bbox);
  const key = `${mode}:${area.map((v) => v.toFixed(2)).join(',')}`;
  const hit = await idbGet<{ t: number; ways: Way[] }>('roads', key).catch(() => undefined);
  if (hit && Date.now() - hit.t < WEEK_MS) return hit.ways;

  let lastError: unknown;
  for (const url of ENDPOINTS) {
    try {
      const res = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: overpassQuery(mode, area) }) });
      if (!res.ok) throw new Error(`road server answered ${res.status}`);
      const json = await res.json();
      if (typeof json.remark === 'string' && /error|timed out/i.test(json.remark)) throw new Error(json.remark);
      const ways = parseOverpass(json);
      await idbPut('roads', { t: Date.now(), ways }, key).catch(() => undefined);
      return ways;
    } catch (err) {
      lastError = err;
    }
  }
  console.warn('Road download failed', lastError);
  throw new Error('Could not download roads. Check the internet connection and try again.');
}
