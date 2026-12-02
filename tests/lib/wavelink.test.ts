import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SILENCE_DB } from "@/lib/audio/decibels";
import { findMeter, pctToDb } from "@/lib/wavelink";

describe("findMeter", () => {
  const mic = { left: 40, right: 40 };
  const music = { left: 30, right: 31 };
  const meters = { "input:BS33\\PCM_IN": mic, "channel:PCM_OUT_00": music };

  it("finds a meter by its own key", () => {
    expect(findMeter(meters, "channel:PCM_OUT_00")).toBe(music);
    expect(findMeter(meters, "input:BS33\\PCM_IN")).toBe(mic);
  });

  it("falls back to the input meter for old device and hardware channel keys", () => {
    expect(findMeter(meters, "device:BS33\\PCM_IN")).toBe(mic);
    expect(findMeter(meters, "channel:BS33\\PCM_IN")).toBe(mic);
  });

});

describe("pctToDb", () => {
  // Readings from Wave Link 3.4 for 1 kHz test tones at known dBFS levels
  it("maps the readings to their dBFS", () => {
    for (const [pct, db] of [
      [99.583, -0.25],
      [90, -6],
      [79.583, -12.25],
      [66.667, -20],
      [49.583, -30.25],
      [32.917, -40.25],
    ]) expect(pctToDb(pct), `${pct}`).toBeCloseTo(db, 1);
  });

  it("maps full scale to 0 dBFS", () => {
    expect(pctToDb(100)).toBe(0);
  });

});

/* ---------------- the client over the server's own streams (fake EventSource, no plugin keys) ---------------- */

class FakeSource {
  static all: FakeSource[] = [];
  static CLOSED = 2;
  readyState = 1;
  closed = false;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  constructor(readonly url: string) {
    FakeSource.all.push(this);
  }
  close() {
    this.closed = true;
    this.readyState = 2;
  }
  send(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }
}

const streams = (url: string) => FakeSource.all.filter((s) => s.url === url && !s.closed);

describe("the Wave Link client", () => {
  // Each test gets a fresh module: the client is a singleton that opens its streams once.
  const load = async () => {
    vi.resetModules();
    const mod = await import("@/lib/wavelink");
    const control = await import("@/lib/audio-control");
    const fixtures = await import("@/widgets/__fixtures__/wavelink");
    return { ...mod, ...control, ...fixtures };
  };
  const lastFrame = (emitter: { latest: { channels: { peakDb: number }[] } | undefined }) => emitter.latest?.channels.map((c) => c.peakDb);

  beforeEach(() => {
    vi.useFakeTimers();
    FakeSource.all = [];
    vi.stubGlobal("EventSource", FakeSource);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("reads the inventory from the audio state alone, in the widgets' units, and keeps the snapshot while it doesn't change", async () => {
    const { wavelink, wavelinkAudio, WL_LIVE } = await load();
    expect(wavelink.getState().status).toBe("absent");
    const seen: unknown[] = [];
    const off = wavelink.subscribeState((s) => seen.push(s));
    const audioStream = streams("/events/audio")[0];
    expect(audioStream, "the one audio stream").toBeDefined();
    expect(streams("/events/wavelink-meters"), "no meter stream before a meter wants one").toHaveLength(0);

    audioStream.send({ windows: { available: true }, wavelink: wavelinkAudio() });
    const state = wavelink.getState();
    expect(state.status).toBe("up");
    expect(state.appVersion).toBe(WL_LIVE.appVersion);
    expect(state.channels[0]).toMatchObject({ id: "music", level: 0.8, isMuted: false });
    expect(state.channels[0].mixes[1]).toMatchObject({ id: "monitor", level: 1, isMuted: true });
    expect(state.devices[0].inputs[0].gain).toMatchObject({ value: 0.6, valueDb: null });
    expect(state.mixes.map((m) => m.name)).toEqual(["Stream Mix", "Monitor Mix"]);
    expect(seen).toHaveLength(1);

    // Windows' volumes move the audio state all the time: the Wave Link part didn't change, so nothing is re-rendered.
    audioStream.send({ windows: { available: true, outputs: [{ id: "o", name: "Speakers", volume: 30, muted: false, default: true }] }, wavelink: wavelinkAudio() });
    expect(wavelink.getState()).toBe(state);
    expect(seen).toHaveLength(1);
    off();
  });

  it("maps the output devices, their mix and a missing level, and the gains and sends in dB", async () => {
    const { toWlState, EMPTY_AUDIO } = await load();
    const state = toWlState({
      ...EMPTY_AUDIO.wavelink,
      status: "up",
      appVersion: "3.5.0.5259",
      outputDevices: [{ id: "d", name: "Speakers", deviceType: "thirdParty", outputs: [{ id: "o1", name: "Speakers", muted: true, level: 50, mixId: "m" }, { id: "o2", name: "Line", muted: false, level: null, mixId: null }] }],
      channels: [{ id: "c", name: "Music", type: "Software", level: 27, muted: false, levelDb: -12.5, mixes: [{ id: "m", level: 100, muted: false, levelDb: 0 }], apps: [{ id: "a", name: "Player" }] }],
    });
    expect(state.outputDevices?.[0].outputs).toEqual([
      { id: "o1", name: "Speakers", isMuted: true, level: 0.5, mixId: "m" },
      { id: "o2", name: "Line", isMuted: false, level: null, mixId: null },
    ]);
    expect(state.channels[0]).toMatchObject({ level: 0.27, levelDb: -12.5, apps: [{ id: "a", name: "Player" }] });
    expect(state.channels[0].mixes[0]).toMatchObject({ level: 1, levelDb: 0 });
  });

  it("is absent whenever Wave Link isn't up, and silences the meters when it stops", async () => {
    const { wavelink, wavelinkAudio, meterKey, WL_LIVE } = await load();
    const off = wavelink.subscribeState(() => {});
    const emitter = wavelink.meterEmitter(meterKey.channel("music"));
    const stopMeter = emitter.subscribe(() => {});
    const audioStream = streams("/events/audio")[0];
    audioStream.send({ wavelink: wavelinkAudio() });
    streams("/events/wavelink-meters")[0].send({ full: true, meters: { "channel:music": { left: 50, right: 100, leftDb: -30, rightDb: 0 } } });
    expect(lastFrame(emitter)).toEqual([-30, 0]);

    audioStream.send({ wavelink: { ...wavelinkAudio(), status: "connecting" } });
    expect(wavelink.getState()).toMatchObject({ status: "absent", channels: [], devices: [] });
    expect(lastFrame(emitter), "the meter drops to the floor, not frozen on its last level").toEqual([SILENCE_DB, SILENCE_DB]);
    audioStream.send({ wavelink: wavelinkAudio() });
    expect(wavelink.getState().channels).toHaveLength(WL_LIVE.channels.length);
    stopMeter();
    off();
  });

  it("opens the meter stream only while a meter is subscribed, and closes it a moment after the last one leaves", async () => {
    const { wavelink, meterKey } = await load();
    const a = wavelink.meterEmitter(meterKey.channel("music"));
    const b = wavelink.meterEmitter(meterKey.mix("stream"));
    expect(a).toBe(wavelink.meterEmitter(meterKey.channel("music")));
    expect(streams("/events/wavelink-meters"), "asking for an emitter is not listening").toHaveLength(0);

    const offA = a.subscribe(() => {});
    const offB = b.subscribe(() => {});
    expect(streams("/events/wavelink-meters")).toHaveLength(1);
    offA();
    vi.advanceTimersByTime(5000);
    expect(streams("/events/wavelink-meters"), "one meter still listens").toHaveLength(1);

    offB();
    vi.advanceTimersByTime(1000);
    expect(streams("/events/wavelink-meters"), "not yet: a widget remounting must not reopen it").toHaveLength(1);
    // A remount in that moment keeps it.
    const offAgain = a.subscribe(() => {});
    vi.advanceTimersByTime(5000);
    expect(streams("/events/wavelink-meters")).toHaveLength(1);
    offAgain();
    vi.advanceTimersByTime(2500);
    expect(streams("/events/wavelink-meters")).toHaveLength(0);
    // And a new listener opens a new one.
    const offNew = a.subscribe(() => {});
    expect(streams("/events/wavelink-meters")).toHaveLength(1);
    offNew();
  });

  it("applies a full event, then only the deltas, and sends a meter only when it moved", async () => {
    const { wavelink, meterKey } = await load();
    const music = wavelink.meterEmitter(meterKey.channel("music"));
    const mic = wavelink.meterEmitter(meterKey.input("mic"));
    const frames: number[] = [];
    const offMusic = music.subscribe((f) => frames.push(f.channels[0].peakDb));
    const offMic = mic.subscribe(() => {});
    const meters = streams("/events/wavelink-meters")[0];

    meters.send({ full: true, meters: { "channel:music": { left: 100, right: 100 }, "input:mic": { left: 50, right: 50 } } });
    expect(frames.at(-1)).toBe(0);
    expect(lastFrame(mic)).toEqual([-30, -30]);
    const before = frames.length;

    // Another meter moved: this one isn't re-sent.
    meters.send({ meters: { "input:mic": { left: 25, right: 25 } }, removed: [] });
    expect(frames).toHaveLength(before);
    expect(lastFrame(mic)).toEqual([-45, -45]);

    // A removed meter falls to silence; the others stay.
    meters.send({ meters: {}, removed: ["input:mic"] });
    expect(lastFrame(mic)).toEqual([SILENCE_DB, SILENCE_DB]);
    expect(frames.at(-1)).toBe(0);

    // A full event is the whole truth: what it leaves out is gone.
    meters.send({ full: true, meters: { "input:mic": { left: 100, right: 100 } } });
    expect(frames.at(-1)).toBe(SILENCE_DB);
    expect(lastFrame(mic)).toEqual([0, 0]);

    meters.onmessage?.({ data: "not json" });
    expect(lastFrame(mic)).toEqual([0, 0]);
    offMusic();
    offMic();
  });

  it("seeds a meter that starts late with the levels it already has, and reads an old device key as the input", async () => {
    const { wavelink, meterKey } = await load();
    const first = wavelink.meterEmitter(meterKey.channel("music"));
    const off = first.subscribe(() => {});
    streams("/events/wavelink-meters")[0].send({ full: true, meters: { "channel:music": { left: 100, right: 50 }, "input:mic": { left: 50, right: 50 } } });
    expect(lastFrame(wavelink.meterEmitter(meterKey.channel("music")))).toEqual([0, -30]);
    expect(lastFrame(wavelink.meterEmitter(meterKey.device("mic"))), "an old `device:` key finds the input's meter").toEqual([-30, -30]);
    off();
  });

  it("falls silent when the server refuses the meter stream, and opens it again later while still wanted", async () => {
    const { wavelink, meterKey } = await load();
    const emitter = wavelink.meterEmitter(meterKey.channel("music"));
    const off = emitter.subscribe(() => {});
    const refused = streams("/events/wavelink-meters")[0];
    refused.send({ full: true, meters: { "channel:music": { left: 100, right: 100 } } });
    expect(lastFrame(emitter)).toEqual([0, 0]);

    refused.readyState = 2;
    refused.onerror?.();
    expect(lastFrame(emitter)).toEqual([SILENCE_DB, SILENCE_DB]);
    expect(refused.closed, "the refused stream is closed, not just dropped").toBe(true);
    // A listener that arrives meanwhile doesn't reopen it early.
    const early = wavelink.meterEmitter(meterKey.mix("m")).subscribe(() => {});
    expect(FakeSource.all.filter((s) => s.url === "/events/wavelink-meters")).toHaveLength(1);
    vi.advanceTimersByTime(5100);
    expect(FakeSource.all.filter((s) => s.url === "/events/wavelink-meters")).toHaveLength(2);
    early();
    off();
  });
});
