// @vitest-environment happy-dom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SetupClient, SetupState, SetupTicket } from "@/lib/setup-request";
import { useSetupRequest } from "@/lib/use-setup-request";

const NOW = 1_000_000;
const ticket = (id: string, ttl = 120_000): SetupTicket => ({ id, kind: "browser", expiresAt: NOW + ttl });

function fake(tickets: SetupTicket[], answers: Record<string, SetupState> = {}) {
  const queue = [...tickets];
  const client: SetupClient = {
    request: vi.fn(async () => {
      const next = queue.shift();
      if (!next) throw new Error("the server is not running");
      return next;
    }),
    state: vi.fn(async (id) => answers[id] ?? "pending"),
  };
  return { client, answers };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

const tick = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

describe("useSetupRequest", () => {
  it("polls while pending and settles delivered when the studio takes it", async () => {
    const { client, answers } = fake([ticket("a")]);
    const { result } = renderHook(() => useSetupRequest(client));
    expect(result.current.request.phase).toBe("idle");
    await act(async () => result.current.start());
    expect(result.current.request.phase).toBe("pending");
    await tick(2000);
    expect(result.current.request.phase).toBe("pending");
    answers.a = "consumed";
    await tick(1000);
    expect(result.current.request).toEqual({ phase: "delivered" });
    const polls = vi.mocked(client.state).mock.calls.length;
    await tick(5000);
    expect(vi.mocked(client.state).mock.calls.length).toBe(polls);
  });

  it("times out visibly when nothing takes it, and Try again files a fresh request", async () => {
    const { client } = fake([ticket("a", 3000), ticket("b")], { a: "expired" });
    const { result } = renderHook(() => useSetupRequest(client));
    await act(async () => result.current.start());
    await tick(4000);
    expect(result.current.request).toEqual({ phase: "expired" });
    await act(async () => result.current.start());
    expect(result.current.request).toMatchObject({ phase: "pending", ticket: { id: "b" } });
    expect(client.request).toHaveBeenCalledTimes(2);
  });

  it("two requests in a row: the page follows the latest one, even when the first answers last", async () => {
    let releaseFirst: (t: SetupTicket) => void = () => {};
    const client: SetupClient = {
      request: vi
        .fn<() => Promise<SetupTicket>>()
        .mockImplementationOnce(() => new Promise((resolve) => (releaseFirst = resolve)))
        .mockImplementationOnce(async () => ticket("second")),
      state: vi.fn(async (id) => (id === "second" ? "consumed" : "replaced")),
    };
    const { result } = renderHook(() => useSetupRequest(client));
    await act(async () => result.current.start());
    await act(async () => result.current.start());
    expect(result.current.request).toMatchObject({ phase: "pending", ticket: { id: "second" } });
    await act(async () => releaseFirst(ticket("first")));
    expect(result.current.request).toMatchObject({ phase: "pending", ticket: { id: "second" } });
    await tick(1000);
    expect(result.current.request).toEqual({ phase: "delivered" });
  });

  it("a request that cannot be filed fails with the reason", async () => {
    const { client } = fake([]);
    const { result } = renderHook(() => useSetupRequest(client));
    await act(async () => result.current.start());
    expect(result.current.request).toEqual({ phase: "failed", error: "the server is not running" });
  });

  it("a server that forgot the request (a restart) is neither delivered nor failed", async () => {
    const { client } = fake([ticket("a")], { a: "unknown" });
    const { result } = renderHook(() => useSetupRequest(client));
    await act(async () => result.current.start());
    await tick(1000);
    expect(result.current.request.phase).toBe("unknown");
  });
});
