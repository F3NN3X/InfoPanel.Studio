// The list of stored widgets (recipe/store.ts): a server that can't read its folder is not one with no widgets.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const item = (over: object = {}) => ({ id: "recipe:cpu-card", kind: "recipe", name: "CPU card", version: "1.0.0", size: 10, origin: "studio", trust: "unsigned", ...over });
const UNREADABLE = () => Response.json({ error: "the widgets folder can't be read", code: "store_unreadable" }, { status: 503 });

let store: typeof import("@/widgets/recipe/store");
let answer: () => Response | Promise<Response>;
beforeEach(async () => {
  vi.stubGlobal("fetch", async () => answer());
  vi.resetModules();
  store = await import("@/widgets/recipe/store");
});
afterEach(() => vi.unstubAllGlobals());

const seen = async () => {
  const { list, off, unread } = await store.listUserWidgets();
  return { ids: list.map((w) => w.id), off, unread };
};

describe("the list of stored widgets", () => {
  it("is empty and unread when the first read fails", async () => {
    answer = UNREADABLE;
    expect(await seen()).toEqual({ ids: [], off: false, unread: true });
  });

  it("keeps the last good list through every kind of failure, and is read again after it", async () => {
    answer = () => Response.json([item()]);
    expect(await seen()).toEqual({ ids: ["recipe:cpu-card"], off: false, unread: false });
    for (const fails of [UNREADABLE, () => new Response("not json"), () => Response.json({ error: "busy" }), () => Promise.reject(new TypeError("no network"))]) {
      answer = fails;
      expect(await seen()).toEqual({ ids: ["recipe:cpu-card"], off: false, unread: true });
    }
    answer = () => Response.json([]);
    expect(await seen(), "an empty answer is an answer").toEqual({ ids: [], off: false, unread: false });
  });

  it("is empty on a server without the route, and when the store is switched off", async () => {
    answer = () => new Response(null, { status: 404 });
    expect(await seen()).toEqual({ ids: [], off: false, unread: false });
    answer = () => Response.json([], { headers: { "X-User-Widgets": "off" } });
    expect(await seen()).toEqual({ ids: [], off: true, unread: false });
  });

  it.each([true, false])("a late older answer (good: %s) is not the list", async (good) => {
    const asked: ((r: Response) => void)[] = [];
    answer = () => new Promise<Response>((r) => asked.push(r));
    const older = seen();
    const newer = seen();
    asked[1](Response.json([item({ id: "recipe:new" })]));
    expect((await newer).ids).toEqual(["recipe:new"]);
    asked[0](good ? Response.json([item({ id: "recipe:old" })]) : UNREADABLE());
    expect(await older).toEqual({ ids: ["recipe:new"], off: false, unread: false });
    answer = UNREADABLE;
    expect(await seen()).toEqual({ ids: ["recipe:new"], off: false, unread: true });
  });

  it("says which entry can't be read now, and whose copies wait", async () => {
    answer = () => Response.json([item({ trust: "refused:it can't be read right now", unreadable: true })], { headers: { "X-Recovery-Pending": "recipe:a, ext:b.c" } });
    const now = await store.listUserWidgets();
    expect(now.list[0].unreadable).toBe(true);
    expect(now.pending).toEqual(["recipe:a", "ext:b.c"]);
  });
});

describe("what a removal goes by", () => {
  it("is the server's list now, not the page's", async () => {
    answer = () => Response.json([item()]);
    const [shown] = (await store.listUserWidgets()).list;
    expect(await store.storedStill(shown)).toBe("same");
    for (const [now, said] of [
      [() => Response.json([item({ version: "1.1.0" })]), "changed"],
      [() => Response.json([]), "gone"],
      [UNREADABLE, "unread"],
    ] as const) {
      answer = now;
      expect(await store.storedStill(shown)).toBe(said);
    }
  });
});
