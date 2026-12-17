import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bundleAssets, profileAssetIds, readBundled, restoreAssets, type BundledAsset } from "@/lib/profile-assets";
import { bodyReads } from "../setup/body-reads";

const { advance, onClock } = bodyReads();

const id = (c: string, ext = "png") => `${c.repeat(64)}.${ext}`;
const A = id("a");
const B = id("b", "svg");
const C = id("c", "gif");

describe("profileAssetIds", () => {
  it("finds the images a profile names, each once, and leaves videos, fonts and longer runs out", () => {
    const profile = {
      background: { src: `/api/assets/${A}` },
      pinned: { items: [{ rail: [{ icon: { from: "image", asset: B } }, { icon: { from: "app", exe: "Chat.exe", asset: A } }] }] },
      video: `/api/assets/${id("d", "mp4")}`,
      font: id("e", "woff2"),
      long: `f${id("a")}`,
      other: `${C}x`,
    };
    expect(profileAssetIds(profile)).toEqual([A, B]);
  });
});

describe("bundleAssets", () => {
  const bytes: Record<string, Uint8Array> = { [A]: new Uint8Array(300), [B]: new Uint8Array(30), [C]: new Uint8Array(3000) };
  const read = async (k: string) => bytes[k];

  it("carries each image as base64 with its type, in the profile's order", async () => {
    const { assets, left } = await bundleAssets([A, B], 10_000, read);
    expect(left).toBe(0);
    expect(assets.map((a) => [a.id, a.type])).toEqual([
      [A, "image/png"],
      [B, "image/svg+xml"],
    ]);
    expect(atob(assets[0].data)).toHaveLength(300);
  });

  it("fits the smallest first within the budget, and counts what is left out for its size apart from what couldn't be read", async () => {
    // room for B (40 + 120) and A (400 + 120), not C (4000 + 120)
    const { assets, ...out } = await bundleAssets([C, A, B, id("9")], 1000, read);
    expect(assets.map((a) => a.id)).toEqual([A, B]);
    expect(out).toEqual({ left: 1, unread: 1, gone: 0 });
  });

  it("takes exactly the characters the list adds to the file's text, for any mix of types", async () => {
    const ids = ["png", "jpg", "gif", "webp", "avif", "bmp", "ico", "svg"].map((ext, k) => id(String(k), ext));
    // one to eight bytes, so every base64 padding is in it
    const of = async (k: string) => new Uint8Array(ids.indexOf(k) + 1);
    const { assets: all } = await bundleAssets(ids, 10_000, of);
    const cost = JSON.stringify({ a: 1, assets: all }, null, 2).length - JSON.stringify({ a: 1 }, null, 2).length;
    expect(await bundleAssets(ids, cost, of)).toEqual({ assets: all, left: 0, unread: 0, gone: 0 });
    expect(await bundleAssets(ids, cost - 1, of)).toMatchObject({ left: 1 });
    expect(await bundleAssets(ids, -5, of)).toEqual({ assets: [], left: 8, unread: 0, gone: 0 });
  });

  it("reads a few at a time, and gives the same images in the same order whichever answer comes first", async () => {
    const ids = Array.from({ length: 128 }, (_, k) => `${k.toString(16).padStart(64, "0")}.png`);
    // ten sizes, so many are equal: of those the first named stay
    const size = (k: string) => 300 + (ids.indexOf(k) % 10) * 300;
    let active = 0;
    let peak = 0;
    const slow = (turns: (k: string) => number) => async (k: string) => {
      peak = Math.max(peak, ++active);
      for (let t = turns(k); t > 0; t--) await null;
      active--;
      return new Uint8Array(size(k));
    };
    // room for the 26 of the two smallest sizes and 4 of the third: 4 * (bytes / 3) and the entry's own text each
    const entry = 141;
    const budget = 13 * (400 + entry) + 13 * (800 + entry) + 4 * (1200 + entry) + 100;
    const want = [...ids.filter((k) => size(k) <= 600), ...ids.filter((k) => size(k) === 900).slice(0, 4)].sort();
    for (const turns of [() => 1, (k: string) => ids.indexOf(k) % 7, (k: string) => 128 - ids.indexOf(k)]) {
      const { assets, left } = await bundleAssets(ids, budget, slow(turns));
      expect(assets.map((a) => a.id)).toEqual(want);
      expect(left).toBe(128 - want.length);
    }
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(8);
  });

  it("goes on without an image whose read fails", async () => {
    const { assets, ...out } = await bundleAssets([A, B], 10_000, async (k) => (k === A ? Promise.reject(new Error("cut off")) : bytes[k]));
    expect(assets.map((a) => a.id)).toEqual([B]);
    expect(out).toEqual({ left: 0, unread: 1, gone: 0 });
  });

  describe("from the server", () => {
    afterEach(() => vi.unstubAllGlobals());
    const serve = (answer: () => Response | Promise<Response>) => vi.stubGlobal("fetch", vi.fn(async () => answer()));
    const out = async () => {
      const { assets, ...rest } = await bundleAssets([A], 10_000);
      return { kept: assets.length, ...rest };
    };

    it("tells an image that is gone from one that couldn't be read", async () => {
      serve(() => new Response(new Uint8Array(30)));
      expect(await out()).toEqual({ kept: 1, left: 0, unread: 0, gone: 0 });
      serve(() => new Response(null, { status: 404 }));
      expect(await out()).toEqual({ kept: 0, left: 0, unread: 0, gone: 1 });
      const unread = { kept: 0, left: 0, unread: 1, gone: 0 };
      serve(() => new Response(null, { status: 503 }));
      expect(await out()).toEqual(unread);
      serve(() => Promise.reject(new TypeError("Failed to fetch")));
      expect(await out()).toEqual(unread);
      serve(() => new Response(new ReadableStream({ start: (c) => c.error(new Error("cut off")) })));
      expect(await out()).toEqual(unread);
      // a file with no bytes is no image
      serve(() => new Response(new Uint8Array(0)));
      expect(await out()).toEqual(unread);
    });

    describe("that doesn't answer", () => {
      const many = Array.from({ length: 128 }, (_, k) => `${k.toString(16).padStart(64, "0")}.png`);
      /** Answers as `fetch` does: never for `silent`, until its signal says stop. */
      const server = (silent: (id: string) => boolean, answer = (_signal?: AbortSignal | null) => new Response(new Uint8Array(30))) => {
        const asked = vi.fn(
          (url: string, init?: RequestInit) =>
            new Promise<Response>((done, reject) => {
              const stop = () => reject(init?.signal?.reason);
              if (init?.signal?.aborted) return stop();
              if (!silent(url.split("/").pop()!)) return done(answer(init?.signal));
              init?.signal?.addEventListener("abort", stop);
            }),
        );
        vi.stubGlobal("fetch", asked);
        return asked;
      };
      beforeEach(() => void vi.useFakeTimers());
      afterEach(() => void vi.useRealTimers());

      it("gives up after one wait, however many images there are, and keeps those it has read", async () => {
        const asked = server((id) => many.indexOf(id) >= 10);
        const read = bundleAssets(many, 1_000_000);
        await advance(15_000);
        const { assets, ...rest } = await read;
        expect(assets.map((a) => a.id)).toEqual(many.slice(0, 10));
        expect(rest).toEqual({ left: 0, unread: 118, gone: 0 });
        expect(asked.mock.calls.length).toBeLessThanOrEqual(14);
      });

      it("waits for an image that has started to arrive, however slowly", async () => {
        const asked = server(() => false, (signal) => {
          let ended = false;
          const body = new ReadableStream({
            start: (c) => {
              const done = setTimeout(() => (c.enqueue(new Uint8Array(30)), c.close(), (ended = true)), 40_000);
              signal?.addEventListener("abort", () => (clearTimeout(done), c.error(signal.reason)));
            },
          });
          return onClock(new Response(body), () => ended);
        });
        const read = bundleAssets(many.slice(0, 8), 1_000_000);
        await advance(80_000);
        const { assets, ...rest } = await read;
        expect(assets).toHaveLength(8);
        expect(rest).toEqual({ left: 0, unread: 0, gone: 0 });
        expect(asked).toHaveBeenCalledTimes(8);
      });

      it("goes on past a read that fails at once", async () => {
        let first = true;
        const asked = server(() => false, () => (first ? ((first = false), new Response(null, { status: 503 })) : new Response(new Uint8Array(30))));
        const { assets, ...rest } = await bundleAssets(many, 1_000_000);
        expect(assets).toHaveLength(127);
        expect(rest).toEqual({ left: 0, unread: 1, gone: 0 });
        expect(asked).toHaveBeenCalledTimes(128);
      });

      it("stops every read when it is told to", async () => {
        const stop = new AbortController();
        const asked = server(() => true);
        const read = bundleAssets(many, 1_000_000, undefined, stop.signal);
        await vi.advanceTimersByTimeAsync(100);
        stop.abort();
        expect(await read).toEqual({ assets: [], left: 0, unread: 128, gone: 0 });
        expect(asked.mock.calls.length).toBeLessThanOrEqual(8);
      });
    });

    it("doesn't download an image that can't fit even alone", async () => {
      const cancel = vi.fn();
      const res = new Response(new ReadableStream({ cancel }), { headers: { "Content-Length": "25000000" } });
      serve(() => res);
      expect(await out()).toEqual({ kept: 0, left: 1, unread: 0, gone: 0 });
      expect(cancel).toHaveBeenCalledTimes(1);
    });
  });
});

describe("readBundled", () => {
  it("keeps entries with an image id, the type its extension names and base64 data", () => {
    const good: BundledAsset = { id: A, type: "image/png", data: "AAAA" };
    expect(
      readBundled([
        good,
        { id: A, type: "image/svg+xml", data: "AAAA" },
        { id: id("d", "mp4"), type: "video/mp4", data: "AAAA" },
        { id: "../config.json", type: "image/png", data: "AAAA" },
        { id: A, type: "image/png", data: "<script>" },
        { id: A, type: "image/png" },
        "x",
        null,
      ])
    ).toEqual([good]);
    expect(readBundled({ [A]: "AAAA" })).toEqual([]);
    expect(readBundled(undefined)).toEqual([]);
  });
});

describe("restoreAssets", () => {
  it("stores the images the profile names and points it at the ids they got", async () => {
    const profile = { a: `/api/assets/${A}`, rail: [{ icon: { from: "image", asset: B } }] };
    const clean = id("c", "svg");
    const upload = vi.fn(async (_b: Uint8Array, mime: string) => ({ id: mime === "image/svg+xml" ? clean : A, url: "", type: mime, size: 1 }));
    const unnamed: BundledAsset = { id: id("9"), type: "image/png", data: "AAAA" };
    const r = await restoreAssets(profile, [{ id: A, type: "image/png", data: "AAAA" }, { id: B, type: "image/svg+xml", data: btoa("<svg/>") }, unnamed], upload);
    // the SVG the server sanitised has a new id; the PNG kept its own; an image the profile doesn't name is not stored
    expect(r).toEqual({ profile: { a: `/api/assets/${A}`, rail: [{ icon: { from: "image", asset: clean } }] }, failed: 0 });
    expect(upload).toHaveBeenCalledTimes(2);
    expect([...upload.mock.calls[1][0]]).toEqual([..."<svg/>"].map((c) => c.charCodeAt(0)));
  });

  it("keeps the old id and counts an image the server refuses", async () => {
    const profile = { a: A };
    const upload = vi.fn(async () => {
      throw new Error("refused");
    });
    expect(await restoreAssets(profile, [{ id: A, type: "image/png", data: "AAAA" }], upload)).toEqual({ profile, failed: 1 });
  });
});
