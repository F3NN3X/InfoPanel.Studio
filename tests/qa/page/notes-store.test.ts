import { describe, expect, it, vi } from "vitest";
import { createNotesStore, editJson } from "@/qa/data/notes-store";
import type { NotesFile } from "@/qa/engine/notes-file";

// The `?qa` page's notes store: dev writes the repo's file through Vite, a build the app server's, and a build with neither stays
// read-only on the built notes (an edit copies its JSON). A wrong pick writes the owner's notes somewhere no one reads them.
const built: NotesFile = { CodingAgents: { "1x1": "Built." } };
const kept: NotesFile = { NowPlaying: { "3x2": { text: "Cut.", at: "MyDefault 1920x550 p1 · 475x87 px" } } };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const answering = (body: unknown) => vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => json(body));

describe("the notes store", () => {
  it("under dev writes through the Vite writer and never asks the app server", async () => {
    const fetch = answering(kept);
    const store = createNotesStore({ dev: true, initial: built, fetch });
    expect(await store.load()).toBe("dev");
    expect(store.get()).toBe(built);
    expect(fetch).not.toHaveBeenCalled();
    await store.write({ module: "NowPlaying", key: "3x2", note: "Cut." });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("/__qa/notes");
    expect(init).toMatchObject({ method: "POST", headers: { "Content-Type": "application/json", "X-QA-Notes": "1" } });
    expect(store.get()).toEqual(kept);
  });

  it("on a build takes the app server's notes, with the header, and writes there", async () => {
    const fetch = answering(kept);
    const store = createNotesStore({ dev: false, initial: built, fetch });
    // until the server answers: no notes (the built ones never flash and go) and no writes
    expect(store.kind()).toBe("loading");
    expect(store.get()).toEqual({});
    await expect(store.write({ module: "A", key: "1x1", note: "x" })).rejects.toThrow(/loading/);
    expect(await store.load()).toBe("app");
    expect(fetch).toHaveBeenCalledWith("/api/qa/notes", expect.objectContaining({ headers: { "X-QA-Notes": "1" } }));
    expect(store.get()).toEqual(kept);
    await store.write({ clear: "fixed" });
    expect(fetch.mock.calls[1][0]).toBe("/api/qa/notes");
  });

  it("asks once however often it is loaded, once it reached the app's store", async () => {
    const fetch = answering(kept);
    const store = createNotesStore({ dev: false, initial: built, fetch });
    await Promise.all([store.load(), store.load()]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("falls back to read-only on the built notes, saying nothing: no notes route (404), no server, a page that answers HTML", async () => {
    for (const answer of [() => Promise.resolve(new Response("Turn on debug mode", { status: 404 })), () => Promise.reject(new TypeError("Failed to fetch")), () => Promise.resolve(new Response("<!doctype html>", { status: 200 }))]) {
      const store = createNotesStore({ dev: false, initial: built, fetch: vi.fn(answer) });
      expect(await store.load()).toBe("read-only");
      expect(store.get()).toBe(built);
      expect(store.problem()).toBe("");
      await expect(store.write({ module: "A", key: "1x1", note: "x" })).rejects.toThrow(/read-only/);
    }
  });

  it("says why when the app's file is there but broken (409 by hand, 500 not JSON), and is read-only meanwhile", async () => {
    for (const [status, says] of [[409, "notes: qa-notes.json is not a notes file now (bad id: not a widget id); fix it by hand first"], [500, "notes: qa-notes.json is not JSON"]] as const) {
      const store = createNotesStore({ dev: false, initial: built, fetch: vi.fn(async () => new Response(says, { status })) });
      expect(await store.load()).toBe("read-only");
      expect(store.problem()).toBe(says);
    }
    const store = createNotesStore({ dev: false, initial: built, fetch: vi.fn(async () => json({ "bad id": {} })) });
    await store.load();
    expect(store.problem()).toBe("the server's notes are not a notes file (bad id: not a widget id)");
  });

  it("asks again after a load that failed, and takes the app's store once it answers", async () => {
    let up = false;
    const fetch = vi.fn(async () => (up ? json(kept) : new Response("notes: qa-notes.json is not JSON", { status: 500 })));
    const store = createNotesStore({ dev: false, initial: built, fetch });
    expect(await store.load()).toBe("read-only");
    up = true;
    expect(await store.load()).toBe("app");
    expect(store.get()).toEqual(kept);
    expect(store.problem()).toBe("");
    await store.load();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("writes one at a time, in order, so an earlier answer never lands over a later one", async () => {
    const answers: ((r: Response) => void)[] = [];
    const bodies: string[] = [];
    const fetch = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method !== "POST") return Promise.resolve(json({}));
      bodies.push(String(init.body));
      return new Promise<Response>((resolve) => answers.push(resolve));
    });
    const store = createNotesStore({ dev: false, initial: built, fetch });
    await store.load();
    const first = store.write({ module: "A", key: "1x1", note: "one" });
    // the second is made from the notes as they are once the first is in
    const second = store.write((notes) => ({ module: "A", key: "1x1", note: { text: `${(notes.A?.["1x1"] as string) ?? "none"}, two`, status: "fixed" } }));
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    answers[0](json({ A: { "1x1": "one" } }));
    await first;
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    expect(JSON.parse(bodies[1])).toEqual({ module: "A", key: "1x1", note: { text: "one, two", status: "fixed" } });
    answers[1](json({ A: { "1x1": { text: "one, two", status: "fixed" } } }));
    await second;
    expect(store.get()).toEqual({ A: { "1x1": { text: "one, two", status: "fixed" } } });
  });

  it("goes on after a refused write, and skips a write that finds nothing to do", async () => {
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => (init?.method !== "POST" ? json({}) : String(init.body).includes("bad") ? new Response("notes: no", { status: 400 }) : json({ A: { "1x1": "ok" } })));
    const store = createNotesStore({ dev: false, initial: built, fetch });
    await store.load();
    const bad = store.write({ module: "bad", key: "1x1", note: "x" });
    const good = store.write({ module: "A", key: "1x1", note: "ok" });
    await expect(bad).rejects.toThrow("notes: no");
    await expect(good).resolves.toEqual({ A: { "1x1": "ok" } });
    await store.write(() => undefined);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("tells its subscribers when the notes or the store change, and stops when they leave", async () => {
    const fetch = answering(kept);
    const store = createNotesStore({ dev: false, initial: built, fetch });
    const heard = vi.fn();
    const leave = store.subscribe(heard);
    await store.load();
    expect(heard).toHaveBeenCalledTimes(1);
    await store.write({ module: "NowPlaying", key: "3x2", note: null });
    expect(heard).toHaveBeenCalledTimes(2);
    leave();
    await store.write({ module: "NowPlaying", key: "3x2", note: null });
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it("throws what the store answered when a write is refused, and keeps the notes", async () => {
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => (init?.method === "POST" ? new Response("notes: no text", { status: 400 }) : json(kept)));
    const store = createNotesStore({ dev: false, initial: built, fetch });
    await store.load();
    await expect(store.write({ module: "A", key: "1x1", note: " " })).rejects.toThrow("notes: no text");
    expect(store.get()).toEqual(kept);
  });

  it("adopts a file the app's server wrote another way (a confirmed proposal), on the app's store only and only a notes file", async () => {
    const store = createNotesStore({ dev: false, initial: built, fetch: answering(kept) });
    const fixed: NotesFile = { NowPlaying: { "3x2": { text: "Cut.", status: "fixed" } } };
    store.adopt(fixed);
    expect(store.get()).toEqual({});
    await store.load();
    store.adopt({ "bad id": {} } as NotesFile);
    expect(store.get()).toEqual(kept);
    store.adopt(fixed);
    expect(store.get()).toBe(fixed);
    const dev = createNotesStore({ dev: true, initial: built, fetch: answering(kept) });
    dev.adopt(fixed);
    expect(dev.get()).toBe(built);
  });

  it("copies, read-only, the edited widget's notes or the whole file after Clear fixed", () => {
    expect(JSON.parse(editJson(built, { module: "CodingAgents", key: "2x1", note: "Two." }))).toEqual({ CodingAgents: { "1x1": "Built.", "2x1": "Two." } });
    expect(editJson({ A: { "1x1": { text: "t", status: "fixed" } } }, { clear: "fixed" })).toBe("{}\n");
  });
});
