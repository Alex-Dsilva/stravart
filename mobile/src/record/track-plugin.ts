import { registerPlugin, type PermissionState } from '@capacitor/core';

/** One GPS reading as stored by the Android service. `spd` is -1 when unknown. */
export interface NativeFix {
  t: number;
  lat: number;
  lng: number;
  acc: number;
  spd: number;
  pen: boolean;
  mock: boolean;
}

type Perms = { location: PermissionState; notifications: PermissionState };

/** Native GPS recorder: android/app/src/main/java/com/example/gpsart/TrackPlugin.java */
export interface TrackPlugin {
  /** Start recording (or carry on with the same walk if it is already open). `mode`: walk, bike or car. */
  start(o: { sid: string; startedAt: number; pen: boolean; mode: string }): Promise<void>;
  /** Points from index `from` on, plus the current pen state and whether it is still recording. */
  poll(o: { sid: string; from: number }): Promise<{ fixes: NativeFix[]; pen: boolean; running: boolean }>;
  setPen(o: { pen: boolean }): Promise<void>;
  /** Stop recording; the points stay until discard(). */
  stop(): Promise<void>;
  discard(o: { sid: string }): Promise<void>;
  /** The open walk, if any. */
  active(): Promise<{ sid?: string; startedAt?: number; pen?: boolean; mode?: string; running?: boolean; count?: number }>;
  batteryInfo(): Promise<{ optimized: boolean }>;
  openAppSettings(): Promise<void>;
  checkPermissions(): Promise<Perms>;
  requestPermissions(o?: { permissions: (keyof Perms)[] }): Promise<Perms>;
}

export const Track = registerPlugin<TrackPlugin>('Track');
