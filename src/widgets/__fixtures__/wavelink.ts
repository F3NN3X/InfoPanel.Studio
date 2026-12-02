import { useMemo } from "react";
import { createFrameEmitter } from "@/lib/audio/frame-source";
import type { MeterFrame } from "@/lib/audio/types";
import type { WavelinkState } from "@/lib/audio-control";
import type { WlState } from "@/lib/wavelink";

/** A connected Wave Link: two channels (one muted, routed to both mixes), an output device and two mixes. */
export const WL_LIVE: WlState = {
  status: "up",
  appVersion: "2.0.1",
  devices: [{ id: "mic1", name: "Wave:3", deviceType: "input", inputs: [{ id: "i1", name: "Wave:3", isMuted: false, gain: { value: 0.6, min: 0, max: 1 } }] }],
  channels: [
    { id: "music", name: "Music", type: "channel", level: 0.8, isMuted: false, mixes: [{ id: "stream", level: 1, isMuted: false }, { id: "monitor", level: 1, isMuted: true }], apps: [] },
    { id: "game", name: "Game", type: "channel", level: 0.5, isMuted: true, mixes: [{ id: "monitor", level: 1, isMuted: false }], apps: [] },
  ],
  mixes: [
    { id: "stream", name: "Stream Mix", level: 0.9, isMuted: false },
    { id: "monitor", name: "Monitor Mix", level: 0.7, isMuted: false },
  ],
};

export const WL_ABSENT: WlState = { status: "absent", appVersion: "", devices: [], channels: [], mixes: [] };

/** A meter frame at −12 dB left, −6 dB right. */
export const WL_FRAME: MeterFrame = { channels: [{ peakDb: -12 }, { peakDb: -6 }] };

/** Overrides for `vi.mock("@/lib/wavelink")`: the state and a meter emitter holding `WL_FRAME`. */
export function wavelinkMock(state: WlState = WL_LIVE) {
  const emitter = createFrameEmitter<MeterFrame>();
  emitter.emit(WL_FRAME);
  return { useWavelinkState: () => state, // a hook, as the real one is (it memoises the key's emitter): a caller must call it the same on every render
    useWavelinkMeter: () => useMemo(() => emitter, []) };
}

/** Wave Link's own dB fits (the server's `scale.rs`): the fader, a send to a mix and a mix's master, from a 0..1 level; null at silence. */
const fit = (level: number | null | undefined, db: (l: number) => number) => (level && level > 0 ? Math.round(db(level) * 100) / 100 : null);
const faderDb = (l: number | null | undefined) => fit(l, (x) => -84 * (1 - x ** 0.245));
const sendDb = (l: number | null | undefined) => fit(l, (x) => -171 * (1 - x ** 0.22));
const masterDb = (l: number | null | undefined) => fit(l, (x) => 34.8 * Math.log10(x));

/** A Wave Link state as the server sends it in the audio state (levels in whole percents, `muted`, dB beside each level, input and output devices). */
export function wavelinkAudio(state: WlState = WL_LIVE): WavelinkState {
  const percent = (level: number | null | undefined) => (level === null || level === undefined ? null : Math.round(level * 100));
  return {
    status: state.status,
    appVersion: state.appVersion,
    inputDevices: state.devices.map((d) => ({ ...d, inputs: d.inputs.map((i) => ({ id: i.id, name: i.name, muted: i.isMuted, gain: i.gain ? { value: i.gain.value, min: i.gain.min, max: i.gain.max, valueDb: i.gain.valueDb ?? null } : null })) })),
    outputDevices: (state.outputDevices ?? []).map((d) => ({ ...d, outputs: d.outputs.map((o) => ({ id: o.id, name: o.name, muted: o.isMuted, level: percent(o.level), mixId: o.mixId })) })),
    channels: state.channels.map((c) => ({
      id: c.id,
      name: c.name,
      type: c.type,
      level: percent(c.level) ?? 0,
      muted: c.isMuted,
      levelDb: c.levelDb ?? faderDb(c.level),
      mixes: c.mixes.map((m) => ({ id: m.id, level: percent(m.level) ?? 0, muted: m.isMuted, levelDb: m.levelDb ?? sendDb(m.level) })),
      apps: c.apps,
    })),
    mixes: state.mixes.map((m) => ({ id: m.id, name: m.name, level: percent(m.level) ?? 0, muted: m.isMuted, levelDb: m.levelDb ?? masterDb(m.level) })),
  };
}
