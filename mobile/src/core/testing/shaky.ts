import { resample, type XY } from '../geo';
import type { Stroke } from '../shapes';

/** Repeatable "random" numbers (mulberry32). */
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A finger's version of a stroke: a slow wobble across it plus jitter. */
export function shaky(s: Stroke, seed: number, wobble = 0.012, jitter = 0.005): Stroke {
  const r = rng(seed);
  const p = resample(s, 160);
  const phase = r() * 2 * Math.PI;
  return p.map(([x, y], i): XY => {
    const a = p[Math.max(0, i - 1)];
    const b = p[Math.min(p.length - 1, i + 1)];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const off = wobble * Math.sin((i / p.length) * 2 * Math.PI * 6 + phase) + jitter * (r() + r() + r() - 1.5);
    return [x - ((b[1] - a[1]) / len) * off, y + ((b[0] - a[0]) / len) * off];
  });
}
