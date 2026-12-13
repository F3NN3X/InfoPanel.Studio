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

  it("on a rail screen leaves j/k, the arrows, n, p, 1-4 and / alone: only c, C and Esc act", () => {
    for (const k of ["/", "j", "k", "ArrowRight", "n", "p", "1", "4"]) expect(keyAction(key(k), false, true)).toBeUndefined();
    expect(keyAction(key("c"), false, true)).toEqual({ type: "check-all" });
    expect(keyAction(key("C"), false, true)).toEqual({ type: "send" });
    expect(keyAction(key("Escape"), false, true)).toEqual({ type: "clear" });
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
});
