// The page's event streams over one connection (src/lib/event-mux.ts): one EventSource to /events/mux for every /events/* stream
// open at once, each stream getting its own events by name, reopened when the set changes or a stream ends.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GATHER_MS, openEvents, setEventMux } from "@/lib/event-mux";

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
});
