import { LngLatBounds, Map as MlMap } from 'maplibre-gl';
import type { LngLat, XY } from '../core/geo';
import { loadStyle } from '../map/style';

/**
 * The art's streets as a picture for a share card: a hidden map the size of the card, fitted
 * so the art stays clear of the card's words, read back once every tile has been drawn.
 * `groups` come back projected onto the picture, so the card can draw the art on top.
 */
export async function mapBackdrop(
  groups: LngLat[][][],
  w: number,
  h: number,
  padding: { top: number; bottom: number; left: number; right: number },
  timeoutMs = 20_000,
): Promise<{ image: HTMLCanvasElement; projected: XY[][][] }> {
  const all = groups.flat(2);
  if (all.length < 2) throw new Error('Nothing to show on a map.');
  const style = await loadStyle();
  const host = document.createElement('div');
  Object.assign(host.style, { position: 'fixed', left: '-30000px', top: '0', width: `${w}px`, height: `${h}px`, pointerEvents: 'none' });
  document.body.append(host);
  const bounds = new LngLatBounds(all[0], all[0]);
  for (const p of all) bounds.extend(p);
  const map = new MlMap({
    container: host,
    style,
    bounds,
    fitBoundsOptions: { padding, maxZoom: 17 },
    interactive: false,
    attributionControl: false,
    fadeDuration: 0,
    pixelRatio: 1, // the card is drawn at its own size, whatever the screen
    canvasContextAttributes: { preserveDrawingBuffer: true }, // so the picture can be read back
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The map took too long to load. Check the internet connection.')), timeoutMs);
      map.once('idle', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    const image = document.createElement('canvas');
    image.width = w;
    image.height = h;
    image.getContext('2d')!.drawImage(map.getCanvas(), 0, 0, w, h);
    const projected = groups.map((g) =>
      g.map((l) =>
        l.map((p): XY => {
          const q = map.project(p);
          return [q.x, q.y];
        }),
      ),
    );
    return { image, projected };
  } finally {
    map.remove();
    host.remove();
  }
}
