import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bodyReads, pageReads } from "./body-reads";

const { settled, advance, onClock, until } = bodyReads();
const later = setTimeout;
/** An answer whose body takes `ms` of real time. */
const slow = (ms: number, body = "[]") => new Response(new ReadableStream({ start: (c) => void later(() => (c.enqueue(new TextEncoder().encode(body)), c.close()), ms) }));

describe("bodyReads", () => {
  const had = [Response.prototype.json, Blob.prototype.arrayBuffer];
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  afterAll(() => expect([Response.prototype.json, Blob.prototype.arrayBuffer], "each test puts the reads back").toEqual(had));

  it("waits for the reads that have started and for those that follow from them", async () => {
    const heard: string[] = [];
    void (async () => {
      for (const name of ["first", "second"]) {
        await slow(20).json();
        heard.push(name);
      }
      await slow(20)
        .json()
        .then(() => Promise.reject(new Error("a read that fails ends too")))
        .catch(() => heard.push("third"));
    })();
    await settled();
    expect(heard).toEqual(["first", "second", "third"]);
  });

  it("waits for a file's bytes as for an answer's", async () => {
    const heard: string[] = [];
    const file = new File([new Uint8Array(4_000_000)], "big.bin");
    void file.arrayBuffer().then(async (b) => {
      heard.push(`${b.byteLength}`);
      heard.push(await new Blob(["after it"]).text());
    });
    await settled();
    expect(heard).toEqual(["4000000", "after it"]);
  });

  it("waits until something is seen, on no clock of the test's", async () => {
    let seen = false;
    later(() => (seen = true), 40);
    const start = Date.now();
    await until(() => seen);
    expect(seen).toBe(true);
    expect(Date.now()).toBe(start);
  });

  it("moves the clock only between reads, so a retry that is timed from the end of one is not missed", async () => {
    const at: number[] = [];
    const start = Date.now();
    const poll = async () => {
      at.push(Date.now() - start);
      await slow(10).json();
      setTimeout(() => void poll(), 10_000);
    };
    void poll();
    await advance(29_999);
    expect(at).toEqual([0, 10_000, 20_000]);
    await advance(1);
    expect(at, "by as much as it was told, and no more").toEqual([0, 10_000, 20_000, 30_000]);
    expect(Date.now() - start).toBe(30_000);
  });

  it("doesn't wait for a body that ends on the fake clock until it has", async () => {
    let ended = false;
    const body = new ReadableStream({ start: (c) => void setTimeout(() => (c.close(), (ended = true)), 5000) });
    let read = false;
    void onClock(new Response(body), () => ended)
      .text()
      .then(() => (read = true));
    await advance(4900);
    expect(read).toBe(false);
    await advance(100);
    expect(read).toBe(true);
  });
});

describe("pageReads", () => {
  it("waits for the reads that are out and for those that follow from them", async () => {
    const ended = pageReads();
    const heard: string[] = [];
    void (async () => {
      for (const name of ["first", "second"]) {
        await slow(20).json();
        heard.push(name);
      }
    })();
    await ended();
    expect(heard).toEqual(["first", "second"]);
  });

  it("gives up on a body that never ends", async () => {
    const ended = pageReads(50);
    let end = () => {};
    void new Response(new ReadableStream({ start: (c) => void (end = () => c.close()) })).text();
    const start = performance.now();
    await ended();
    expect(performance.now() - start).toBeGreaterThanOrEqual(45);
    end();
  });
});
