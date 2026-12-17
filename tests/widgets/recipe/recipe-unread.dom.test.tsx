// @vitest-environment happy-dom
// A recipe whose files the server can't give just now (recipe/store.ts, RecipeWidget.tsx): that is not a recipe the server doesn't have,
// it is not kept as the answer, and a placement draws it by itself once it can be read.
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fixtureFiles } from "./fixture-files";

const ID = "recipe:cpu-card";
const FILES = fixtureFiles("cpu-card");
const ENTRY = { id: ID, kind: "recipe", name: "CPU card", version: "1.0.0", size: 10, origin: "studio", trust: "unsigned" };
const DOWN = () => Response.json({ error: "can't be read", code: "store_unreadable" }, { status: 503 });
const OFFLINE = () => Promise.reject(new TypeError("no network"));

type Answer = (url: string, init?: RequestInit) => Response | Promise<Response>;
/** The server with the recipe in its folder. */
const HEALTHY: Answer = (url) => {
  if (url === "/api/widgets") return Response.json([ENTRY]);
  const file = FILES.find((f) => url === `/api/widgets/recipe.cpu-card/${f.path}`);
  return file ? new Response(file.bytes as BodyInit) : new Response(null, { status: 404 });
};
const EMPTY: Answer = (url) => (url === "/api/widgets" ? Response.json([]) : new Response(null, { status: 404 }));

let answer: Answer;
let asked: string[];
let store: typeof import("@/widgets/recipe/store");
let resolve: typeof import("@/widgets/recipe/resolve");
let RecipeWidget: typeof import("@/widgets/recipe/RecipeWidget").default;
beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  asked = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.startsWith("/api/widgets")) asked.push(`${init?.method ?? "GET"} ${url}`);
    return answer(url, init);
  });
  vi.resetModules();
  store = await import("@/widgets/recipe/store");
  resolve = await import("@/widgets/recipe/resolve");
  RecipeWidget = (await import("@/widgets/recipe/RecipeWidget")).default;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const text = () => document.body.textContent ?? "";
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("a recipe first asked for while the server can't read it", () => {
  it("is drawn once a file that could not be read, though the list could, can be", async () => {
    answer = (url, init) => (url.endsWith("recipe.json") ? DOWN() : HEALTHY(url, init));
    render(<RecipeWidget recipe={ID} data={{}} />);
    await waitFor(() => expect(text()).toContain("can't be read right now"));
    asked = [];
    await wait(60_000);
    expect(asked.filter((a) => a.endsWith("recipe.json")).length, "bounded: not one request after another").toBeLessThan(30);
    answer = HEALTHY;
    await wait(15_000);
    await waitFor(() => expect(text()).not.toContain("can't be read right now"));
    asked = [];
    await wait(60_000);
    expect(asked, "and the server is left alone").toEqual([]);
  });

  it.each([
    ["the folder can't be read", DOWN],
    ["no network", OFFLINE],
    ["the entry can't be read", (url: string) => (url === "/api/widgets" ? Response.json([{ ...ENTRY, trust: "refused:it can't be read right now", unreadable: true }]) : DOWN())],
  ] as [string, Answer][])("(%s) is drawn by itself once it can be read", async (_, down) => {
    answer = down;
    render(<RecipeWidget recipe={ID} data={{}} />);
    await waitFor(() => expect(text()).toContain("can't be read right now"));
    expect(text()).not.toContain("not on this server");
    await wait(60_000);
    expect(asked.length, "bounded: not one request after another").toBeLessThan(30);
    answer = HEALTHY;
    await wait(30_000);
    await waitFor(() => expect(text()).not.toContain("Widget not available"));
    expect((await store.loadRecipe(ID)).recipe?.id).toBe(ID);
    expect(resolve.recipeModule(ID)?.readsFor?.(undefined)).not.toEqual([]);
    // and then it is asked for no more
    const n = asked.length;
    await wait(120_000);
    expect(asked).toHaveLength(n);
  });

  it("is missing only when the server says so, and that is the answer", async () => {
    answer = EMPTY;
    render(<RecipeWidget recipe={ID} data={{}} />);
    await waitFor(() => expect(text()).toContain("is not on this server"));
    const n = asked.length;
    await wait(120_000);
    expect(asked).toHaveLength(n);
  });

  it("is not taken for a broken package when one of its files can't be read, and is read again at once when the store can", async () => {
    let once = true;
    answer = (url, init) => {
      if (!url.endsWith("/recipe.json") || !once) return HEALTHY(url, init);
      once = false;
      return DOWN();
    };
    expect((await store.loadRecipe(ID)).recipe?.id).toBe(ID);
    // a file that fails every time, in a store that can be read: three times is enough
    store.forgetRecipe(ID);
    asked = [];
    answer = (url, init) => (url.endsWith("/recipe.json") ? DOWN() : HEALTHY(url, init));
    expect(await store.loadRecipe(ID)).toMatchObject({ unread: true });
    expect(asked.filter((a) => a.endsWith("/recipe.json"))).toHaveLength(3);
  });
});

describe("a package just stored", () => {
  it("is not taken off again because it couldn't be read back", async () => {
    answer = (_, init) => (init?.method === "POST" ? Response.json({}) : DOWN());
    expect(await store.storePackage(FILES)).toMatch(/stored.*can't be read/);
    expect(asked.filter((a) => a.startsWith("DELETE"))).toEqual([]);
  });
});
