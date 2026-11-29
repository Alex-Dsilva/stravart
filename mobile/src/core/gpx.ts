import type { LngLat } from './geo';

export type GpxType = 'walking' | 'cycling' | 'driving';

const escapeXml = (s: string): string =>
  s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);

/**
 * GPX 1.1 track. One <trkseg> per segment (pen-up gaps become separate segments).
 * `times` (epoch ms, same shape as `segments`) is optional: planned routes have none.
 */
export function toGpx(
  name: string,
  segments: LngLat[][],
  opts: { type?: GpxType; times?: number[][]; created?: number } = {},
): string {
  const iso = (ms: number) => new Date(ms).toISOString();
  const safeName = escapeXml(name);
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="GPS Art" xmlns="http://www.topografix.com/GPX/1/1">',
    `  <metadata><name>${safeName}</name><time>${iso(opts.created ?? Date.now())}</time></metadata>`,
    `  <trk><name>${safeName}</name>${opts.type ? `<type>${opts.type}</type>` : ''}`,
  ];
  segments.forEach((seg, si) => {
    if (seg.length === 0) return;
    lines.push('    <trkseg>');
    seg.forEach(([lng, lat], pi) => {
      const t = opts.times?.[si]?.[pi];
      const time = t === undefined ? '' : `<time>${iso(t)}</time>`;
      lines.push(`      <trkpt lat="${lat.toFixed(7)}" lon="${lng.toFixed(7)}">${time}</trkpt>`);
    });
    lines.push('    </trkseg>');
  });
  lines.push('  </trk>', '</gpx>', '');
  return lines.join('\n');
}

/** A file name that is safe on Android and desktop. */
export function gpxFileName(name: string): string {
  const base = name.trim().replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return `${base || 'gps-art'}.gpx`;
}
