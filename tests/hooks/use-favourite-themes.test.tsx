// @vitest-environment happy-dom
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const KEY = "studio.themeFavourites";

/** A stand-in for /api/studio-prefs: what GET answers, and the PUT bodies it took. */
function serve(prefs: Record<string, unknown> | "down") {
  const puts: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (prefs === "down") throw new TypeError("Failed to fetch");
      if (init?.method === "PUT") {
        puts.push(JSON.parse(String(init.body)));
        return new Response("{}", { status: 200 });
      }
      return new Response(JSON.stringify(prefs), { status: 200 });
    })
  );
  return { puts };
}

/** The hook with a page-wide list of its own (a fresh module, as a fresh page). */
async function load() {
  vi.resetModules();
  return (await import("@/hooks/use-favourite-themes")).useFavouriteThemes;
}

describe("the favourite themes", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it("reads this browser's copy at once, and keeps it while the server is down", async () => {
    serve("down");
    localStorage.setItem(KEY, JSON.stringify(["cyberspec", "mine"]));
    const useFavouriteThemes = await load();
    const { result } = renderHook(() => useFavouriteThemes());
    expect(result.current.ids).toEqual(["cyberspec", "mine"]);
    await act(async () => {});
    expect(result.current.has("mine")).toBe(true);
    expect(result.current.has("hud")).toBe(false);
  });

  it("takes the server's list over this browser's copy, and remembers it here", async () => {
    localStorage.setItem(KEY, JSON.stringify(["old"]));
    serve({ [KEY]: ["hud", "paper"] });
    const useFavouriteThemes = await load();
    const { result } = renderHook(() => useFavouriteThemes());
    await waitFor(() => expect(result.current.ids).toEqual(["hud", "paper"]));
    expect(JSON.parse(localStorage.getItem(KEY) ?? "[]")).toEqual(["hud", "paper"]);
  });

  it("saves a star on the server and in this browser, and every reader sees it", async () => {
    const { puts } = serve({});
    const useFavouriteThemes = await load();
    const a = renderHook(() => useFavouriteThemes());
    const b = renderHook(() => useFavouriteThemes());
    await act(async () => {});
    act(() => a.result.current.toggle("hud"));
    expect(b.result.current.ids).toEqual(["hud"]);
    expect(JSON.parse(localStorage.getItem(KEY) ?? "[]")).toEqual(["hud"]);
    expect(puts).toEqual([{ [KEY]: ["hud"] }]);
    act(() => b.result.current.toggle("hud"));
    expect(a.result.current.ids).toEqual([]);
    expect(puts.at(-1)).toEqual({ [KEY]: [] });
  });

  it("holds at 50: a 51st star is not taken and nothing is sent", async () => {
    const full = Array.from({ length: 50 }, (_, i) => `t${i}`);
    localStorage.setItem(KEY, JSON.stringify(full));
    const { puts } = serve({});
    const useFavouriteThemes = await load();
    const { result } = renderHook(() => useFavouriteThemes());
    await act(async () => {});
    act(() => result.current.toggle("one-more"));
    expect(result.current.ids).toEqual(full);
    expect(puts).toEqual([]);
  });

  it("follows a change another window of this browser made", async () => {
    serve({});
    const useFavouriteThemes = await load();
    const { result } = renderHook(() => useFavouriteThemes());
    await act(async () => {});
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key: KEY, newValue: JSON.stringify(["neon-stripe"]) })));
    expect(result.current.ids).toEqual(["neon-stripe"]);
  });
});
