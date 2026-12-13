import { describe, expect, it } from "vitest";
import { keyAction, stepIn } from "@/qa/page/keys";

const key = (k: string, mods: Partial<Record<"ctrlKey" | "metaKey" | "altKey", boolean>> = {}) => ({ key: k, ctrlKey: false, metaKey: false, altKey: false, ...mods });

describe("qa page keys", () => {
  it("maps the page's keys", () => {
    expect(keyAction(key("/"), false)).toEqual({ type: "search" });
    expect(keyAction(key("j"), false)).toEqual({ type: "widget", by: 1 });
    expect(keyAction(key("k"), false)).toEqual({ type: "widget", by: -1 });
    expect(keyAction(key("ArrowRight"), false)).toEqual({ type: "frame", by: 1 });
    expect(keyAction(key("ArrowLeft"), false)).toEqual({ type: "frame", by: -1 });
    expect(keyAction(key("c"), false)).toEqual({ type: "check-all" });
    expect(keyAction(key("n"), false)).toEqual({ type: "note" });
    expect(keyAction(key("C"), false)).toEqual({ type: "send" });
    expect(keyAction(key("1"), false)).toEqual({ type: "canvas", canvas: "sizes" });
    expect(keyAction(key("2"), false)).toEqual({ type: "canvas", canvas: "screen" });
    expect(keyAction(key("3"), false)).toEqual({ type: "canvas", canvas: "free" });
    expect(keyAction(key("4"), false)).toEqual({ type: "canvas", canvas: "surfaces" });
    expect(keyAction(key("Escape"), false)).toEqual({ type: "clear" });
    expect(keyAction(key("x"), false)).toBeUndefined();
  });

  it("on Agent and Settings leaves every key alone but c, C and Esc", () => {
    for (const view of ["agent", "settings"] as const) {
      for (const k of ["/", "j", "k", "ArrowRight", "n", "p", "1", "4", "d", "Enter"]) expect(keyAction(key(k), false, view)).toBeUndefined();
      expect(keyAction(key("c"), false, view)).toEqual({ type: "check-all" });
      expect(keyAction(key("C"), false, view)).toEqual({ type: "send" });
      expect(keyAction(key("Escape"), false, view)).toEqual({ type: "clear" });
    }
  });

  it("gives Compare its footer's keys: left/right column, D differences, J/K widget, Shift+C send", () => {
    expect(keyAction(key("ArrowRight"), false, "compare")).toEqual({ type: "column", by: 1 });
    expect(keyAction(key("ArrowLeft"), false, "compare")).toEqual({ type: "column", by: -1 });
    expect(keyAction(key("d"), false, "compare")).toEqual({ type: "differences" });
    expect(keyAction(key("j"), false, "compare")).toEqual({ type: "widget", by: 1 });
    expect(keyAction(key("k"), false, "compare")).toEqual({ type: "widget", by: -1 });
    expect(keyAction(key("C"), false, "compare")).toEqual({ type: "send" });
    for (const k of ["/", "n", "p", "1", "Enter"]) expect(keyAction(key(k), false, "compare")).toBeUndefined();
  });

  it("gives Runs its footer's keys: / filter, J/K row, Enter open in Sizes, C check all", () => {
    expect(keyAction(key("/"), false, "runs")).toEqual({ type: "filter" });
    expect(keyAction(key("j"), false, "runs")).toEqual({ type: "row", by: 1 });
    expect(keyAction(key("k"), false, "runs")).toEqual({ type: "row", by: -1 });
    expect(keyAction(key("Enter"), false, "runs")).toEqual({ type: "open" });
    expect(keyAction(key("c"), false, "runs")).toEqual({ type: "check-all" });
    for (const k of ["n", "d", "ArrowRight", "1"]) expect(keyAction(key(k), false, "runs")).toBeUndefined();
  });

  it("gives Notes its footer's keys: / search, N new note, J/K note", () => {
    expect(keyAction(key("/"), false, "notes")).toEqual({ type: "filter" });
    expect(keyAction(key("n"), false, "notes")).toEqual({ type: "new-note" });
    expect(keyAction(key("j"), false, "notes")).toEqual({ type: "row", by: 1 });
    expect(keyAction(key("k"), false, "notes")).toEqual({ type: "row", by: -1 });
    for (const k of ["d", "ArrowRight", "Enter", "p"]) expect(keyAction(key(k), false, "notes")).toBeUndefined();
  });

  it("keeps a screen's keys inert while typing or with a modifier held, and takes a held n or Enter once", () => {
    for (const view of ["compare", "runs", "notes"] as const) {
      for (const k of ["/", "j", "d", "n", "Enter", "ArrowRight"]) {
        expect(keyAction(key(k), true, view)).toBeUndefined();
        expect(keyAction(key(k, { ctrlKey: true }), false, view)).toBeUndefined();
        expect(keyAction(key(k, { altKey: true }), false, view)).toBeUndefined();
      }
      expect(keyAction(key("Escape"), true, view)).toEqual({ type: "clear" });
    }
    expect(keyAction({ ...key("n"), repeat: true }, false, "notes")).toBeUndefined();
    expect(keyAction({ ...key("Enter"), repeat: true }, false, "runs")).toBeUndefined();
    expect(keyAction({ ...key("j"), repeat: true }, false, "runs")).toEqual({ type: "row", by: 1 });
  });

  it("leaves a key with a modifier alone, and every key but Esc while typing", () => {
    expect(keyAction(key("c", { ctrlKey: true }), false)).toBeUndefined();
    expect(keyAction(key("j", { metaKey: true }), false)).toBeUndefined();
    expect(keyAction(key("j"), true)).toBeUndefined();
    expect(keyAction(key("/"), true)).toBeUndefined();
    expect(keyAction(key("Escape"), true)).toEqual({ type: "clear" });
  });

  it("takes a held `c` once: its repeats never start and cancel Check all", () => {
    expect(keyAction({ ...key("c"), repeat: true }, false)).toBeUndefined();
    expect(keyAction({ ...key("n"), repeat: true }, false)).toBeUndefined();
    expect(keyAction({ ...key("j"), repeat: true }, false)).toEqual({ type: "widget", by: 1 });
  });

  it("steps through a list: none yet starts at an end, and the ends hold", () => {
    const ids = ["a", "b", "c"];
    expect(stepIn(ids, undefined, 1)).toBe("a");
    expect(stepIn(ids, undefined, -1)).toBe("c");
    expect(stepIn(ids, "b", 1)).toBe("c");
    expect(stepIn(ids, "c", 1)).toBe("c");
    expect(stepIn(ids, "a", -1)).toBe("a");
    expect(stepIn(ids, "gone", 1)).toBe("a");
    expect(stepIn([], "a", 1)).toBeUndefined();
  });

  it("gives the tool rail its keys on the widgets view only, and none with a modifier", () => {
    const key = (k: string, o: Record<string, boolean> = {}) => keyAction({ key: k, ctrlKey: false, metaKey: false, altKey: false, ...o }, false);
    expect(key("h")).toEqual({ type: "tool", tool: "hand" });
    expect(key("z")).toEqual({ type: "tool", tool: "zoom" });
    expect(key("m")).toEqual({ type: "tool", tool: "measure" });
    expect(key("v")).toEqual({ type: "tool", tool: "select" });
    expect(key("h", { ctrlKey: true })).toBeUndefined();
    expect(keyAction({ key: "h", ctrlKey: false, metaKey: false, altKey: false }, false, "runs")).toBeUndefined();
  });
});
