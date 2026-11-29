import { thumbPaths, type LngLat } from '../core/geo';
import type { Stroke } from '../core/shapes';

/** Small picture of map lines: the art, with optional faint (still to do) and dashed (pen-up) lines. */
export function MapThumb({ lines, faint, dashed, className = 'thumb' }: { lines: LngLat[][]; faint?: LngLat[][]; dashed?: LngLat[][]; className?: string }) {
  const [f, d, a] = thumbPaths([faint ?? [], dashed ?? [], lines]);
  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden>
      {f && <path className="faint" d={f} />}
      {d && <path className="dashed" d={d} />}
      {a && <path d={a} />}
    </svg>
  );
}

/** Small picture of a drawing in board units (0–1, y down). */
export function ShapeThumb({ strokes, className = 'thumb' }: { strokes: Stroke[]; className?: string }) {
  const fmt = (v: number) => (Math.round(v * 1000) / 10).toString();
  const d = strokes
    .filter((s) => s.length > 1)
    .map((s) => s.map(([x, y], i) => `${i ? 'L' : 'M'}${fmt(x)} ${fmt(y)}`).join(''))
    .join('');
  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden>
      <path d={d} />
    </svg>
  );
}
