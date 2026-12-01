import { useCallback, useEffect, useRef, useState } from 'react';
import { bbox, makeFrame, segDistSq, toLngLat, toXY, type LngLat, type XY } from '../core/geo';
import { likenessLines } from '../core/score';
import type { Stroke } from '../core/shapes';
import { newId, saveArt, type ArtItem } from '../data/gallery';
import type { Part } from '../data/parts';
import { NameDialog } from '../ui/Dialog';
import { BackIcon, MinusIcon, PlusIcon, RotateLeftIcon, RotateRightIcon, TrashIcon } from '../ui/icons';
import { MapThumb } from '../ui/thumbs';
import { formatPercent } from '../util/format';

/** A collected part laid on the collage board. */
interface Piece {
  key: string;
  name: string;
  lines: XY[][]; // metres, centred on the piece, y up
  x: number; // centre on the board (0–1, y down)
  y: number;
  rot: number; // degrees, counter-clockwise
  size: number; // board units per metre
  flip: boolean;
}

const BOARD_M = 1000; // a saved collage is 1 km across

function toPiece(p: Part, offset: number): Piece {
  const all = p.lines.flat();
  const c: LngLat = [all.reduce((s, q) => s + q[0], 0) / all.length, all.reduce((s, q) => s + q[1], 0) / all.length];
  const f = makeFrame(c);
  const xy = p.lines.map((l) => l.map((q) => toXY(f, q)));
  const b = bbox(xy.flat());
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  const span = Math.max(b.maxX - b.minX, b.maxY - b.minY) || 1;
  return {
    key: newId(),
    name: p.name,
    lines: xy.map((l) => l.map(([x, y]) => [x - cx, y - cy] as XY)),
    x: 0.5 + offset,
    y: 0.5 + offset,
    rot: 0,
    size: 0.4 / span,
    flip: false,
  };
}

/** A piece's lines on the board (y down). */
function placed(p: Piece): XY[][] {
  const c = Math.cos((p.rot * Math.PI) / 180) * p.size;
  const s = Math.sin((p.rot * Math.PI) / 180) * p.size;
  return p.lines.map((l) =>
    l.map(([x0, y]) => {
      const x = p.flip ? -x0 : x0;
      return [p.x + x * c - y * s, p.y - (x * s + y * c)] as XY;
    }),
  );
}

/**
 * Collage: put collected stretches together into a new shape. Drag a part to move it, use two
 * fingers (or the buttons) to turn and resize it. The drawing from the Draw tab shows faintly
 * behind as a guide, with how much the collage looks like it.
 */
export function ComposeScreen({ parts, guide, onClose, onSaved }: { parts: Part[]; guide: Stroke[]; onClose: () => void; onSaved: (item: ArtItem) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [pieces, setPieces] = useState<Piece[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const pointers = useRef(new Map<number, XY>());
  const gesture = useRef<{ key: string; start: Piece; p0: XY; dist0?: number; ang0?: number } | null>(null);
  const piecesRef = useRef(pieces);
  piecesRef.current = pieces;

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
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const stroke = (lines: XY[][], width: number, color: string) => {
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.beginPath();
      for (const l of lines) {
        if (l.length < 2) continue;
        ctx.moveTo(l[0][0] * size, l[0][1] * size);
        for (const [x, y] of l.slice(1)) ctx.lineTo(x * size, y * size);
      }
      ctx.stroke();
    };
    stroke(guide, 10, css.getPropertyValue('--board-grid').trim() || '#eee');
    for (const p of piecesRef.current) {
      const lines = placed(p);
      if (p.key === selected) {
        const b = bbox(lines.flat());
        ctx.save();
        ctx.setLineDash([5, 5]);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = css.getPropertyValue('--muted').trim() || '#888';
        ctx.strokeRect(b.minX * size - 8, b.minY * size - 8, (b.maxX - b.minX) * size + 16, (b.maxY - b.minY) * size + 16);
        ctx.restore();
      }
      stroke(lines, 4, css.getPropertyValue('--accent').trim() || '#c2255c');
    }
  }, [guide, selected]);

  useEffect(draw, [pieces, draw]);
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ro = new ResizeObserver(draw);
    ro.observe(c);
    return () => ro.disconnect();
  }, [draw]);

  const toBoard = (e: React.PointerEvent): XY => {
    const r = canvas.current!.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  };
  const update = (key: string, change: Partial<Piece>) => setPieces((ps) => ps.map((p) => (p.key === key ? { ...p, ...change } : p)));
  const hit = (pt: XY): Piece | undefined => {
    for (const p of [...piecesRef.current].reverse()) {
      for (const l of placed(p)) for (let i = 0; i + 1 < l.length; i++) if (segDistSq(pt[0], pt[1], l[i][0], l[i][1], l[i + 1][0], l[i + 1][1]) < 0.045 ** 2) return p;
    }
    return undefined;
  };
  const two = () => {
    const [a, b] = [...pointers.current.values()];
    return { mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as XY, dist: Math.hypot(b[0] - a[0], b[1] - a[1]), ang: Math.atan2(b[1] - a[1], b[0] - a[0]) };
  };

  const sel = pieces.find((p) => p.key === selected);
  const guideM = guide.map((l) => l.map(([x, y]) => [x * BOARD_M, y * BOARD_M] as XY));
  const likeGuide = guide.length && pieces.length ? likenessLines(guideM, pieces.flatMap(placed).map((l) => l.map(([x, y]) => [x * BOARD_M, y * BOARD_M] as XY))) : null;

  const save = async (name: string) => {
    setNaming(false);
    const f = makeFrame([0, 0]);
    const segments = pieces.flatMap(placed).map((l) => l.map(([x, y]) => toLngLat(f, [x * BOARD_M, (1 - y) * BOARD_M])));
    const item: ArtItem = {
      id: newId(),
      kind: 'collage',
      name,
      createdAt: Date.now(),
      mode: 'walk',
      segments,
      distanceM: 0,
      likeness: likeGuide ?? undefined,
    };
    try {
      await saveArt(item);
      onSaved(item);
    } catch {
      setNotice('Could not save. Is the phone storage full?');
    }
  };

  return (
    <div className="screen scroll">
      <header className="screen-head row between">
        <button className="btn round" onClick={onClose} aria-label="Back to gallery">
          <BackIcon />
        </button>
        <h1>Make a collage</h1>
        <button className="btn primary" disabled={!pieces.length} onClick={() => setNaming(true)}>
          Save
        </button>
      </header>
      {notice && <p className="notice">{notice}</p>}
      <div className="board-wrap compose">
        <canvas
          ref={canvas}
          className="board"
          aria-label="Collage board"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            const pt = toBoard(e);
            pointers.current.set(e.pointerId, pt);
            if (pointers.current.size === 1) {
              const p = hit(pt);
              setSelected(p?.key ?? null);
              gesture.current = p ? { key: p.key, start: { ...p }, p0: pt } : null;
            } else if (pointers.current.size === 2) {
              const p = piecesRef.current.find((q) => q.key === (gesture.current?.key ?? selected));
              if (p) {
                const t = two();
                gesture.current = { key: p.key, start: { ...p }, p0: t.mid, dist0: t.dist, ang0: t.ang };
              }
            }
          }}
          onPointerMove={(e) => {
            if (!pointers.current.has(e.pointerId)) return;
            pointers.current.set(e.pointerId, toBoard(e));
            const g = gesture.current;
            if (!g) return;
            if (g.dist0 === undefined && pointers.current.size === 1) {
              const pt = [...pointers.current.values()][0];
              update(g.key, { x: g.start.x + pt[0] - g.p0[0], y: g.start.y + pt[1] - g.p0[1] });
            } else if (g.dist0 !== undefined && g.ang0 !== undefined && pointers.current.size >= 2) {
              const t = two();
              update(g.key, {
                x: g.start.x + t.mid[0] - g.p0[0],
                y: g.start.y + t.mid[1] - g.p0[1],
                size: g.start.size * (t.dist / g.dist0),
                rot: g.start.rot - ((t.ang - g.ang0) * 180) / Math.PI,
              });
            }
          }}
          onPointerUp={(e) => {
            pointers.current.delete(e.pointerId);
            if (pointers.current.size === 0 || gesture.current?.dist0 !== undefined) gesture.current = null;
          }}
          onPointerCancel={(e) => {
            pointers.current.delete(e.pointerId);
            gesture.current = null;
          }}
        />
        {!pieces.length && <p className="board-hint">Tap a part below to put it here</p>}
      </div>

      <div className="toolbar">
        <button className="btn tool" disabled={!sel} onClick={() => sel && update(sel.key, { rot: sel.rot + 15 })}>
          <RotateLeftIcon />
          <span>Turn</span>
        </button>
        <button className="btn tool" disabled={!sel} onClick={() => sel && update(sel.key, { rot: sel.rot - 15 })}>
          <RotateRightIcon />
          <span>Turn</span>
        </button>
        <button className="btn tool" disabled={!sel} onClick={() => sel && update(sel.key, { size: sel.size / 1.15 })}>
          <MinusIcon />
          <span>Smaller</span>
        </button>
        <button className="btn tool" disabled={!sel} onClick={() => sel && update(sel.key, { size: sel.size * 1.15 })}>
          <PlusIcon />
          <span>Bigger</span>
        </button>
        <button className="btn tool" disabled={!sel} onClick={() => sel && update(sel.key, { flip: !sel.flip })}>
          <span className="glyph" aria-hidden>
            ⇋
          </span>
          <span>Flip</span>
        </button>
        <button
          className="btn tool"
          disabled={!sel}
          onClick={() => {
            if (!sel) return;
            setPieces((ps) => ps.filter((p) => p.key !== sel.key));
            setSelected(null);
          }}
        >
          <TrashIcon />
          <span>Remove</span>
        </button>
      </div>

      <p className="muted small">
        {likeGuide !== null
          ? `Looks ${formatPercent(likeGuide)} like your drawing from the Draw tab (grey). `
          : 'Tip: draw a shape on the Draw tab first and it shows here as a guide. '}
        Drag a part to move it; use two fingers to turn and resize it.
      </p>

      <ul className="part-strip" aria-label="Your parts">
        {parts.map((p) => (
          <li key={p.id}>
            <button
              className="part"
              onClick={() => {
                const piece = toPiece(p, (pieces.length % 5) * 0.04);
                setPieces((ps) => [...ps, piece]);
                setSelected(piece.key);
              }}
            >
              <MapThumb lines={p.lines} className="thumb tiny" />
              <span className="small">{p.name}</span>
            </button>
          </li>
        ))}
      </ul>

      {naming && <NameDialog title="Save collage" initial="My collage" confirm="Save" onDone={save} onCancel={() => setNaming(false)} />}
    </div>
  );
}
