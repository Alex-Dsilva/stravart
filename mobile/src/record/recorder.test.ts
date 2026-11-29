import { describe, expect, it } from 'vitest';
import { acceptFixes, artDistance, Recorder, segmentsOf, walkedDistance, type Fix, type SessionInfo } from './recorder';
import type { TrackSource, Update } from './sources';

const M_PER_DEG = 111195 * Math.cos((12.97 * Math.PI) / 180); // metres per degree of longitude here

/** A reading `x` metres east of the start, `i` seconds in. */
const at = (i: number, x: number, pen = true, acc = 5): Fix => ({ t: i * 1000, lat: 12.97, lng: 77.59 + x / M_PER_DEG, acc, pen });

describe('acceptFixes', () => {
  it('drops weak readings', () => {
    expect(acceptFixes([at(0, 0), at(1, 5, true, 25), at(2, 10)]).map((f) => f.t)).toEqual([0, 2000]);
  });

  it('drops standing-still jitter but keeps a pen change in the same spot', () => {
    expect(acceptFixes([at(0, 0), at(1, 1), at(2, 2), at(3, 2, false)]).map((f) => f.t)).toEqual([0, 3000]);
  });

  it('drops GPS jumps and carries on from the last good reading', () => {
    const kept = acceptFixes([at(0, 0), at(1, 5), at(2, 300), at(3, 10)]);
    expect(kept.map((f) => f.t)).toEqual([0, 1000, 3000]);
  });

  it('drops repeated or backwards timestamps', () => {
    expect(acceptFixes([at(1, 0), at(1, 10), at(0, 20)]).map((f) => f.t)).toEqual([1000]);
  });
});

describe('segments and distances', () => {
  it('splits the track at pen-up stretches and drops one-point pieces', () => {
    const fixes = [at(0, 0), at(1, 5), at(2, 10), at(3, 15, false), at(4, 20, false), at(5, 25), at(6, 30, false), at(7, 35), at(8, 40)];
    const { segments, times } = segmentsOf(fixes);
    expect(segments.map((s) => s.length)).toEqual([3, 2]);
    expect(times).toEqual([[0, 1000, 2000], [7000, 8000]]);
  });

  it('counts drawn distance only while the pen is down, walked distance always', () => {
    const fixes = [at(0, 0), at(1, 10), at(2, 20, false), at(3, 30), at(4, 40)];
    expect(walkedDistance(fixes)).toBeCloseTo(40, 1);
    expect(artDistance(segmentsOf(fixes).segments)).toBeCloseTo(20, 1);
  });
});

class FakeSource implements TrackSource {
  readonly native = true;
  push: ((u: Update) => void) | null = null;
  started: { s: SessionInfo; known: number }[] = [];
  pens: boolean[] = [];
  stopped = false;
  discarded: string[] = [];
  async unfinished() {
    return null;
  }
  async start(s: SessionInfo, known: number, onUpdate: (u: Update) => void) {
    this.started.push({ s, known });
    this.push = onUpdate;
  }
  async setPen(pen: boolean) {
    this.pens.push(pen);
  }
  detach() {}
  async stop() {
    this.stopped = true;
  }
  async discard(sid: string) {
    this.discarded.push(sid);
  }
}

describe('Recorder', () => {
  it('collects readings, follows pen and running state, and cleans up', async () => {
    const src = new FakeSource();
    let changes = 0;
    const rec = new Recorder(src, null, [], () => changes++);
    await rec.start();
    expect(rec.running).toBe(true);
    src.push!({ fixes: [at(0, 0), at(1, 10), at(2, 20, true, 50)] });
    expect(rec.raw).toHaveLength(3);
    expect(rec.accepted).toHaveLength(2);
    expect(rec.last?.acc).toBe(50);

    rec.setPen(false);
    expect(src.pens).toEqual([false]);
    src.push!({ pen: true }); // e.g. pen lowered from the notification
    expect(rec.session.pen).toBe(true);

    src.push!({ running: false, problem: 'stopped' });
    expect(rec.running).toBe(false);
    expect(rec.problem).toBe('stopped');

    await rec.stop();
    await rec.discard();
    expect(src.stopped).toBe(true);
    expect(src.discarded).toEqual([rec.session.sid]);
    expect(changes).toBeGreaterThan(3);
  });

  it('carries on an unfinished walk without asking for its readings again', async () => {
    const src = new FakeSource();
    const info = { sid: 'walk-1', startedAt: 5, pen: false, mode: 'bike' as const };
    const rec = new Recorder(src, info, [at(0, 0), at(1, 10)], () => undefined);
    await rec.start();
    expect(src.started).toEqual([{ s: info, known: 2 }]);
    expect(rec.session).toEqual(info);
    expect(rec.mode).toBe('bike');
  });

  it('treats walks saved before rides existed as walks', () => {
    const rec = new Recorder(new FakeSource(), { sid: 'old', startedAt: 1, pen: true }, [], () => undefined);
    expect(rec.mode).toBe('walk');
  });
});

describe('ride and drive limits', () => {
  it('keeps fast but real movement for bikes and cars that would be a jump on foot', () => {
    const ride = [at(0, 0), at(1, 18), at(2, 36), at(3, 54)]; // 18 m/s
    expect(acceptFixes(ride, 'walk')).toHaveLength(1);
    expect(acceptFixes(ride, 'bike')).toHaveLength(4);
    const drive = [at(0, 0), at(1, 40), at(2, 80)]; // 40 m/s
    expect(acceptFixes(drive, 'bike')).toHaveLength(1);
    expect(acceptFixes(drive, 'car')).toHaveLength(3);
  });
});
