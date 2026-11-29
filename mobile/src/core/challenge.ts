import { daysBetween } from '../util/days';
import { bbox, boxDiag, makeFrame, polyLength, toXY, type LngLat, type XY } from './geo';
import { scoreWalk, type WalkScore } from './score';
import { fitLines, presetShape, strokeClosed, type Stroke } from './shapes';

/**
 * Daily challenge: everyone gets the same shape each day and walks it anywhere, freehand,
 * in one go. The score (0–1000) says how much the walk looks like the shape.
 */
export interface Challenge {
  id: string; // the local date, YYYY-MM-DD
  name: string;
  strokes: Stroke[];
}

/** Starting rules from the plan (to tune with testers). */
export const CHALLENGE_RULES = { minM: 1000, maxM: 2500, minSpanM: 200 };

const line = (pts: XY[]): Stroke[] => fitLines([pts]);

function crescent(): Stroke[] {
  const pts: XY[] = [];
  for (let k = 0; k <= 32; k++) {
    const a = Math.PI / 2 + (k / 32) * Math.PI; // outer edge, top → left → bottom
    pts.push([Math.cos(a), Math.sin(a)]);
  }
  for (let k = 1; k <= 32; k++) {
    const a = (3 * Math.PI) / 2 - (k / 32) * Math.PI; // inner edge back up
    pts.push([0.45 + 0.75 * Math.cos(a), 1.0 * Math.sin(a)]);
  }
  return line(pts);
}

function figureEight(): Stroke[] {
  const pts: XY[] = [];
  for (let k = 0; k <= 96; k++) {
    const t = (k / 96) * 2 * Math.PI;
    pts.push([0.6 * Math.sin(2 * t), Math.sin(t)]);
  }
  return line(pts);
}

function wave(): Stroke[] {
  const pts: XY[] = [];
  for (let k = 0; k <= 60; k++) {
    const x = -1 + (2 * k) / 60;
    pts.push([x, 0.35 * Math.sin(3 * Math.PI * x)]);
  }
  return line(pts);
}

const SHAPES: { name: string; make: () => Stroke[] }[] = [
  { name: 'Heart', make: () => presetShape('heart') },
  { name: 'Star', make: () => presetShape('star') },
  { name: 'Triangle', make: () => line([[0, 1], [0.866, -0.5], [-0.866, -0.5], [0, 1]]) },
  { name: 'Fish', make: () => line([[1, 0], [0.4, 0.45], [-0.3, 0.35], [-0.7, 0], [-1.1, 0.35], [-1.1, -0.35], [-0.7, 0], [-0.3, -0.35], [0.4, -0.45], [1, 0]]) },
  { name: 'Square', make: () => line([[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]]) },
  { name: 'Lightning', make: () => line([[0.35, 1.2], [-0.35, 0.05], [0.2, 0.05], [-0.3, -1.2]]) },
  { name: 'Moon', make: crescent },
  { name: 'Diamond', make: () => line([[0, 1.3], [0.9, 0], [0, -1.3], [-0.9, 0], [0, 1.3]]) },
  { name: 'House', make: () => line([[-1, -1], [1, -1], [1, 0.4], [0, 1.3], [-1, 0.4], [-1, -1]]) },
  { name: 'Wave', make: wave },
  { name: 'Figure eight', make: figureEight },
  { name: 'Circle', make: () => presetShape('circle') },
];

/** The challenge shapes, also used to recognise a rough drawing of one (see cleanup.ts). */
export const shapeLibrary = (): { name: string; strokes: Stroke[] }[] => SHAPES.map(({ name, make }) => ({ name, strokes: make() }));

/** The shape for a day. Steps of 5 through the list (5 and 12 share no factor) so it does not cycle in a visible order. */
export function challengeFor(day: string): Challenge {
  const n = daysBetween('2026-01-01', day);
  const i = (((n * 5) % SHAPES.length) + SHAPES.length) % SHAPES.length;
  return { id: day, name: SHAPES[i].name, strokes: SHAPES[i].make() };
}

export interface ChallengeResult extends WalkScore {
  walkedM: number;
  spanM: number;
  counts: boolean;
  reason?: string;
}

/** Score a walk (pen-down lines, in time order) against the day's shape. */
export function scoreChallenge(c: Challenge, walked: LngLat[][]): ChallengeResult {
  const pts = walked.flat();
  const f = makeFrame(pts[0] ?? [0, 0]);
  const xy = pts.map((p) => toXY(f, p));
  const walkedM = polyLength(xy);
  const b = bbox(xy);
  const spanM = xy.length ? Math.max(b.maxX - b.minX, b.maxY - b.minY) : 0;
  const target = c.strokes[0].map(([x, y]) => [x, -y] as XY);
  const closed = strokeClosed(target, boxDiag(bbox(target)), true);
  const s = scoreWalk(target, xy, closed);
  let reason: string | undefined;
  if (walked.length > 1) reason = 'Lift the pen and it is no longer one line.';
  else if (walkedM < CHALLENGE_RULES.minM) reason = `Walk at least ${CHALLENGE_RULES.minM / 1000} km.`;
  else if (walkedM > CHALLENGE_RULES.maxM) reason = `Keep it under ${CHALLENGE_RULES.maxM / 1000} km.`;
  else if (spanM < CHALLENGE_RULES.minSpanM) reason = `Make it at least ${CHALLENGE_RULES.minSpanM} m across.`;
  return { ...s, walkedM, spanM, counts: !reason, reason };
}
