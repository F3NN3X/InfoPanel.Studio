import { describe, expect, it, vi } from "vitest";
import { clearHistory, fetchHistory, historyStatus, seeded } from "@/lib/studio-history";

// The client of the server's sensor history: what a graph asks for, what it seeds from, and that every failure is no
// history (the graph then starts empty, as it did before the server recorded anything).

const NOW = 1_800_000_000_000;

const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("fetchHistory", () => {
  it("asks for the `points` seconds before the live samples began and keeps the values of the keys that have some", async () => {
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      answer({ enabled: true, tier: "raw", series: { "cpu.load": [[NOW - 2000, 10], [NOW - 1000, 20]], "gpu.load": [], "fan.rpm": [[NOW - 60_000, 900, 800, 1000]] } }),
    );
    const found = await fetchHistory(["cpu.load", "gpu.load", "fan.rpm", "cpu.load"], 40, NOW, fetchImpl as typeof fetch);
    expect([...found]).toEqual([
      ["cpu.load", [10, 20]],
      ["fan.rpm", [900]],
    ]);
    const url = new URL(String(fetchImpl.mock.calls[0]?.[0]), "http://x");
    expect(url.pathname).toBe("/api/history");
    expect(url.searchParams.getAll("key")).toEqual(["cpu.load", "gpu.load", "fan.rpm"]);
    // The second the first live sample may come from is left out, so the past never repeats it.
    expect([url.searchParams.get("from"), url.searchParams.get("to"), url.searchParams.get("points")]).toEqual([String(NOW - 41_000), String(NOW - 1000), "40"]);
  });

  it("splits more than 32 keys over requests", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const keys = new URL(String(input), "http://x").searchParams.getAll("key");
      return answer({ enabled: true, series: Object.fromEntries(keys.map((k) => [k, [[NOW, 1]]])) });
    });
    const keys = Array.from({ length: 40 }, (_, i) => `k.${i}`);
    const found = await fetchHistory(keys, 10, NOW, fetchImpl as typeof fetch);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(found.size).toBe(40);
  });

  it("is no history when the server has none, refuses, is off or can't be reached", async () => {
    const cases: (() => Promise<Response>)[] = [
      async () => answer({ enabled: true, series: { a: [] } }),
      async () => answer({ error: "no" }, 404),
      async () => answer({ enabled: false, series: {} }),
      async () => new Response("not json", { status: 200 }),
      async () => {
        throw new TypeError("Failed to fetch");
      },
    ];
    for (const reply of cases) expect((await fetchHistory(["a"], 10, NOW, reply as typeof fetch)).size).toBe(0);
    const never = vi.fn();
    expect((await fetchHistory([], 10, NOW, never as typeof fetch)).size).toBe(0);
    expect(never).not.toHaveBeenCalled();
  });
});

describe("seeded", () => {
  it("puts the recorded past before the live samples, keeping the last `len`", () => {
    expect(seeded([1, 2, 3], [4, 5], 4)).toEqual([2, 3, 4, 5]);
    const live = [7];
    expect(seeded([], live, 4)).toBe(live);
  });
});

describe("the Settings calls", () => {
  it("reads the status, or null without a server", async () => {
    const keep = { raw: 6 * 3_600_000, minute: 7 * 86_400_000 };
    expect(await historyStatus((async () => answer({ enabled: true, bytes: 4096, keys: 3, recording: 2, keep })) as typeof fetch)).toEqual({ enabled: true, bytes: 4096, keys: 3, keep });
    expect(await historyStatus((async () => answer({ enabled: true, bytes: 1, keys: 0, keep: { raw: "x" } })) as typeof fetch)).toEqual({ enabled: true, bytes: 1, keys: 0 });
    expect(await historyStatus((async () => answer({}, 500)) as typeof fetch)).toBeNull();
  });

  it("clears with the control write headers and passes a refusal on", async () => {
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => answer({ enabled: true, bytes: 8192, keys: 0 }));
    expect(await clearHistory(fetchImpl as typeof fetch)).toEqual({ enabled: true, bytes: 8192, keys: 0 });
    const init = fetchImpl.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe("DELETE");
    expect(init.headers).toEqual({ "Content-Type": "application/json", "X-Dashboard-Control": "1" });
    expect(await clearHistory((async () => new Response("history is cleared on this computer only", { status: 403 })) as typeof fetch)).toBe(
      "history is cleared on this computer only",
    );
  });
});
