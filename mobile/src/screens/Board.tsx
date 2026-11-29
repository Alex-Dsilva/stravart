import { useCallback, useEffect, useRef } from 'react';
import type { XY } from '../core/geo';
import { orderStrokes, type Stroke } from '../core/shapes';

const MIN_STEP = 0.004; // board units between recorded points

/** Square drawing board. Strokes are stored in 0–1 board units, y pointing down. */
export function Board({ strokes, onChange }: { strokes: Stroke[]; onChange: (strokes: Stroke[]) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef<Stroke | null>(null);
  const frame = useRef(0);
  const strokesRef = useRef(strokes);
  strokesRef.current = strokes;

  const draw = useCallback(() => {
    const c = canvas.current;
    if (!c) return;
    const size = c.clientWidth;
    const dpr = window.devicePixelRatio || 1;
    const px = Math.round(size * dpr);
    if (c.width !== px) c.width = c.height = px;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const css = getComputedStyle(c);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);

    ctx.strokeStyle = css.getPropertyValue('--board-grid').trim() || '#eee';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 1; i < 8; i++) {
      const v = Math.round((i * size) / 8) + 0.5;
      ctx.moveTo(v, 0);
      ctx.lineTo(v, size);
      ctx.moveTo(0, v);
      ctx.lineTo(size, v);
    }
    ctx.stroke();

    const all = live.current ? [...strokesRef.current, live.current] : strokesRef.current;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Grey dashes: where the walk goes from one stroke to the next with the pen up.
    const ordered = orderStrokes(strokesRef.current);
    if (ordered.length > 1) {
      ctx.save();
      ctx.setLineDash([6, 7]);
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = css.getPropertyValue('--link').trim() || '#8a909b';
      ctx.beginPath();
      for (let i = 1; i < ordered.length; i++) {
        const a = ordered[i - 1][ordered[i - 1].length - 1];
        const b = ordered[i][0];
        ctx.moveTo(a[0] * size, a[1] * size);
        ctx.lineTo(b[0] * size, b[1] * size);
      }
      ctx.stroke();
      ctx.restore();
    }

    ctx.lineWidth = 5;
    ctx.strokeStyle = css.getPropertyValue('--ink').trim() || '#222';
    for (const s of all) {
      if (s.length === 0) continue;
      ctx.beginPath();
      ctx.moveTo(s[0][0] * size, s[0][1] * size);
      for (const [x, y] of s.slice(1)) ctx.lineTo(x * size, y * size);
      if (s.length === 1) ctx.lineTo(s[0][0] * size + 0.1, s[0][1] * size);
      ctx.stroke();
    }
    const start = all.find((s) => s.length > 0)?.[0];
    if (start) {
      ctx.fillStyle = css.getPropertyValue('--start').trim() || '#1a9e5b';
      ctx.beginPath();
      ctx.arc(start[0] * size, start[1] * size, 8, 0, 2 * Math.PI);
      ctx.fill();
    }
  }, []);

  useEffect(draw, [strokes, draw]);
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ro = new ResizeObserver(draw);
    ro.observe(c);
    return () => ro.disconnect();
  }, [draw]);

  const toBoard = (e: React.PointerEvent): XY => {
    const r = canvas.current!.getBoundingClientRect();
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    return [clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)];
  };
  const schedule = () => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(draw);
  };

  return (
    <canvas
      ref={canvas}
      className="board"
      aria-label="Drawing board"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        live.current = [toBoard(e)];
        schedule();
      }}
      onPointerMove={(e) => {
        const s = live.current;
        if (!s) return;
        const p = toBoard(e);
        const last = s[s.length - 1];
        if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= MIN_STEP) {
          s.push(p);
          schedule();
        }
      }}
      onPointerUp={() => {
        const s = live.current;
        live.current = null;
        if (s && s.length > 1) onChange([...strokesRef.current, s]);
        else schedule();
      }}
      onPointerCancel={() => {
        live.current = null;
        schedule();
      }}
    />
  );
}
