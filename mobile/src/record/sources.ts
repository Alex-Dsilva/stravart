import { Capacitor } from '@capacitor/core';
import { idbByIndex, idbDelete, idbDeleteByIndex, idbGet, idbPut } from '../data/db';
import type { Fix, SessionInfo } from './recorder';
import { Track, type NativeFix } from './track-plugin';

/** What a source tells the recorder: new readings and/or state changes. */
export interface Update {
  fixes?: Fix[];
  pen?: boolean;
  running?: boolean;
  problem?: string | null;
}

export interface Unfinished {
  info: SessionInfo;
  running: boolean; // still recording (native only)
  fixes: Fix[];
}

/** Where GPS readings come from and where they are kept until the walk is saved. */
export interface TrackSource {
  /** True when recording continues with the screen off (Android app). */
  readonly native: boolean;
  /** A walk that was neither saved nor thrown away. */
  unfinished(): Promise<Unfinished | null>;
  /** Start or carry on recording; `known` readings are already in the recorder. */
  start(s: SessionInfo, known: number, onUpdate: (u: Update) => void): Promise<void>;
  setPen(pen: boolean): Promise<void>;
  /** Stop updating this screen. A native recording keeps going; the browser one stops. */
  detach(): void;
  /** Stop recording; the readings stay until discard(). */
  stop(): Promise<void>;
  discard(sid: string): Promise<void>;
}

export const PROBLEMS = {
  denied: 'Location is blocked. Allow location for this app in your phone settings.',
  waiting: 'Waiting for GPS. Go outside, away from tall buildings.',
  stopped: 'Recording stopped. The phone may have closed it to save battery.',
  lost: 'Lost contact with the recorder. Reopen the app.',
};

const ACTIVE = 'activeSession';

/** Browser GPS: only records while the page is open and the screen is on. */
class WebSource implements TrackSource {
  readonly native = false;
  private watchId: number | null = null;
  private info: SessionInfo | null = null;

  async unfinished(): Promise<Unfinished | null> {
    const info = await idbGet<SessionInfo>('meta', ACTIVE).catch(() => undefined);
    if (!info) return null;
    const fixes = (await idbByIndex<Fix & { sid: string }>('fixes', 'sid', info.sid))
      .sort((a, b) => a.t - b.t)
      .map(({ sid: _sid, ...f }) => f);
    return { info, running: false, fixes };
  }

  async start(s: SessionInfo, _known: number, onUpdate: (u: Update) => void): Promise<void> {
    if (!('geolocation' in navigator)) throw new Error('This device has no location service.');
    this.detach();
    this.info = { ...s };
    await idbPut('meta', this.info, ACTIVE);
    this.watchId = navigator.geolocation.watchPosition(
      (p) => {
        const fix: Fix = { t: p.timestamp, lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, pen: this.info?.pen ?? true };
        if (p.coords.speed !== null) fix.spd = p.coords.speed;
        idbPut('fixes', { sid: s.sid, ...fix }).catch((err) => console.warn('Could not save GPS point', err));
        onUpdate({ fixes: [fix], problem: null });
      },
      (e) => onUpdate({ problem: e.code === e.PERMISSION_DENIED ? PROBLEMS.denied : PROBLEMS.waiting }),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 30_000 },
    );
  }

  async setPen(pen: boolean): Promise<void> {
    if (!this.info) return;
    this.info.pen = pen;
    await idbPut('meta', this.info, ACTIVE);
  }

  detach(): void {
    if (this.watchId !== null) navigator.geolocation.clearWatch(this.watchId);
    this.watchId = null;
  }

  async stop(): Promise<void> {
    this.detach();
  }

  async discard(sid: string): Promise<void> {
    this.detach();
    await idbDelete('meta', ACTIVE);
    await idbDeleteByIndex('fixes', 'sid', sid);
  }
}

const fromNative = (n: NativeFix): Fix => ({
  t: n.t,
  lat: n.lat,
  lng: n.lng,
  acc: n.acc,
  pen: n.pen,
  mock: n.mock,
  ...(n.spd >= 0 ? { spd: n.spd } : {}),
});

/**
 * Android foreground service: keeps recording with the screen off and stores every reading
 * itself. While this screen is visible it is polled once a second for new readings, so
 * nothing depends on the web page staying awake.
 */
class NativeSource implements TrackSource {
  readonly native = true;
  private timer: ReturnType<typeof setInterval> | null = null;
  private onVisible: (() => void) | null = null;
  private sid = '';
  private known = 0;
  private onUpdate: ((u: Update) => void) | null = null;
  private busy = false;

  async unfinished(): Promise<Unfinished | null> {
    const a = await Track.active();
    if (!a.sid) return null;
    const { fixes } = await Track.poll({ sid: a.sid, from: 0 });
    const mode = a.mode === 'bike' || a.mode === 'car' ? a.mode : 'walk';
    return {
      info: { sid: a.sid, startedAt: a.startedAt ?? Date.now(), pen: a.pen ?? true, mode },
      running: Boolean(a.running),
      fixes: fixes.map(fromNative),
    };
  }

  async start(s: SessionInfo, known: number, onUpdate: (u: Update) => void): Promise<void> {
    await Track.start({ sid: s.sid, startedAt: s.startedAt, pen: s.pen, mode: s.mode ?? 'walk' });
    this.detach();
    this.sid = s.sid;
    this.known = known;
    this.onUpdate = onUpdate;
    this.timer = setInterval(() => void this.poll(), 1000);
    this.onVisible = () => void this.poll();
    document.addEventListener('visibilitychange', this.onVisible);
    await this.poll();
  }

  /** `stopping`: the person pressed Finish, so "not running" is expected, not a problem. */
  private async poll(stopping = false): Promise<void> {
    if (this.busy || !this.onUpdate || (!stopping && document.visibilityState !== 'visible')) return;
    this.busy = true;
    try {
      const r = await Track.poll({ sid: this.sid, from: this.known });
      this.known += r.fixes.length;
      this.onUpdate?.({
        fixes: r.fixes.map(fromNative),
        pen: r.pen,
        running: r.running,
        problem: r.running || stopping ? null : PROBLEMS.stopped,
      });
    } catch {
      this.onUpdate?.({ problem: PROBLEMS.lost });
    } finally {
      this.busy = false;
    }
  }

  async setPen(pen: boolean): Promise<void> {
    await Track.setPen({ pen });
  }

  detach(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.onVisible) document.removeEventListener('visibilitychange', this.onVisible);
    this.timer = null;
    this.onVisible = null;
  }

  async stop(): Promise<void> {
    this.detach();
    await Track.stop();
    while (this.busy) await new Promise((r) => setTimeout(r, 50)); // let a running poll finish
    await this.poll(true); // collect the last readings
    this.onUpdate = null;
  }

  async discard(sid: string): Promise<void> {
    this.detach();
    this.onUpdate = null;
    await Track.discard({ sid });
  }
}

/** The Android app records natively; a browser falls back to web GPS. */
export function pickSource(): TrackSource {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Track') ? new NativeSource() : new WebSource();
}
