// @vitest-environment happy-dom
// The Theme page's installed themes (use-imported-packs.ts) while the server is slow, can't read its stores, or lists one that can't be
// read: what is listed, what is said, and what is registered with the app. The requests for a list are answered by the test, in its order.
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useImportedPacks } from "@/components/studio/use-imported-packs";
import { isLookId } from "@/looks/ids";
import { packageThemes, registerPackageThemes } from "@/looks/package-themes";
import { forgetUserPack, readUserPackList } from "@/looks/user-packs";
import { refreshPackages } from "@/widgets/scripted/packages";
import { readPackDir } from "../../../tools/validate-pack.mjs";

const ID = "theme.example.midnight";
const walk = (dir: string, at = ""): string[] => readdirSync(join(dir, at)).flatMap((n) => (statSync(join(dir, at, n)).isDirectory() ? walk(dir, `${at}${n}/`) : [`${at}${n}`]));
const DIR = "themes/example";
const MANIFEST = JSON.parse(readFileSync(join(DIR, "theme.json"), "utf8"));
const THEME = { id: ID, kind: "theme", title: MANIFEST.title, version: MANIFEST.version, origin: "import", manifestSha256: "a".repeat(64), trust: { state: "verified", signer: "themely", reason: null }, manifest: MANIFEST, files: walk(DIR) };

// biome-ignore lint/suspicious/noExplicitAny: fixtures edit parsed JSON of any shape.
type Json = any;
/** Field Kit's files as a user's own pack `mine`. */
const MINE = (() => {
  const src = readPackDir("tests/fixtures/packs/sample/field-kit", /\.tsx?$/);
  const all = new Map<string, Uint8Array>(src.files.filter((f: Json) => f.path !== "pack.css").map((f: Json) => [f.path, f.bytes]));
  const pack = structuredClone(src.pack) as Json;
  const look = structuredClone(src.look) as Json;
  pack.id = look.id = "mine";
  pack.fonts = pack.fonts.map((f: Json) => ({ ...f, family: f.family.replace("pack-", "pack-mine-") }));
  for (const k of Object.keys(look.fonts)) look.fonts[k] = look.fonts[k].replace("pack-", "pack-mine-");
  pack.assets = [...all].filter(([p]) => p.startsWith("assets/")).map(([p, b]) => ({ file: p.slice(7), bytes: b.length }));
  const text = (v: object) => new TextEncoder().encode(JSON.stringify(v));
  return all.set("pack.json", text(pack)).set("look.json", text(look));
})();
const PACK = { id: "mine", name: "Mine", size: 1 };

const DOWN = () => Response.json({ error: "can't be read", code: "store_unreadable" }, { status: 503 });
/** What each list answers now; a test that orders the answers itself puts a promise here. */
let packs: () => Response | Promise<Response>;
let packages: () => Response | Promise<Response>;
/** Holds a package's files back until it is let go. */
let files: Promise<void> | undefined;

beforeEach(() => {
  packs = () => Response.json([]);
  packages = () => Response.json([]);
  files = undefined;
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === "/api/packs") return packs();
    if (url === "/api/packages") return packages();
    const own = /^\/api\/packs\/mine\/(.+)$/.exec(url)?.[1];
    if (own) return MINE.has(own) ? new Response(MINE.get(own) as BodyInit) : new Response("", { status: 404 });
    const path = url.startsWith(`/api/packages/${ID}/`) ? decodeURIComponent(url.slice(`/api/packages/${ID}/`.length)) : "";
    await files;
    return THEME.files.includes(path) ? new Response(new Uint8Array(readFileSync(join(DIR, path)))) : new Response("", { status: 404 });
  });
});
afterEach(async () => {
  cleanup();
  // the lists are kept past a page: leave both empty, and nothing registered
  packs = packages = () => Response.json([]);
  files = undefined;
  await readUserPackList();
  await refreshPackages();
  await registerPackageThemes();
  forgetUserPack("mine");
  vi.unstubAllGlobals();
});

type Hook = { current: ReturnType<typeof useImportedPacks> };
const names = (r: Hook) => r.current.packs.map((p) => p.name);
const open = async () => {
  const { result, unmount } = renderHook(() => useImportedPacks());
  return { result, unmount };
};
const refresh = (r: Hook) => act(async () => void (await r.current.refresh()));
const rest = () => act(async () => void (await new Promise((r) => setTimeout(r, 30))));
/** The next answers of a list, in the test's hands. */
function held(): { ask: () => Promise<Response>; out: ((r: Response) => void)[] } {
  const out: ((r: Response) => void)[] = [];
  return { out, ask: () => new Promise<Response>((r) => out.push(r)) };
}

describe("a read that was overtaken by a newer one", () => {
  it("registers no theme the newer one no longer has, and drops none it has", async () => {
    for (const newer of [[], [THEME]] as object[][]) {
      const lists = held();
      packages = lists.ask;
      const { result, unmount } = await open();
      await waitFor(() => expect(lists.out).toHaveLength(1));
      act(() => void result.current.refresh());
      await waitFor(() => expect(lists.out).toHaveLength(2));
      lists.out[1](Response.json(newer));
      await waitFor(() => expect(isLookId(ID)).toBe(newer.length > 0));
      await rest();
      lists.out[0](Response.json(newer.length ? [] : [THEME]));
      await rest();
      expect(isLookId(ID), "what the newer answer said").toBe(newer.length > 0);
      expect(names(result)).toEqual(newer.length ? [MANIFEST.title] : []);
      unmount();
    }
  });

  it("registers no pack the newer one no longer has", async () => {
    const lists = held();
    packs = lists.ask;
    const { result } = await open();
    await waitFor(() => expect(lists.out).toHaveLength(1));
    act(() => void result.current.refresh());
    await waitFor(() => expect(lists.out).toHaveLength(2));
    lists.out[1](Response.json([]));
    await rest();
    lists.out[0](Response.json([PACK]));
    await rest();
    expect(isLookId("mine")).toBe(false);
    expect(names(result)).toEqual([]);
  });

  it("does nothing when its theme's files come after the theme was removed", async () => {
    let letGo = () => {};
    files = new Promise((r) => (letGo = r));
    packages = () => Response.json([THEME]);
    await refreshPackages();
    const older = registerPackageThemes();
    await rest();
    packages = () => Response.json([]);
    await refreshPackages();
    expect(await registerPackageThemes()).toEqual([]);
    letGo();
    expect(await older).toEqual([]);
    expect(isLookId(ID)).toBe(false);
  });

  it("does nothing once the page is gone", async () => {
    const lists = held();
    packages = lists.ask;
    const { unmount } = await open();
    await waitFor(() => expect(lists.out).toHaveLength(1));
    unmount();
    lists.out[0](Response.json([THEME]));
    await rest();
    expect(isLookId(ID)).toBe(false);
  });
});

describe("stores that can't be read", () => {
  it("on the first read says so, with nothing listed, and a retry lists them", async () => {
    packs = packages = DOWN;
    const { result } = await open();
    await waitFor(() => expect(result.current.unread).toBe(true));
    expect(names(result)).toEqual([]);
    packs = () => Response.json([PACK]);
    packages = () => Response.json([THEME]);
    await refresh(result);
    expect([names(result), result.current.unread]).toEqual([["Mine", MANIFEST.title], false]);
  });

  it("keep what was listed and worn, on a page opened meanwhile too, until they say it is gone", async () => {
    packs = () => Response.json([PACK]);
    packages = () => Response.json([THEME]);
    const first = await open();
    await waitFor(() => expect(names(first.result)).toHaveLength(2));
    packs = packages = DOWN;
    await refresh(first.result);
    first.unmount();
    const { result } = await open();
    await waitFor(() => expect(result.current.unread).toBe(true));
    expect(names(result)).toEqual(["Mine", MANIFEST.title]);
    expect([isLookId("mine"), isLookId(ID)]).toEqual([true, true]);
    packs = packages = () => Response.json([]);
    await refresh(result);
    expect([names(result), result.current.unread, isLookId(ID)]).toEqual([[], false, false]);
  });
});

describe("an entry that can't be read now, or whose copies wait", () => {
  it("stays listed under its name and worn, and is marked", async () => {
    packs = () => Response.json([PACK]);
    packages = () => Response.json([THEME]);
    const { result } = await open();
    await waitFor(() => expect(names(result)).toHaveLength(2));
    packs = () => Response.json([{ id: "mine", name: "mine", size: 1, unreadable: true }]);
    packages = () => Response.json([{ id: ID, origin: "import", problems: ["look.json: can't be read"], unreadable: true }]);
    await refresh(result);
    expect(result.current.packs.map((p) => [p.name, p.unreadable])).toEqual([["Mine", true], [MANIFEST.title, true]]);
    expect([isLookId("mine"), isLookId(ID), packageThemes().length]).toEqual([true, true, 1]);
    expect(result.current.refused).toEqual([]);
  });

  it("names the packs and themes that wait, and no waiting widget", async () => {
    packs = () => Response.json([], { headers: { "X-Recovery-Pending": "mine" } });
    packages = () => Response.json([], { headers: { "X-Recovery-Pending": `plugin.me.clock,${ID}` } });
    const { result } = await open();
    await waitFor(() => expect(result.current.pending).toEqual(["mine", ID]));
  });
});
