// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDraft, drafts, newDraftKey, settleDrafts, writeDraft } from "@/lib/config-drafts";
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
});
