import { useSyncExternalStore, useMemo } from "react";

import { audio, type AudioState, type WavelinkState } from "@/lib/audio-control";
import { SILENCE_DB } from "@/lib/audio/decibels";
import { createFrameEmitter, type FrameEmitter } from "@/lib/audio/frame-source";
import type { MeterFrame } from "@/lib/audio/types";
import { openEvents } from "@/lib/event-mux";
import { trackEventSource } from "@/lib/sensor-store";

/**
 * The Wave Link surface, read from the dashboard server's own Wave Link connection (no plugin): the inventory (devices,
 * channels, mixes) from the audio state (`/events/audio`, shared with the rest of the page), the live meters from their own
 * stream (`/events/wavelink-meters`: every meter first, then only the ones that changed, ~20 a second).
 *
 * The client is a module-level singleton: every widget placement shares one connection per stream, and meter frames feed
 * per-key FrameEmitters so the AudioCN meters paint themselves without re-rendering React. The meter stream is open only
 * while a meter is subscribed: the server asks Wave Link for meters, and reads them, only while a page listens.
 */

export const WL_METERS_URL = "/events/wavelink-meters";
/** Retry delay after the server refused the meter stream. */
const RETRY_MS = 5000;
/** How long the meter stream stays open after the last meter unsubscribed (a widget remounting must not reopen it). */
const CLOSE_DELAY_MS = 2000;

/* ---------------- the widgets' types (levels 0..1, as Wave Link keeps them) ---------------- */

export interface WlGain {
  value: number | null;
  min: number | null;
  max: number | null;
  /** Gain in dB (as Wave Link shows it); null for a gain without a dB scale. */
  valueDb?: number | null;
}

export interface WlInput {
  id: string;
  name: string;
  isMuted: boolean;
  gain: WlGain | null;
}

export interface WlDevice {
  id: string;
  name: string;
  deviceType: string;
  inputs: WlInput[];
}

export interface WlMixRoute {
  id: string;
  level: number | null;
  /** Send gain in dB (calibrated; null = −∞). */
  levelDb?: number | null;
  isMuted: boolean;
}

export interface WlApp {
  id: string;
  name: string;
}

export interface WlChannel {
  id: string;
  name: string;
  type: string;
  level: number | null;
  /** Fader gain in dB (calibrated; null = −∞). */
  levelDb?: number | null;
  isMuted: boolean;
  mixes: WlMixRoute[];
  apps: WlApp[];
}

export interface WlMix {
  id: string;
  name: string;
  level: number | null;
  /** Mix master gain in dB (calibrated; null = −∞). */
  levelDb?: number | null;
  isMuted: boolean;
}

export interface WlOutput {
  id: string;
  name: string;
  isMuted: boolean;
  level: number | null;
  mixId: string | null;
}

export interface WlOutputDevice {
  id: string;
  name: string;
  deviceType: string;
  outputs: WlOutput[];
}

export interface WlState {
  status: "up" | "absent";
  appVersion: string;
  /** Input devices. */
  devices: WlDevice[];
  /** Output devices. */
  outputDevices?: WlOutputDevice[];
  channels: WlChannel[];
  mixes: WlMix[];
}

/** A meter reading: 0..100 per side, and the dBFS values. */
export interface WlMeter {
  left: number;
  right: number;
  leftDb?: number | null;
  rightDb?: number | null;
}

/* ---------------- meter key namespacing (ported from the control room's catalog) ---------------- */

export const meterKey = {
  /** An output device (post-mix, pre output volume). */
  device: (id: string) => `device:${id}`,
  /** A software channel (post channel fader). Hardware inputs have no channel meter. */
  channel: (id: string) => `channel:${id}`,
  /** A hardware input such as a Wave mic. */
  input: (id: string) => `input:${id}`,
  /** A mix as Wave Link displays it. */
  mix: (id: string) => `mix:${id}`,
};

/**
 * A meter by key. Older pickers offered input devices as `device:{id}` and
 * hardware channels as `channel:{id}`, which never had a meter: Wave Link
 * meters a mic only as an input, so those keys fall back to `input:{id}` and
 * saved selections keep working.
 */
export const findMeter = (
  meters: Record<string, WlMeter>,
  key: string
): WlMeter | undefined => {
  const direct = meters[key];
  if (direct) return direct;
  const sep = key.indexOf(":");
  const kind = key.slice(0, sep);
  return kind === "device" || kind === "channel"
    ? meters[meterKey.input(key.slice(sep + 1))]
    : undefined;
};

/** Bottom of Wave Link's meter scale, in dBFS. */
export const WL_METER_FLOOR_DB = -60;

/**
 * Wave Link meter percentages (0..100) to dBFS. The app's meter is already
 * a dB scale: sample peak, linear in dB from −60 dBFS (0) to 0 dBFS (100), in
 * 0.25 dB steps. Calibrated with 1 kHz tones at 0/−6/−12/−20/−30/−40 dBFS on
 * Wave Link 3.4 (−20 dBFS reads 66.67, −40 reads 32.92). 0 means at or below
 * the floor, shown as silence.
 */
export const pctToDb = (pct: number): number => {
  if (!(pct > 0)) return SILENCE_DB;
  return WL_METER_FLOOR_DB + (pct / 100) * -WL_METER_FLOOR_DB;
};

const ABSENT: WlState = {
  status: "absent",
  appVersion: "",
  devices: [],
  channels: [],
  mixes: [],
};

/** A meter decayed to the floor — silence, not a held level. */
const SILENCE_FRAME: MeterFrame = {
  channels: [
    { peakDb: SILENCE_DB },
    { peakDb: SILENCE_DB },
  ],
};

const frameFor = (meter: { left: number; right: number }): MeterFrame => ({
  channels: [
    { peakDb: pctToDb(meter.left) },
    { peakDb: pctToDb(meter.right) },
  ],
});

/* ---------------- the shared client ---------------- */

type StateListener = (state: WlState) => void;

/** The server's Wave Link state as the widgets read it: levels 0..1, a Wave Link that isn't up as the absent state. */
export function toWlState(w: WavelinkState): WlState {
  if (w.status !== "up") return ABSENT;
  return {
    status: "up",
    appVersion: w.appVersion,
    devices: w.inputDevices.map((d) => ({
      id: d.id,
      name: d.name,
      deviceType: d.deviceType,
      inputs: d.inputs.map((i) => ({ id: i.id, name: i.name, isMuted: i.muted, gain: i.gain })),
    })),
    outputDevices: w.outputDevices.map((d) => ({
      id: d.id,
      name: d.name,
      deviceType: d.deviceType,
      outputs: d.outputs.map((o) => ({ id: o.id, name: o.name, isMuted: o.muted, level: o.level === null ? null : o.level / 100, mixId: o.mixId })),
    })),
    channels: w.channels.map((c) => ({
      id: c.id,
      name: c.name,
      type: c.type,
      level: c.level / 100,
      levelDb: c.levelDb,
      isMuted: c.muted,
      mixes: c.mixes.map((m) => ({ id: m.id, level: m.level / 100, levelDb: m.levelDb, isMuted: m.muted })),
      apps: c.apps,
    })),
    mixes: w.mixes.map((m) => ({ id: m.id, name: m.name, level: m.level / 100, levelDb: m.levelDb, isMuted: m.muted })),
  };
}

/** One event of the meter stream: every meter (`full`), or the ones that changed and the ones that went. */
interface MeterEvent {
  full?: boolean;
  meters?: Record<string, WlMeter>;
  removed?: string[];
}

interface Subscribed {
  emitter: FrameEmitter<MeterFrame>;
  /** The reading last sent to it, to send only what moved. */
  shown: WlMeter | undefined;
}

class WavelinkClient {
  /** Reference-swapped: readers always see a consistent snapshot. */
  private state: WlState = ABSENT;
  /** The server's Wave Link state as text: the inventory only changes when this does. */
  private stateKey = "";
  private meters: Record<string, WlMeter> = {};
  private readonly stateListeners = new Set<StateListener>();
  private readonly emitters = new Map<string, Subscribed>();
  private started = false;
  private source: EventSource | null = null;
  private watching = 0;
  private closeTimer: ReturnType<typeof setTimeout> | undefined;
  /** After a refusal: not before this time, and the timer that opens it then. */
  private retryAt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;

  /** The current inventory snapshot (stable reference until it changes). */
  getState = (): WlState => this.state;

  subscribeState = (listener: StateListener): (() => void) => {
    this.ensure();
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  };

  /**
   * A stable per-meter-key frame emitter, fed by the live meter stream. Meters subscribe to it directly (no React
   * re-renders at device pace); the stream is open while any of them has a subscriber.
   */
  meterEmitter = (key: string): FrameEmitter<MeterFrame> => {
    this.ensure();
    const known = this.emitters.get(key);
    if (known) return known.emitter;
    const base = createFrameEmitter<MeterFrame>();
    const emitter: FrameEmitter<MeterFrame> = {
      emit: base.emit,
      get latest() {
        return base.latest;
      },
      subscribe: (listener) => {
        const off = base.subscribe(listener);
        this.watch(1);
        return () => {
          off();
          this.watch(-1);
        };
      },
    };
    // Seed a late subscriber with the last known levels so the meter does not start from the floor.
    const meter = findMeter(this.meters, key);
    base.emit(meter ? frameFor(meter) : SILENCE_FRAME);
    this.emitters.set(key, { emitter, shown: meter });
    return emitter;
  };

  private ensure(): void {
    if (this.started) return;
    this.started = true;
    audio.subscribe((next) => this.onAudio(next));
    this.onAudio(audio.getState());
  }

  private onAudio(next: AudioState): void {
    // The audio state also moves with Windows' volumes: the inventory only when its own part changes.
    const key = JSON.stringify(next.wavelink);
    if (key === this.stateKey) return;
    this.stateKey = key;
    const state = toWlState(next.wavelink);
    const wasUp = this.state.status === "up";
    this.state = state;
    for (const listener of this.stateListeners) listener(state);
    if (wasUp && state.status !== "up") this.silenceAll();
  }

  private watch(by: number): void {
    this.watching = Math.max(0, this.watching + by);
    clearTimeout(this.closeTimer);
    if (this.watching > 0) {
      this.open();
    } else {
      this.closeTimer = setTimeout(() => this.close(), CLOSE_DELAY_MS);
    }
  }

  private open(): void {
    if (this.source || typeof EventSource === "undefined" || Date.now() < this.retryAt) return;
    const es = trackEventSource(openEvents(WL_METERS_URL));
    this.source = es;
    es.onmessage = (event: MessageEvent<string>) => {
      try {
        this.onMeters(JSON.parse(event.data) as MeterEvent);
      } catch {
        // a malformed event changes nothing; the next one carries on
      }
    };
    // EventSource reconnects on its own and the first event after a reconnect is every meter. A refused response
    // closes it for good: meters fall silent, and it opens again later while still wanted.
    es.onerror = () => {
      if (es.readyState !== EventSource.CLOSED) return;
      // Closed for good: give it up (so it is no longer counted open), and try again after the delay, however it is wanted meanwhile.
      es.close();
      this.source = null;
      this.meters = {};
      this.silenceAll();
      this.retryAt = Date.now() + RETRY_MS;
      clearTimeout(this.retryTimer);
      this.retryTimer = setTimeout(() => {
        if (this.watching > 0) this.open();
      }, RETRY_MS);
    };
  }

  private close(): void {
    this.source?.close();
    this.source = null;
    this.meters = {};
    this.silenceAll();
  }

  private onMeters(event: MeterEvent): void {
    const next = event.full ? {} : { ...this.meters };
    Object.assign(next, event.meters);
    for (const key of event.removed ?? []) delete next[key];
    this.meters = next;
    for (const [key, sub] of this.emitters) {
      const meter = findMeter(next, key);
      // A key missing from the map (Wave Link stopped metering it) decays to silence: a meter that freezes on a stale
      // level is a lying meter.
      if (meter === sub.shown) continue;
      sub.shown = meter;
      sub.emitter.emit(meter ? frameFor(meter) : SILENCE_FRAME);
    }
  }

  private silenceAll(): void {
    for (const sub of this.emitters.values()) {
      sub.shown = undefined;
      sub.emitter.emit(SILENCE_FRAME);
    }
  }
}

/** The one shared client for every Wave Link widget on the page. */
export const wavelink = new WavelinkClient();

/* ---------------- hooks ---------------- */

/**
 * The live inventory (status, devices, channels, mixes). Updates on every
 * state event — connect, absence, and 1 s-change-only inventory polls.
 */
export function useWavelinkState(): WlState {
  return useSyncExternalStore(wavelink.subscribeState, wavelink.getState, wavelink.getState);
}

/** A stable per-meter-key frame source for the AudioCN meters/readouts. */
export function useWavelinkMeter(key: string): FrameEmitter<MeterFrame> {
  return useMemo(() => wavelink.meterEmitter(key), [key]);
}
