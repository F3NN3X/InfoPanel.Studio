// The package list as every part of the app shares it (scripted/packages.ts): only the newest read counts, whatever order the answers
// come in. Each test gets the module afresh and answers the requests itself, so the order is the test's.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bodyReads } from "../../setup/body-reads";

type Store = typeof import("@/widgets/scripted/packages");
type Ask = { good: (ids: string[], pending?: string) => Promise<void>; fail: () => Promise<void>; drop: () => Promise<void> };

const entry = (id: string) => ({ id, kind: "widget", origin: "import", manifestSha256: `${id}-1`, trust: { state: "verified" } });
/** Every answer that has come is dealt with. */
const { settled } = bodyReads();

let store: Store;
let asked: Ask[];
/** What a listener saw each time it was told: the list and the flag, read from inside the notification. */
let told: { ids: string[]; unread: boolean }[];

beforeEach(async () => {
  asked = [];
  told = [];
  vi.stubGlobal("fetch", () => new Promise<Response>((resolve, reject) => {
    asked.push({
      good: async (ids, pending) => (resolve(Response.json(ids.map(entry), { headers: pending ? { "X-Recovery-Pending": pending } : {} })), await settled()),
      fail: async () => (resolve(Response.json({ error: "can't be read", code: "store_unreadable" }, { status: 503 })), await settled()),
      drop: async () => (reject(new TypeError("no network")), await settled()),
    });
  }));
  vi.resetModules();
  store = await import("@/widgets/scripted/packages");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The ids `packages` gives: right after a failed read this asks again, and waits for the answer. */
const ids = async () => (await store.packages()).map((p) => p.id);
/** The list is `first`, read and settled, and a listener is on. */
async function start(first: string[]) {
  const read = store.refreshPackages();
  await asked[0].good(first);
  await read;
  asked.length = 0;
  store.subscribePackages(() => {
    const at = { ids: [] as string[], unread: store.packagesUnread() };
    told.push(at);
    void store.packages().then((l) => (at.ids = l.map((p) => p.id)));
  });
}

describe("two reads that overlap", () => {
  const cases = (["old first", "new first"] as const).flatMap((order) => ([true, false] as const).flatMap((oldGood) => ([true, false] as const).map((newGood) => ({ order, oldGood, newGood }))));

  it.each(cases)("$order, old good: $oldGood, new good: $newGood", async ({ order, oldGood, newGood }) => {
    await start(["kept"]);
    const reads = [store.refreshPackages(), store.refreshPackages()];
    expect(asked).toHaveLength(2);
    const old = () => (oldGood ? asked[0].good(["old"]) : asked[0].fail());
    const now = () => (newGood ? asked[1].good(["new"]) : asked[1].fail());
    if (order === "old first") {
      await old();
      expect(told, "an older answer tells nobody").toEqual([]);
      expect(store.packagesUnread()).toBe(false);
      void store.packages();
      expect(asked, "the newer request is still the one in flight").toHaveLength(2);
      await now();
    } else {
      await now();
      const then = [...told];
      await old();
      expect(told, "an older answer tells nobody").toEqual(then);
    }
    await Promise.all(reads);
    expect(told).toEqual([newGood ? { ids: ["new"], unread: false } : { ids: ["kept"], unread: true }]);
    expect(store.packagesUnread()).toBe(!newGood);
    const list = ids();
    expect(asked, "only a failure is asked again").toHaveLength(newGood ? 2 : 3);
    if (!newGood) await asked[2].fail();
    expect(await list).toEqual([newGood ? "new" : "kept"]);
  });

  it("gives whoever asked first the newer answer", async () => {
    await start(["kept"]);
    const first = store.refreshPackages().then(ids);
    void store.refreshPackages();
    await asked[0].good(["old"]);
    await asked[1].good(["new"]);
    expect(await first).toEqual(["new"]);
  });
});

describe("a read that fails", () => {
  it("with no good one before it is an empty list and unread, and a retry clears both", async () => {
    const read = store.refreshPackages();
    await asked[0].drop();
    await read;
    expect(store.packagesUnread()).toBe(true);
    const again = ids();
    await asked[1].good(["a"]);
    expect(await again).toEqual(["a"]);
    expect(store.packagesUnread()).toBe(false);
  });

  it("keeps the list, tells the listeners once, and a listener that reads the list starts no request", async () => {
    await start(["a"]);
    for (const fails of ["fail", "drop"] as const) {
      const read = store.refreshPackages();
      await asked.at(-1)![fails]();
      await read;
    }
    expect(told).toEqual([{ ids: ["a"], unread: true }]);
    expect(asked, "one request a refresh").toHaveLength(2);
    const read = store.refreshPackages();
    await asked[2].good(["a"]);
    await read;
    expect(told.at(-1)).toEqual({ ids: ["a"], unread: false });
    expect(asked).toHaveLength(3);
  });

  it("is not an empty answer: 200 [] empties the list, and 404 is a server without packages", async () => {
    await start(["a"]);
    const read = store.refreshPackages();
    await asked[0].good([]);
    await read;
    expect(told).toEqual([{ ids: [], unread: false }]);
    vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
    await store.refreshPackages();
    expect([await ids(), store.packagesUnread()]).toEqual([[], false]);
  });
});

describe("what the listeners hear", () => {
  it.each([
    ["another origin", { origin: "unpacked" }],
    ["an entry that can't be read now", { unreadable: true }],
    ["another manifest", { manifestSha256: "b" }],
    ["another trust", { trust: { state: "revoked" } }],
  ])("%s", async (_, change) => {
    let list: object[] = [entry("a")];
    vi.stubGlobal("fetch", async () => Response.json(list));
    await store.refreshPackages();
    const heard = vi.fn();
    store.subscribePackages(heard);
    await store.refreshPackages();
    expect(heard, "the same list again").not.toHaveBeenCalled();
    list = [{ ...entry("a"), ...change }];
    await store.refreshPackages();
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

describe("the poll while a folder is under test", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] }));

  it("joins a manual refresh that is still out, and doesn't take its answer away", async () => {
    await start(["a"]);
    const stop = store.watchUnpacked();
    const refresh = store.refreshPackages();
    vi.advanceTimersByTime(store.UNPACKED_POLL_MS * 3);
    expect(asked, "no request beside the one that is out").toHaveLength(1);
    await asked[0].good(["b"]);
    await refresh;
    expect(await ids()).toEqual(["b"]);
    vi.advanceTimersByTime(store.UNPACKED_POLL_MS);
    expect(asked, "then it goes on").toHaveLength(2);
    stop();
  });

  it("gives way to a manual refresh, and a late answer to it changes nothing", async () => {
    await start(["a"]);
    const stop = store.watchUnpacked();
    vi.advanceTimersByTime(store.UNPACKED_POLL_MS);
    const refresh = store.refreshPackages();
    await asked[1].good(["b"]);
    await asked[0].fail();
    await refresh;
    expect([await ids(), store.packagesUnread(), told.length]).toEqual([["b"], false, 1]);
    stop();
  });

  it("stops with the last one that watches, and an answer after that still counts", async () => {
    await start(["a"]);
    const stops = [store.watchUnpacked(), store.watchUnpacked()];
    vi.advanceTimersByTime(store.UNPACKED_POLL_MS);
    for (const stop of stops) stop();
    vi.advanceTimersByTime(store.UNPACKED_POLL_MS * 3);
    expect(asked).toHaveLength(1);
    await asked[0].good(["b"]);
    expect([await ids(), store.packagesUnread()]).toEqual([["b"], false]);
  });
});
