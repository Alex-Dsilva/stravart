import type { LngLat } from '../geo';

export type Mode = 'walk' | 'bike' | 'car';

/** One OpenStreetMap way: node ids and their coordinates (same length). */
export interface Way {
  id: number;
  tags: Record<string, string>;
  nodes: number[];
  coords: (LngLat | null)[];
}

/** [south, west, north, east] in degrees. */
export type BBox = [number, number, number, number];

const KEEP_TAGS = [
  'highway', 'access', 'foot', 'bicycle', 'motor_vehicle', 'motorcar', 'vehicle',
  'oneway', 'oneway:bicycle', 'junction', 'cycleway', 'area',
];

const NOT_FOR_WALKING = 'motorway|motorway_link|construction|proposed|abandoned|platform|raceway|bus_guideway|busway|elevator|escape|corridor|via_ferrata|rest_area|services';
const BIKE_ROADS = 'cycleway|residential|living_street|service|unclassified|tertiary|tertiary_link|secondary|secondary_link|primary|primary_link|trunk|trunk_link|road|track';
const BIKE_PATHS = 'path|footway|pedestrian|bridleway';
const CAR_ROADS = 'motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|unclassified|residential|living_street|road';

/** Big areas skip the smallest street types for bikes and cars, to keep downloads small. */
const BIG_AREA_KM2 = 80;
const BIKE_ROADS_BIG = 'cycleway|residential|living_street|unclassified|tertiary|tertiary_link|secondary|secondary_link|primary|primary_link|trunk|trunk_link|road';
const CAR_ROADS_BIG = 'motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|unclassified';

export function areaKm2(b: BBox): number {
  const h = (b[2] - b[0]) * 111.2;
  const w = (b[3] - b[1]) * 111.2 * Math.cos((((b[0] + b[2]) / 2) * Math.PI) / 180);
  return h * w;
}

/** Overpass QL for the ways a mode may use inside a bounding box. */
export function overpassQuery(mode: Mode, b: BBox): string {
  const bb = b.map((v) => v.toFixed(5)).join(',');
  const big = areaKm2(b) > BIG_AREA_KM2;
  let body: string;
  if (mode === 'walk') {
    body = `way["highway"]["highway"!~"^(${NOT_FOR_WALKING})$"]["area"!="yes"](${bb});`;
  } else if (mode === 'bike') {
    body =
      `(way["highway"~"^(${big ? BIKE_ROADS_BIG : BIKE_ROADS})$"]["area"!="yes"](${bb});` +
      `way["highway"~"^(${BIKE_PATHS})$"]["bicycle"~"^(yes|designated|permissive)$"](${bb}););`;
  } else {
    body = `way["highway"~"^(${big ? CAR_ROADS_BIG : CAR_ROADS})$"]["area"!="yes"](${bb});`;
  }
  return `[out:json][timeout:120];${body}out body geom qt;`;
}

interface OverpassElement {
  type: string;
  id: number;
  tags?: Record<string, string>;
  nodes?: number[];
  geometry?: ({ lat: number; lon: number } | null)[];
}

/** Keep only what routing needs from an Overpass JSON response. */
export function parseOverpass(json: { elements?: OverpassElement[] }): Way[] {
  const ways: Way[] = [];
  for (const el of json.elements ?? []) {
    if (el.type !== 'way' || !el.nodes || !el.geometry || el.nodes.length !== el.geometry.length) continue;
    const tags: Record<string, string> = {};
    for (const k of KEEP_TAGS) {
      const v = el.tags?.[k];
      if (v !== undefined) tags[k] = v;
    }
    ways.push({ id: el.id, tags, nodes: el.nodes, coords: el.geometry.map((g) => (g ? [g.lon, g.lat] : null)) });
  }
  return ways;
}

export interface Access {
  fwd: boolean; // allowed in the way's drawing direction
  back: boolean; // allowed against it
  mult: number; // cost multiplier: >1 means "avoid if there is a nicer road"
}

const DENY = new Set(['no', 'private', 'military', 'agricultural', 'forestry']);
const ALLOW = new Set(['yes', 'designated', 'permissive', 'destination', 'official', 'customers', 'delivery']);

/** The most specific tag that says yes or no wins; otherwise `fallback`. */
function permitted(tags: Record<string, string>, keys: string[], fallback: boolean): boolean {
  for (const k of keys) {
    const v = tags[k];
    if (v === undefined) continue;
    if (DENY.has(v)) return false;
    if (ALLOW.has(v)) return true;
  }
  return fallback;
}

function direction(value: string | undefined, impliedOneway: boolean): { fwd: boolean; back: boolean } {
  if (value === 'yes' || value === 'true' || value === '1') return { fwd: true, back: false };
  if (value === '-1' || value === 'reverse') return { fwd: false, back: true };
  if (value === 'no' || value === 'false' || value === '0') return { fwd: true, back: true };
  return impliedOneway ? { fwd: true, back: false } : { fwd: true, back: true };
}

const WALK_MULT: Record<string, number> = { trunk: 1.6, trunk_link: 1.6, primary: 1.25, primary_link: 1.25, secondary: 1.1, steps: 1.3 };
const BIKE_MULT: Record<string, number> = { trunk: 1.8, trunk_link: 1.8, primary: 1.3, primary_link: 1.3, secondary: 1.1, track: 1.2 };
const CAR_MULT: Record<string, number> = { living_street: 1.3, service: 1.3 };

/** Can `mode` use this way, in which directions, and how much to avoid it. */
export function wayAccess(tags: Record<string, string>, mode: Mode): Access | null {
  const hw = tags.highway;
  if (!hw || tags.area === 'yes') return null;
  const roundabout = tags.junction === 'roundabout' || tags.junction === 'circular';

  if (mode === 'walk') {
    if (new RegExp(`^(${NOT_FOR_WALKING})$`).test(hw)) return null;
    if (!permitted(tags, ['foot', 'access'], true)) return null;
    return { fwd: true, back: true, mult: WALK_MULT[hw] ?? 1 };
  }

  if (mode === 'bike') {
    const road = new RegExp(`^(${BIKE_ROADS})$`).test(hw);
    const path = new RegExp(`^(${BIKE_PATHS})$`).test(hw);
    if (!road && !path) return null;
    if (!permitted(tags, ['bicycle', 'vehicle', 'access'], road)) return null;
    const contraflow = /^opposite/.test(tags.cycleway ?? '');
    const dir = contraflow ? { fwd: true, back: true } : direction(tags['oneway:bicycle'] ?? tags.oneway, roundabout);
    return { ...dir, mult: BIKE_MULT[hw] ?? 1 };
  }

  if (!new RegExp(`^(${CAR_ROADS})$`).test(hw)) return null;
  if (!permitted(tags, ['motorcar', 'motor_vehicle', 'vehicle', 'access'], true)) return null;
  const dir = direction(tags.oneway, roundabout || hw === 'motorway' || hw === 'motorway_link');
  return { ...dir, mult: CAR_MULT[hw] ?? 1 };
}
