import { pathData, thumbPaths, thumbProjector, type LngLat } from '../core/geo';
import type { Stroke } from '../core/shapes';

/**
 * Corner map while following a plan: the whole plan (faint), the way between its parts
 * (dashed), what is drawn so far (solid) and where you are. The picture is fitted to the plan
 * only, so it stays still while you move; when you are outside it the dot waits at the edge.
 */
export function LiveThumb({ plan, lead = [], done, me, className = 'thumb' }: { plan: LngLat[][]; lead?: LngLat[][]; done: LngLat[][]; me?: LngLat | null; className?: string }) {
  const at = thumbProjector([plan, lead]);
  if (!at) return null;
  const dot = me ? at(me).map((v) => Math.min(96, Math.max(4, v))) : null;
  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden>
      <path className="faint" d={pathData(plan, at)} />
      {lead.length > 0 && <path className="dashed" d={pathData(lead, at)} />}
      {done.length > 0 && <path d={pathData(done, at)} />}
      {dot && <circle className="me" cx={dot[0]} cy={dot[1]} r={5} />}
    </svg>
  );
}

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
