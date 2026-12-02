import { useEffect, useRef, useState } from 'react';
import { AttributionControl, LngLatBounds, Map as MlMap, setWorkerUrl, type GeoJSONSource, type LineLayerSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// MapLibre 6 works out its worker's address at runtime, which bundlers cannot follow.
// Ship the (self-contained) worker file as an asset and point MapLibre at it.
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import type { LngLat } from '../core/geo';
import { loadStyle, MIN_ZOOM } from './style';

setWorkerUrl(maplibreWorkerUrl);

const VIEW_KEY = 'gps-art:last-view';
const BENGALURU: LngLat = [77.5946, 12.9716];

/** Last map view, so every screen opens where the person last looked. */
function readView(): { center: LngLat; zoom: number } {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? '');
    if (Array.isArray(v.center) && typeof v.zoom === 'number') return v;
  } catch {
    /* no saved view */
  }
  return { center: BENGALURU, zoom: 13 };
}

function saveView(map: MlMap) {
  try {
    localStorage.setItem(VIEW_KEY, JSON.stringify({ center: map.getCenter().toArray(), zoom: map.getZoom() }));
  } catch {
    /* storage unavailable */
  }
}

/** A MapLibre map in a div. `map` is null until the style has loaded. */
export function useMap() {
  const ref = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MlMap | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let instance: MlMap | null = null;
    let disposed = false;
    loadStyle()
      .then((style) => {
        if (disposed || !ref.current) return;
        const view = readView();
        instance = new MlMap({
          container: ref.current,
          style,
          center: view.center,
          zoom: Math.max(view.zoom, MIN_ZOOM),
          minZoom: MIN_ZOOM,
          maxPitch: 0,
          dragRotate: false,
          pitchWithRotate: false,
          touchPitch: false,
          renderWorldCopies: false,
          attributionControl: false,
        });
        // Top right, below the top bar: the bottom sheet would hide the required credits.
        const credits = new AttributionControl({ compact: true });
        instance.addControl(credits, 'top-right');
        // MapLibre opens the credits at first and only folds them on a finger drag; fold them to the (i).
        instance.once('idle', credits._updateCompactMinimize);
        instance.touchZoomRotate.disableRotation();
        const m = instance;
        if (import.meta.env.DEV) (window as unknown as { __map?: MlMap }).__map = m; // for automated UI checks
        m.on('load', () => !disposed && setMap(m));
        m.on('moveend', () => saveView(m));
      })
      .catch((err: Error) => !disposed && setError(err.message));
    return () => {
      disposed = true;
      instance?.remove();
    };
  }, []);

  return { ref, map, error };
}

type Feature =
  | { type: 'Feature'; properties: Record<string, unknown>; geometry: { type: 'LineString'; coordinates: LngLat[] } }
  | { type: 'Feature'; properties: Record<string, unknown>; geometry: { type: 'MultiLineString'; coordinates: LngLat[][] } }
  | { type: 'Feature'; properties: Record<string, unknown>; geometry: { type: 'Point'; coordinates: LngLat } };

export const line = (coordinates: LngLat[], properties: Record<string, unknown> = {}): Feature => ({
  type: 'Feature',
  properties,
  geometry: { type: 'LineString', coordinates },
});

export const multiLine = (coordinates: LngLat[][], properties: Record<string, unknown> = {}): Feature => ({
  type: 'Feature',
  properties,
  geometry: { type: 'MultiLineString', coordinates },
});

export const point = (coordinates: LngLat, properties: Record<string, unknown> = {}): Feature => ({
  type: 'Feature',
  properties,
  geometry: { type: 'Point', coordinates },
});

/** Create (once) or update a GeoJSON source with a line layer. */
export function setLines(
  map: MlMap,
  id: string,
  features: Feature[],
  paint: LineLayerSpecification['paint'],
  layout: LineLayerSpecification['layout'] = { 'line-cap': 'round', 'line-join': 'round' },
) {
  const data = { type: 'FeatureCollection' as const, features };
  const src = map.getSource(id) as GeoJSONSource | undefined;
  if (src) src.setData(data);
  else {
    map.addSource(id, { type: 'geojson', data });
    map.addLayer({ id, type: 'line', source: id, paint, layout });
  }
}

/** Create (once) or update a GeoJSON source with a circle layer. */
export function setDots(map: MlMap, id: string, features: Feature[], paint: Record<string, unknown>) {
  const data = { type: 'FeatureCollection' as const, features };
  const src = map.getSource(id) as GeoJSONSource | undefined;
  if (src) src.setData(data);
  else {
    map.addSource(id, { type: 'geojson', data });
    map.addLayer({ id, type: 'circle', source: id, paint });
  }
}

/** Room around fitted lines: the top bar and the map credits above, the bottom sheet below. */
export const FIT_PADDING = { top: 150, bottom: 300, left: 40, right: 40 };

export function fitTo(map: MlMap, coords: LngLat[], padding: { top: number; bottom: number; left: number; right: number } = FIT_PADDING) {
  if (coords.length === 0) return;
  const b = new LngLatBounds(coords[0], coords[0]);
  for (const c of coords) b.extend(c);
  map.fitBounds(b, { padding, duration: 600, maxZoom: 17 });
}

export function MapBox({ mapRef, error }: { mapRef: React.RefObject<HTMLDivElement | null>; error: string | null }) {
  return (
    <div className="map-wrap">
      <div ref={mapRef} className="map" />
      {error && <div className="map-error">Map could not load: {error}</div>}
    </div>
  );
}
