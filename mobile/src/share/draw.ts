import { bbox, makeFrame, toXY, type LngLat, type XY } from '../core/geo';
import { APP_LINK, APP_NAME, type CardContent } from './content';

/**
 * Share cards: a picture of a piece of art for WhatsApp, Instagram and the like.
 * Square (posts, chats) or tall (stories, status). Backgrounds:
 * - art: the shape glowing on a dark background; it does not show where it was drawn;
 * - photo: the person's photo, with the shape in a card in the top right corner;
 * - map: the shape on the real streets.
 */
export type Format = 'square' | 'story';
export type Background = 'art' | 'photo' | 'map';

export const CARD_SIZE: Record<Format, { w: number; h: number }> = { square: { w: 1080, h: 1080 }, story: { w: 1080, h: 1920 } };

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Where things go on a card; text positions are baselines. */
export interface Layout {
  w: number;
  h: number;
  margin: number;
  art: Box | null; // the art on the card itself (art background)
  sticker: Box | null; // the art in a corner card (photo background)
  mapPadding: { top: number; bottom: number; left: number; right: number } | null; // keeps the art clear of the text
  brand: number;
  brandRight: boolean;
  title: number;
  subtitle: number;
  caption: number;
  captionLines: number;
  statValue: number;
  statLabel: number;
  link: number;
  credits: number | null;
  size: { brand: number; title: number; subtitle: number; caption: number; value: number; label: number; small: number; line: number };
}

export function layout(format: Format, bg: Background): Layout {
  const story = format === 'story';
  const { w, h } = CARD_SIZE[format];
  const size = story
    ? { brand: 40, title: 72, subtitle: 38, caption: 46, value: 72, label: 30, small: 26, line: 14 }
    : { brand: 34, title: 60, subtitle: 32, caption: 38, value: 60, label: 26, small: 22, line: 12 };
  const margin = 72;
  if (bg === 'art') {
    return story
      ? { w, h, margin, size, art: { x: 90, y: 560, w: 900, h: 800 }, sticker: null, mapPadding: null, brand: 300, brandRight: false, title: 420, subtitle: 480, caption: 1450, captionLines: 2, statValue: 1640, statLabel: 1690, link: 1770, credits: null }
      : { w, h, margin, size, art: { x: 72, y: 206, w: 936, h: 560 }, sticker: null, mapPadding: null, brand: 112, brandRight: true, title: 112, subtitle: 162, caption: 846, captionLines: 1, statValue: 950, statLabel: 996, link: 1046, credits: null };
  }
  // Photo and map: text at the bottom over a shade, the brand top left. Stories keep clear of
  // the app's own buttons at the very top and bottom.
  const text = story
    ? { brand: 330, title: 1380, subtitle: 1436, caption: 1505, captionLines: 2, statValue: 1670, statLabel: 1716, link: 1780, credits: 1840 }
    : { brand: 104, title: 790, subtitle: 838, caption: 896, captionLines: 1, statValue: 984, statLabel: 1026, link: 1060, credits: 1062 };
  return {
    w,
    h,
    margin,
    size,
    art: null,
    sticker: bg === 'photo' ? (story ? { x: w - 64 - 380, y: 280, w: 380, h: 380 } : { x: w - 48 - 300, y: 48, w: 300, h: 300 }) : null,
    mapPadding: bg === 'map' ? (story ? { top: 420, bottom: h - text.title + 110, left: 100, right: 100 } : { top: 150, bottom: h - text.title + 90, left: 90, right: 90 }) : null,
    brandRight: false,
    ...text,
    credits: bg === 'map' ? text.credits : null,
  };
}

/** Where map points land when the art is fitted into `box` (canvas pixels, y down). */
export function boxProjector(groups: LngLat[][][], box: Box, pad: number): ((p: LngLat) => XY) | null {
  const all = groups.flat(2);
  if (all.length < 2) return null;
  const f = makeFrame([all.reduce((s, p) => s + p[0], 0) / all.length, all.reduce((s, p) => s + p[1], 0) / all.length]);
  const b = bbox(all.map((p) => toXY(f, p)));
  const sx = Math.max(b.maxX - b.minX, 1e-6);
  const sy = Math.max(b.maxY - b.minY, 1e-6);
  const k = Math.min((box.w - 2 * pad) / sx, (box.h - 2 * pad) / sy);
  const ox = box.x + (box.w - sx * k) / 2;
  const oy = box.y + (box.h - sy * k) / 2;
  return (p) => {
    const [x, y] = toXY(f, p);
    return [ox + (x - b.minX) * k, oy + (b.maxY - y) * k];
  };
}

export interface Extras {
  photo?: CanvasImageSource & { width: number; height: number };
  /** The map background, card-sized, with the art already projected onto it. */
  map?: { image: CanvasImageSource; lines: XY[][]; faint: XY[][]; dashed: XY[][] };
}

const PINK = '#ff5c93';
const GLOW = 'rgba(255, 61, 127, 0.8)';
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

export function drawCard(ctx: CanvasRenderingContext2D, content: CardContent, format: Format, bg: Background, extras: Extras = {}): void {
  const L = layout(format, bg);
  ctx.save();
  ctx.clearRect(0, 0, L.w, L.h);
  const overImage = bg !== 'art';

  // Background
  if (bg === 'photo' && extras.photo) coverImage(ctx, extras.photo, L.w, L.h);
  else if (bg === 'map' && extras.map) ctx.drawImage(extras.map.image, 0, 0, L.w, L.h);
  else artBackground(ctx, L.w, L.h);
  if (overImage) shades(ctx, L, bg === 'map' ? 1.15 : 1); // maps are light: a deeper shade keeps the words readable

  // The art
  if (L.art) {
    const at = boxProjector([content.lines, content.faint ?? [], content.dashed ?? []], L.art, 24);
    if (at) drawArt(ctx, project(content, at), L.size.line);
  } else if (L.sticker) {
    sticker(ctx, L.sticker);
    const at = boxProjector([content.lines, content.faint ?? []], L.sticker, L.sticker.w * 0.13);
    if (at) drawArt(ctx, { ...project(content, at), dashed: [] }, Math.round(L.size.line * 0.6));
  } else if (bg === 'map' && extras.map) {
    drawArt(ctx, extras.map, L.size.line);
  }

  // Words
  const shadow = overImage ? 'rgba(0, 0, 0, 0.55)' : null;
  const maxText = L.w - 2 * L.margin;
  const brandW = brand(ctx, L, shadow);
  const titleRoom = L.brandRight ? maxText - brandW - 40 : maxText;
  write(ctx, content.title, L.margin, L.title, { size: L.size.title, weight: 700, maxWidth: titleRoom, shadow });
  write(ctx, content.subtitle, L.margin, L.subtitle, { size: L.size.subtitle, color: 'rgba(255,255,255,0.75)', maxWidth: maxText, shadow });
  if (content.caption.trim()) {
    ctx.font = `italic 500 ${L.size.caption}px ${FONT}`;
    wrap(ctx, content.caption.trim(), maxText, L.captionLines).forEach((line, i) =>
      write(ctx, line, L.margin, L.caption + i * L.size.caption * 1.3, { size: L.size.caption, weight: 500, italic: true, maxWidth: maxText, shadow }),
    );
  }
  const stats = content.stats.slice(0, 3);
  const col = maxText / 3;
  stats.forEach((s, i) => {
    write(ctx, s.value, L.margin + i * col, L.statValue, { size: L.size.value, weight: 700, maxWidth: col - 16, shadow });
    write(ctx, s.label, L.margin + i * col, L.statLabel, { size: L.size.label, color: 'rgba(255,255,255,0.72)', maxWidth: col - 16, shadow });
  });
  if (APP_LINK) write(ctx, APP_LINK, L.w - L.margin, L.link, { size: L.size.small, color: 'rgba(255,255,255,0.8)', align: 'right', maxWidth: maxText, shadow });
  if (L.credits !== null) {
    write(ctx, '© OpenStreetMap contributors · © OpenMapTiles · OpenFreeMap', L.margin, L.credits, { size: Math.round(L.size.small * 0.8), color: 'rgba(255,255,255,0.8)', maxWidth: maxText, shadow });
  }
  ctx.restore();
}

function project(content: CardContent, at: (p: LngLat) => XY) {
  const map = (lines: LngLat[][] | undefined) => (lines ?? []).map((l) => l.map(at));
  return { lines: map(content.lines), faint: map(content.faint), dashed: map(content.dashed) };
}

function artBackground(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#22123a');
  g.addColorStop(1, '#4a1034');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  // the drawing board's dots
  ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
  for (let y = 27; y < h; y += 54) for (let x = 27; x < w; x += 54) ctx.fillRect(x - 2, y - 2, 4, 4);
}

function coverImage(ctx: CanvasRenderingContext2D, img: CanvasImageSource & { width: number; height: number }, w: number, h: number) {
  const k = Math.max(w / img.width, h / img.height);
  const dw = img.width * k;
  const dh = img.height * k;
  ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

/** Dark shades behind the words so they read on any photo or map. */
function shades(ctx: CanvasRenderingContext2D, L: Layout, strength: number) {
  const a = (v: number) => Math.min(0.92, v * strength).toFixed(2);
  const top = ctx.createLinearGradient(0, 0, 0, L.brand + 140);
  top.addColorStop(0, `rgba(0,0,0,${a(0.5)})`);
  top.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, L.w, L.brand + 140);
  const from = L.title - L.size.title - 160;
  const bottom = ctx.createLinearGradient(0, from, 0, L.h);
  bottom.addColorStop(0, 'rgba(0,0,0,0)');
  bottom.addColorStop(0.3, `rgba(0,0,0,${a(0.5)})`);
  bottom.addColorStop(1, `rgba(0,0,0,${a(0.8)})`);
  ctx.fillStyle = bottom;
  ctx.fillRect(0, from, L.w, L.h - from);
}

function sticker(ctx: CanvasRenderingContext2D, b: Box) {
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 30;
  roundRect(ctx, b, b.w * 0.12);
  ctx.fillStyle = 'rgba(24, 14, 38, 0.82)';
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 4;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.stroke();
  ctx.restore();
}

function roundRect(ctx: CanvasRenderingContext2D, b: Box, r: number) {
  ctx.beginPath();
  ctx.moveTo(b.x + r, b.y);
  ctx.arcTo(b.x + b.w, b.y, b.x + b.w, b.y + b.h, r);
  ctx.arcTo(b.x + b.w, b.y + b.h, b.x, b.y + b.h, r);
  ctx.arcTo(b.x, b.y + b.h, b.x, b.y, r);
  ctx.arcTo(b.x, b.y, b.x + b.w, b.y, r);
  ctx.closePath();
}

function path(ctx: CanvasRenderingContext2D, lines: XY[][]) {
  ctx.beginPath();
  for (const l of lines) {
    if (l.length < 2) continue;
    ctx.moveTo(l[0][0], l[0][1]);
    for (const [x, y] of l.slice(1)) ctx.lineTo(x, y);
  }
}

function drawArt(ctx: CanvasRenderingContext2D, art: { lines: XY[][]; faint: XY[][]; dashed: XY[][] }, width: number) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (art.faint.length) {
    path(ctx, art.faint);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
    ctx.lineWidth = width * 0.8;
    ctx.stroke();
  }
  if (art.dashed.length) {
    path(ctx, art.dashed);
    ctx.setLineDash([width * 1.2, width * 1.4]);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
    ctx.lineWidth = width * 0.4;
    ctx.stroke();
    ctx.setLineDash([]);
  }
  path(ctx, art.lines);
  ctx.shadowColor = GLOW;
  ctx.shadowBlur = width * 2.2;
  ctx.strokeStyle = PINK;
  ctx.lineWidth = width;
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(255, 220, 232, 0.9)'; // a lighter core makes the line glow
  ctx.lineWidth = width * 0.35;
  ctx.stroke();
  ctx.restore();
}

/** The app's name with a pink dot; returns how wide it is. */
function brand(ctx: CanvasRenderingContext2D, L: Layout, shadow: string | null): number {
  ctx.save();
  ctx.font = `700 ${L.size.brand}px ${FONT}`;
  const textW = ctx.measureText(APP_NAME).width;
  const dot = L.size.brand * 0.32;
  const width = textW + dot * 2 + 12;
  const x = L.brandRight ? L.w - L.margin - width : L.margin;
  if (shadow) {
    ctx.shadowColor = shadow;
    ctx.shadowBlur = 12;
  }
  ctx.fillStyle = PINK;
  ctx.beginPath();
  ctx.arc(x + dot, L.brand - L.size.brand * 0.33, dot, 0, 2 * Math.PI);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.fillText(APP_NAME, x + dot * 2 + 12, L.brand);
  ctx.restore();
  return width;
}

interface TextStyle {
  size: number;
  weight?: number;
  italic?: boolean;
  color?: string;
  align?: CanvasTextAlign;
  maxWidth: number;
  shadow?: string | null;
}

/** One line of text, shortened with … when it would not fit. */
function write(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, t: TextStyle) {
  ctx.save();
  ctx.font = `${t.italic ? 'italic ' : ''}${t.weight ?? 400} ${t.size}px ${FONT}`;
  ctx.fillStyle = t.color ?? '#ffffff';
  ctx.textAlign = t.align ?? 'left';
  if (t.shadow) {
    ctx.shadowColor = t.shadow;
    ctx.shadowBlur = 12;
  }
  let out = s;
  if (ctx.measureText(out).width > t.maxWidth) {
    while (out.length > 1 && ctx.measureText(`${out}…`).width > t.maxWidth) out = out.slice(0, -1);
    out = `${out.trimEnd()}…`;
  }
  ctx.fillText(out, x, y);
  ctx.restore();
}

/**
 * Words split into at most `max` lines of at most `width`. The last line takes all the words
 * left, and is shortened with … when drawn if they don't fit.
 */
export function wrap(ctx: Pick<CanvasRenderingContext2D, 'measureText'>, s: string, width: number, max: number): string[] {
  const words = s.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let i = 0;
  while (i < words.length && lines.length < max) {
    if (lines.length === max - 1) {
      lines.push(words.slice(i).join(' '));
      break;
    }
    let cur = words[i++];
    while (i < words.length && ctx.measureText(`${cur} ${words[i]}`).width <= width) cur += ` ${words[i++]}`;
    lines.push(cur);
  }
  return lines;
}
