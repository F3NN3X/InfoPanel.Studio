// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDraft, type Draft, drafts, holdsItsBase, lineageOf, newDraftKey, restorable, settleDrafts, writeDraft } from "@/lib/config-drafts";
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
});
