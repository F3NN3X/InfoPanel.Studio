// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDraft, type Draft, drafts, holdsItsBase, lineageOf, newDraftKey, noteSaved, noteSending, noteSent, restorable, settleDrafts, weighDraft, writeDraft } from "@/lib/config-drafts";
import { editsOf, type SettingsChange } from "@/lib/dashboard-server";
import type { DashboardConfig } from "@/lib/layout";

const config = (name: string) => ({ version: 21, profiles: [{ id: "desk", name, pages: [] }] }) as unknown as DashboardConfig;

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("the drafts of the editing windows", () => {
  it("gives each window a key of its own under the draft prefix", () => {
    const [a, b] = [newDraftKey(), newDraftKey()];
    expect(a).not.toBe(b);
    expect(a.startsWith("infopanel-dashboard:draft:v1:")).toBe(true);
  });

  it("lists every window's draft, newest first, with its base and key", () => {
    const now = vi.spyOn(Date, "now");
    const [older, newer] = [newDraftKey(), newDraftKey()];
    now.mockReturnValue(1000);
    expect(writeDraft(older, "base-a", config("Older"))).toBe(true);
    now.mockReturnValue(2000);
    expect(writeDraft(newer, null, config("Newer"))).toBe(true);
    expect(drafts().map((d) => [d.key, d.base, d.time])).toEqual([
      [newer, null, 2000],
      [older, "base-a", 1000],
    ]);
  });

  it("skips damaged entries and other keys without hiding a good draft", () => {
    const good = newDraftKey();
    writeDraft(good, "b", config("Good"));
    localStorage.setItem("infopanel-dashboard:draft:v1:broken", "{not json");
    localStorage.setItem("infopanel-dashboard:draft:v1:no-profiles", JSON.stringify({ base: null, config: {}, time: 1 }));
    localStorage.setItem("infopanel-dashboard:draft:v1:no-time", JSON.stringify({ base: null, config: config("x") }));
    localStorage.setItem("infopanel-dashboard:config:v1", JSON.stringify(config("Display cache")));
    expect(drafts().map((d) => d.key)).toEqual([good]);
    // the damaged entries are left as they are
    expect(localStorage.getItem("infopanel-dashboard:draft:v1:broken")).toBe("{not json");
  });

  it("a window clears its own draft; a recovered snapshot never clears what its owner wrote since", () => {
    const key = newDraftKey();
    const now = vi.spyOn(Date, "now").mockReturnValue(1000);
    writeDraft(key, "b", config("First"));
    const [snapshot] = drafts();
    now.mockReturnValue(2000);
    writeDraft(key, "b", config("Second"));
    expect(clearDraft(key, snapshot)).toBe(true);
    expect(drafts().map((d) => d.config.profiles[0].name)).toEqual(["Second"]);
    expect(clearDraft(key, drafts()[0])).toBe(true);
    expect(drafts()).toEqual([]);
    writeDraft(key, "b", config("Third"));
    expect(clearDraft(key)).toBe(true);
    expect(drafts()).toEqual([]);
  });

  it("says when storage refuses a write or a removal", () => {
    const key = newDraftKey();
    const refusing = (what: "setItem" | "removeItem") => ({
      getItem: () => null,
      setItem: () => {
        if (what === "setItem") throw new DOMException("Full", "QuotaExceededError");
      },
      removeItem: () => {
        if (what === "removeItem") throw new Error("locked");
      },
    });
    vi.stubGlobal("localStorage", refusing("setItem"));
    expect(writeDraft(key, "b", config("x"))).toBe(false);
    vi.stubGlobal("localStorage", refusing("removeItem"));
    expect(clearDraft(key)).toBe(false);
  });

  it("settles a draft whose content the server copy already holds, and keeps one that differs", () => {
    const [saved, unsaved] = [newDraftKey(), newDraftKey()];
    // the same content in another key order: a save that landed after its draft was written
    writeDraft(saved, "old-base", { profiles: [{ pages: [], name: "Saved", id: "desk" }], version: 21 } as unknown as DashboardConfig);
    writeDraft(unsaved, "old-base", config("Unsaved"));
    const left = settleDrafts(drafts(), config("Saved"));
    expect(left.map((d) => d.key)).toEqual([unsaved]);
    expect(drafts().map((d) => d.key)).toEqual([unsaved]);
  });

  it("keeps the Settings revision a draft holds, and never stores whether it was found restorable", () => {
    const [key, older] = [newDraftKey(), newDraftKey()];
    writeDraft(key, "base-a", config("With rev"), 812);
    localStorage.setItem(older, JSON.stringify({ base: "base-a", config: config("Older studio"), time: 1, lineage: true }));
    const found = Object.fromEntries(drafts().map((d) => [d.key, d]));
    expect([found[key].rev, found[key].lineage]).toEqual([812, false]);
    expect([found[older].rev, found[older].lineage]).toEqual([undefined, false]);
  });

  it("offers a draft built on another base only while the server keeps every Settings change since its revision", async () => {
    const key = newDraftKey();
    writeDraft(key, "base-a", config("Edited"), 812, 812);
    const [draft] = drafts();
    const asked: number[] = [];
    const feed = (complete: boolean) => async (rev: number) => (asked.push(rev), { complete });
    expect(await lineageOf(draft, "base-b", feed(true))).toBe(true);
    expect(asked).toEqual([812]);
    expect(await lineageOf(draft, "base-b", feed(false))).toBe(false);
    expect(await lineageOf(draft, "base-b", () => Promise.reject(new Error("offline")))).toBe(false);
    // the same base needs no lineage; no base or no revision has none
    expect(await lineageOf(draft, "base-a", feed(true))).toBe(false);
    expect(await lineageOf({ ...draft, rev: undefined }, "base-b", feed(true))).toBe(false);
    expect(await lineageOf({ ...draft, base: null }, "base-b", feed(true))).toBe(false);
  });

  // A save can be stored with Settings changes its editor did not have: the draft then names that copy without holding it.
  it("a matching hash is not enough for a draft whose base holds Settings changes it lacks", async () => {
    writeDraft(newDraftKey(), "base-a", config("Behind"), 812, 813);
    const [behind] = drafts();
    expect(holdsItsBase(behind)).toBe(false);
    expect(restorable(behind, "base-a")).toBe(false);
    const feed = (complete: boolean) => async () => ({ complete });
    // through its history when the server keeps it, export only when not (a restart)
    expect(await lineageOf(behind, "base-a", feed(true))).toBe(true);
    expect(restorable({ ...behind, lineage: true }, "base-a")).toBe(true);
    expect(await lineageOf(behind, "base-a", feed(false))).toBe(false);
    // one that does not name its base's revision needs that history too
    expect(await lineageOf({ ...behind, baseRev: undefined }, "base-a", feed(true))).toBe(true);
    expect(await lineageOf({ ...behind, baseRev: undefined }, "base-a", feed(false))).toBe(false);
  });

  it("a draft is restorable over its own base only while it is known to hold it, and never without a base", () => {
    const draft = (d: Partial<Draft>): Draft => ({ key: "k", time: 1, config: config("x"), base: "base-a", lineage: false, ...d });
    expect(restorable(draft({ rev: 813, baseRev: 813 }), "base-a")).toBe(true);
    // it took a change past its base: the same hash again means that change was undone since
    expect(restorable(draft({ rev: 814, baseRev: 813 }), "base-a")).toBe(false);
    expect(restorable(draft({ rev: 813, baseRev: 813 }), "base-b")).toBe(false);
    expect(restorable(draft({ rev: 813, baseRev: 813 }), undefined)).toBe(false);
    // unknown revisions are not taken for the same ones; a draft of a first save has none to lack
    expect(restorable(draft({ rev: 813 }), "base-a")).toBe(false);
    expect(restorable(draft({}), "base-a")).toBe(false);
    expect(restorable(draft({ base: "empty" }), "empty")).toBe(true);
    // its base was taken away (a Settings change was applied over it): no lineage found later brings it back
    expect(restorable(draft({ base: null, rev: 813, baseRev: 813, lineage: true }), "base-a")).toBe(false);
  });

  const change = (rev: number, clock: string) => ({ rev, patch: { general: { clock } } }) as unknown as SettingsChange;
  const feed = (complete: boolean, patches: SettingsChange[] = []) => async () => ({ complete, patches });

  it("removes a draft the server copy is, but for the Settings changes since, and only while it knows them all", async () => {
    const key = newDraftKey();
    writeDraft(key, "base-a", config("Landed"), 812, 812);
    const [draft] = drafts();
    const server = { config: { ...config("Landed"), general: { clock: "12" } } as unknown as DashboardConfig, base: "base-c" };
    // a change it can't see all of, or one that doesn't lead to this copy: still offered
    expect(await weighDraft(draft, server, feed(false, [change(814, "12")]))).toMatchObject({ key, lineage: false });
    expect(await weighDraft(draft, server, feed(true, [change(813, "24")]))).toMatchObject({ key, lineage: true });
    expect(drafts()).toHaveLength(1);
    expect(await weighDraft(draft, server, feed(true, [change(813, "12")]))).toBeUndefined();
    expect(drafts()).toEqual([]);
  });

  it("builds a draft on the save before it when that is what the server holds, also after a restart", async () => {
    writeDraft(newDraftKey(), "base-a", config("Second"), 812, 812, { base: "first", rev: 812 });
    const [draft] = drafts();
    const restarted = feed(false);
    const landed = await weighDraft(draft, { config: config("First"), base: "first" }, restarted);
    expect(landed && restorable(landed, "first")).toBe(true);
    // it did not land, or another save came after it
    const other = await weighDraft(draft, { config: config("Other"), base: "other" }, restarted);
    expect(other && restorable(other, "other")).toBe(false);
    // the draft took a Settings change past that save: without its history, the save's bytes may be a change back
    const past = await weighDraft({ ...draft, rev: 813 }, { config: config("First"), base: "first" }, restarted);
    expect(past && restorable(past, "first")).toBe(false);
  });

  it("names only the latest save a window sent, also one sent after the draft was written, and drops it with the draft", () => {
    const key = newDraftKey();
    writeDraft(key, "base-a", config("Second"), 812, 812, { base: "first", rev: 812 });
    noteSent(key, { base: "second", rev: 812, more: true });
    expect(drafts()[0].sent).toEqual({ base: "second", rev: 812, more: true });
    // no room for the new one: none, not the old one
    const full = {
      removeItem: (k: string) => storage.removeItem(k),
      setItem: () => {
        throw new DOMException("Full", "QuotaExceededError");
      },
    };
    const storage = localStorage;
    vi.stubGlobal("localStorage", full);
    noteSent(key, { base: "third", rev: 812 });
    vi.unstubAllGlobals();
    expect(drafts()[0].sent).toBeUndefined();
    noteSent(key, { base: "third", rev: 812 });
    clearDraft(key);
    expect(localStorage.length).toBe(0);
  });

  /** Storage that has no room left for a draft, while a small key still fits. */
  const withoutRoomForDrafts = (run: () => void) => {
    const storage = localStorage;
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => storage.getItem(k),
      removeItem: (k: string) => storage.removeItem(k),
      setItem: (k: string, v: string) => {
        if (k.startsWith("infopanel-dashboard:draft:")) throw new DOMException("Full", "QuotaExceededError");
        storage.setItem(k, v);
      },
    });
    run();
    vi.unstubAllGlobals();
  };

  it("never pairs an older draft with the save of a newer edit it had no room for, until a draft is stored again", async () => {
    const key = newDraftKey();
    const second = { base: "second", rev: 812 };
    writeDraft(key, "base-a", config("First"), 812, 812, { base: "first", rev: 812 });
    withoutRoomForDrafts(() => {
      expect(writeDraft(key, "base-a", config("Second"), 812, 812, { base: "first", rev: 812 })).toBe(false);
      noteSent(key, second);
    });
    const [draft] = drafts();
    expect([draft.config.profiles[0].name, draft.sent]).toEqual(["First", undefined]);
    // the save of Second landed: First is not built on it
    const weighed = await weighDraft(draft, { config: config("Second"), base: "second" }, feed(false));
    expect(weighed && restorable(weighed, "second")).toBe(false);
    writeDraft(key, "base-a", config("Third"), 812, 812, second);
    expect(drafts()[0].sent).toEqual(second);
    noteSent(key, { base: "third", rev: 812 });
    expect(drafts()[0].sent?.base).toBe("third");
  });

  const step = (rev: number, from: string, to: string) => ({ ...change(rev, "12"), from, to });

  it("doesn't offer a draft whose own window sent more saves since the one the server holds", async () => {
    const server = { config: config("First"), base: "first" };
    writeDraft(newDraftKey(), "base-a", config("Second"), 812, 812, { base: "second", rev: 812, more: true });
    const [draft] = drafts();
    expect((await weighDraft(draft, server, feed(true)))?.lineage).toBe(false);
    // one edit only, sent before a change: the copy is that edit with the change, or another editor's
    const sent = { base: "second", edits: await editsOf(config("Second")), rev: 812 };
    const mixed = feed(true, [step(813, "base-a", "base-b")]);
    expect((await weighDraft({ ...draft, config: config("Third"), sent }, { config: config("Second"), base: "merged" }, mixed))?.lineage).toBe(false);
    expect((await weighDraft({ ...draft, config: config("Third"), sent }, { config: config("Theirs"), base: "theirs" }, mixed))?.lineage).toBe(true);
    // nothing of its window landed: the Settings changes since still lead to the copy
    expect((await weighDraft(draft, { ...server, base: "base-b" }, feed(true, [step(813, "base-a", "base-b")])))?.lineage).toBe(true);
    // the latest did, with a change made on it
    expect((await weighDraft(draft, { ...server, base: "base-b" }, feed(true, [step(813, "second", "base-b")])))?.lineage).toBe(true);
  });

  it("doesn't blame another editor for what this browser sent itself, from another window", async () => {
    writeDraft(newDraftKey(), "base-a", config("Older"), 812, 812);
    const [draft] = drafts();
    const landed = { config: config("Sent"), base: "merged" };
    const since = feed(true, [step(813, "base-a", "base-b")]);
    expect(await weighDraft(draft, landed, since)).toMatchObject({ lineage: true });
    expect((await weighDraft(draft, landed, since))?.sent).toBeUndefined();
    // a window's save without an answer is the copy, but for a change the server applied to it
    noteSending({ base: "sent", edits: await editsOf(config("Sent")), rev: 812 });
    expect((await weighDraft(draft, landed, since))?.lineage).toBe(false);
    // it leads there too: offered, and a refusal says nothing of who
    expect(await weighDraft(draft, { ...landed, base: "base-b" }, since)).toMatchObject({ lineage: true, sent: { more: true } });
    expect((await weighDraft(draft, { ...landed, base: "base-b" }, since))?.sent?.base).toBeUndefined();
    // another editor's copy
    expect((await weighDraft(draft, { config: config("Theirs"), base: "theirs" }, since))?.sent).toBeUndefined();
    // answered: nothing is left open
    noteSaved("base-0", 800);
    expect((await weighDraft(draft, landed, since))?.sent).toBeUndefined();
  });

  it("doesn't offer a draft this browser's own save has gone past, also one that changed nothing", async () => {
    writeDraft(newDraftKey(), "base-a", config("Left behind"), 812, 812);
    const [draft] = drafts();
    const at = (base: string) => ({ config: config("Saved"), base });
    const since = feed(true, [step(813, "base-a", "base-b")]);
    expect((await weighDraft(draft, at("base-b"), since))?.lineage).toBe(true);
    // saved with an edit, then reloaded; the same with a change since; and saved again as it was
    noteSaved("edited", 813);
    expect((await weighDraft(draft, at("edited"), since))?.lineage).toBe(false);
    expect((await weighDraft(draft, at("later"), feed(true, [step(813, "base-a", "base-b"), step(814, "edited", "later")])))?.lineage).toBe(false);
    noteSaved("base-b", 813);
    expect((await weighDraft(draft, at("base-b"), since))?.lineage).toBe(false);
    // a save from before the draft's base says nothing of it
    noteSaved("base-a", 812);
    expect((await weighDraft(draft, at("base-b"), since))?.lineage).toBe(true);
  });
});
