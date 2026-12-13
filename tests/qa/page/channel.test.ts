import { afterEach, describe, expect, it, vi } from "vitest";
import { answerCommand, backoff, openChannel, probeChannel, readEvents, RESULT_MAX_BYTES, type ChannelEvent } from "@/qa/page/channel";

// The page's side of the agent channel: the event stream read off a fetch (an EventSource cannot send the X-QA-Notes header), and
// tried again with a backoff when the server goes away.
const streamOf = (...chunks: string[]) =>
  new Response(
    new ReadableStream<Uint8Array>({
      start(c) {
        for (const chunk of chunks) c.enqueue(new TextEncoder().encode(chunk));
        c.close();
      },
    })
  );

afterEach(() => vi.useRealTimers());

describe("the agent channel", () => {
  it("reads whole events, skips comments and keeps a partial one for the next chunk", () => {
    const read = readEvents('data: {"type":"hello"}\n\n: keep-alive\n\ndata: {"type":"act');
    expect(read.events).toEqual([{ type: "hello" }]);
    expect(read.rest).toBe('data: {"type":"act');
    expect(readEvents(`${read.rest}ivity"}\r\n\r\n`).events).toEqual([{ type: "activity" }]);
  });

  it("backs off 1 s, doubling, to at most 30 s", () => {
    expect([0, 1, 2, 3, 4, 5, 9].map(backoff)).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000]);
  });

  it("asks with the header, says whether the app's server answers for the agent, and reconnects after the stream ends", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(async (url: RequestInfo | URL, _init?: RequestInit) => (String(url).endsWith("/inbox") ? Response.json({ items: [] }) : streamOf('data: {"type":"hello","proposals":[],"activity":[],"lastCall":null}\n\n')));
    expect(await probeChannel(fetch)).toBe(true);
    expect(fetch.mock.calls[0][1]).toMatchObject({ headers: { "X-QA-Notes": "1" } });
    expect(await probeChannel(vi.fn(async () => new Response("off", { status: 404 })))).toBe(false);

    const events: ChannelEvent[] = [];
    const states: boolean[] = [];
    const stop = openChannel((e) => events.push(e), (open) => states.push(open), fetch);
    await vi.waitFor(() => expect(states).toEqual([true, false]));
    expect(events.map((e) => e.type)).toEqual(["hello"]);
    expect(fetch.mock.calls.at(-1)?.[1]).toMatchObject({ headers: { "X-QA-Notes": "1" } });
    await vi.advanceTimersByTimeAsync(backoff(0));
    await vi.waitFor(() => expect(events).toHaveLength(2));
    stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(events).toHaveLength(2);
  });

  it("answers a command whatever happens: a result too large, one that does not serialize, or one refused is answered as an error", async () => {
    const post = vi.fn(async (_id: string, _o: unknown) => undefined);
    await answerCommand("a", { ok: true, result: { n: 1 } }, post);
    expect(post).toHaveBeenLastCalledWith("a", { ok: true, result: { n: 1 } });
    await answerCommand("b", { ok: true, result: "x".repeat(RESULT_MAX_BYTES) }, post);
    expect(post).toHaveBeenLastCalledWith("b", { ok: false, error: expect.stringMatching(new RegExp(`^the page's result is too large \\(\\d+ bytes, over ${RESULT_MAX_BYTES}\\)`)) });
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    await answerCommand("c", { ok: true, result: loop }, post);
    expect(post).toHaveBeenLastCalledWith("c", { ok: false, error: expect.stringContaining("does not serialize") });
    const refusing = vi.fn(async (_id: string, o: { ok: boolean }) => {
      if (o.ok) throw new Error("qa: the body is too large");
    });
    await answerCommand("d", { ok: true, result: 1 }, refusing);
    expect(refusing).toHaveBeenLastCalledWith("d", { ok: false, error: "the server refused the page's result: qa: the body is too large" });
    await answerCommand("e", { ok: false, error: "no widget Nope" }, post);
    expect(post).toHaveBeenLastCalledWith("e", { ok: false, error: "no widget Nope" });
  });
});
