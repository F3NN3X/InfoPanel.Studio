// The page's event streams over one connection (src/lib/event-mux.ts): one EventSource to /events/mux for every /events/* stream
// open at once, each stream getting its own events by name, reopened when the set changes or a stream ends.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GATHER_MS, openEvents, setEventMux } from "@/lib/event-mux";
import { SensorStore } from "@/lib/sensor-store";

class FakeSource {
  static all: FakeSource[] = [];
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((e: MessageEvent<string>) => void) | null = null;
  closed = false;
  constructor(readonly url: string) {
    FakeSource.all.push(this);
  }
  close() {
    this.closed = true;
  }
  send(s: number, e: string, d = "") {
    this.onmessage?.(new MessageEvent("message", { data: JSON.stringify({ s, e, d }) }));
  }
}
const live = () => FakeSource.all.filter((s) => !s.closed);
const tick = () => new Promise((r) => setTimeout(r, GATHER_MS + 5));
/** The open connection that carries `path`, once there is one: the sensor store opens its stream when it is ready, not within a set time. */
const carrying = (path: string) =>
  vi.waitFor(
    () => {
      const source = live().find((s) => s.url.includes(encodeURIComponent(path)));
      if (!source) throw new Error(`no open connection carries ${path}`);
      return source;
    },
    { timeout: 4000, interval: 5 }
  );

describe("the event mux", () => {
  const real = globalThis.EventSource;
  beforeEach(() => {
    FakeSource.all = [];
    (globalThis as { EventSource: unknown }).EventSource = FakeSource;
    setEventMux(true);
  });
  afterEach(() => {
    (globalThis as { EventSource: unknown }).EventSource = real;
    setEventMux(false);
  });

  it("carries every /events stream opened at once on one connection, each getting its own events", async () => {
    const config = openEvents("/events/config");
    const touch = openEvents("/events/touch?panel=panel-1");
    const got: string[] = [];
    config.onmessage = (e) => got.push(`config:${e.data}`);
    touch.addEventListener("tap", (e) => got.push(`touch tap:${(e as MessageEvent).data}`));
    await tick();
    expect(live()).toHaveLength(1);
    expect(live()[0].url).toBe(`/events/mux?s=${encodeURIComponent("/events/config")}&s=${encodeURIComponent("/events/touch?panel=panel-1")}`);
    live()[0].onopen?.();
    expect(config.readyState).toBe(1);
    live()[0].send(0, "message", '{"v":1}');
    live()[0].send(1, "tap", "x");
    live()[0].send(1, "message", "not for config");
    expect(got).toEqual(['config:{"v":1}', "touch tap:x"]);
  });

  it("reopens with the streams still open when one closes, and closes when none are", async () => {
    const a = openEvents("/events/config");
    const b = openEvents("/events/extras");
    await tick();
    let opens = 0;
    a.onopen = () => opens++;
    live()[0].onopen?.();
    b.close();
    await tick();
    expect(live()).toHaveLength(1);
    live()[0].onopen?.();
    expect(opens, "a stream the new set still carries isn't opened again").toBe(1);
    expect(live()[0].url).toBe(`/events/mux?s=${encodeURIComponent("/events/config")}`);
    a.close();
    await tick();
    expect(live()).toHaveLength(0);
  });

  it("a stream that ended reports an error and the set opens again", async () => {
    const a = openEvents("/events/streamdeck");
    let errors = 0;
    a.onerror = () => errors++;
    await tick();
    const first = live()[0];
    first.send(0, "__end");
    await tick();
    expect(errors).toBe(1);
    expect(first.closed).toBe(true);
    expect(live()).toHaveLength(1);
  });

  it("opens a plain EventSource for anything that isn't the server's own /events stream", async () => {
    openEvents("http://127.0.0.1:3921/events?prefix=libre.");
    await tick();
    expect(live().map((s) => s.url)).toEqual(["http://127.0.0.1:3921/events?prefix=libre."]);
  });

  describe("the sensor store over the mux (F-018)", () => {
    const BATT = "/events/devices?prefix=battery.";
    const snap = (sensors: Record<string, object>) => JSON.stringify({ timestamp: 1, sensors });
    const reading = (value: number) => ({ value, unit: "%" });
    const setup = async () => {
      const store = new SensorStore("http://api", (url) => openEvents(url) as never, (() => {}) as never);
      store.retain(["battery."]);
      const first = await carrying(BATT);
      first.onopen?.();
      first.send(0, "message", snap({ "battery.1.m1.percent": reading(70), "battery.2.kb.percent": reading(50) }));
      return { store, first };
    };
    const rebuild = async () => {
      openEvents("/events/config");
      const next = await carrying("/events/config");
      next.onopen?.();
      return next;
    };

    it("drops a key removed in the gap of a mux rebuild when the replacement snapshot lacks it", async () => {
      const { store, first } = await setup();
      const next = await rebuild();
      expect(first.closed).toBe(true);
      expect(next.url).toContain(encodeURIComponent(BATT));
      next.send(0, "message", snap({ "battery.1.m1.percent": reading(70) }));
      expect(Object.keys(store.getValues())).toEqual(["battery.1.m1.percent"]);
    });

    it("drops everything under the prefix when the replacement snapshot is empty, and leaves other prefixes", async () => {
      const { store, first } = await setup();
      first.send(0, "message", snap({ "weather.x.temp": reading(3) }));
      const next = await rebuild();
      next.send(0, "message", snap({}));
      expect(Object.keys(store.getValues())).toEqual(["weather.x.temp"]);
    });

    it("keeps the retained reader's open count at one across a rebuild", async () => {
      const store = new SensorStore("http://api", (url) => openEvents(url) as never, (() => {}) as never);
      let opens = 0;
      const mine = openEvents("/events/extras");
      mine.onopen = () => opens++;
      store.retain(["battery."]);
      (await carrying(BATT)).onopen?.();
      await rebuild();
      expect(opens).toBe(1);
    });

    it("control: a real reconnect resets the prefix", async () => {
      const { store, first } = await setup();
      first.onerror?.();
      first.onopen?.();
      first.send(0, "message", snap({ "battery.1.m1.percent": reading(70) }));
      expect(Object.keys(store.getValues())).toEqual(["battery.1.m1.percent"]);
    });

    it("control: an ordinary delta and an explicit removal", async () => {
      const { store, first } = await setup();
      first.send(0, "message", snap({ "battery.1.m1.percent": reading(60) }));
      expect(store.getValues()["battery.2.kb.percent"]).toEqual(reading(50));
      first.send(0, "message", JSON.stringify({ timestamp: 2, removed: ["battery.2.kb.percent"] }));
      expect(Object.keys(store.getValues())).toEqual(["battery.1.m1.percent"]);
    });

    it("control: an unchanged sensor keeps its object across a rebuild", async () => {
      const { store, first } = await setup();
      const before = store.getValues()["battery.1.m1.percent"];
      first.send(0, "message", snap({ "battery.1.m1.percent": reading(70), "battery.2.kb.percent": reading(50) }));
      expect(store.getValues()["battery.1.m1.percent"]).toBe(before);
    });
  });
});
