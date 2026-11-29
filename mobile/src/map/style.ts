import type { StyleSpecification } from 'maplibre-gl';

export const STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

/**
 * Zoomed out further than this, the map would show the national outline. India
 * prosecutes incorrect depictions of its borders, so the app only shows city scale.
 */
export const MIN_ZOOM = 10;

type Layer = StyleSpecification['layers'][number] & { 'source-layer'?: string; filter?: unknown };

const selectsClass = (filter: unknown, cls: string) => JSON.stringify(filter ?? null).includes(`["==",["get","class"],"${cls}"]`);

/** True for layers that draw country/state borders or country/state names. */
export function isBorderLayer(layer: Layer): boolean {
  if (layer['source-layer'] === 'boundary' || /boundary/i.test(layer.id)) return true;
  if (layer['source-layer'] !== 'place') return false;
  return /country|state|continent/i.test(layer.id) || ['country', 'state', 'continent'].some((c) => selectsClass(layer.filter, c));
}

export function sanitizeStyle(style: StyleSpecification): StyleSpecification {
  return { ...style, layers: style.layers.filter((l) => !isBorderLayer(l as Layer)) };
}

let cached: Promise<StyleSpecification> | null = null;

export function loadStyle(): Promise<StyleSpecification> {
  cached ??= fetch(STYLE_URL)
    .then((r) => {
      if (!r.ok) throw new Error(`Map style failed to load (${r.status})`);
      return r.json() as Promise<StyleSpecification>;
    })
    .then(sanitizeStyle)
    .catch((err) => {
      cached = null;
      throw err;
    });
  return cached;
}
