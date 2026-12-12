// @vitest-environment happy-dom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useTweaks } from "@/qa/page/tweaks";

// the Tweak panel's state: what is applied on which frame's box, and what stays of it once its frame is gone

const el = (id: string) => document.getElementById(id)!;
const pick = (id: string, box = "box") => ({ el: el(id), box: el(box) });
const hide = (tweaks: ReturnType<typeof useTweaks>, id: string, box?: string) => tweaks.apply(pick(id, box), "hidden", { display: "none" }, "hidden");

describe("the tweaks", () => {
  beforeEach(() => {
    document.body.innerHTML = `<div id="box" data-qa2-box="W@1x1"><span id="a" data-part="a"></span><span id="b" data-part="b"></span></div><div id="other" data-qa2-box="W@2x2"><span id="c" data-part="c"></span></div>`;
  });
  afterEach(cleanup);

  it("holds the box of the frame a tweak is on, and only that one, until the tweak is put back", () => {
    const { result } = renderHook(() => useTweaks([]));
    expect(result.current.holds(el("box"))).toBe(false);
    act(() => hide(result.current, "a"));
    expect(result.current.holds(el("box"))).toBe(true);
    expect(result.current.holds(el("other"))).toBe(false);
    let boxes: HTMLElement[] = [];
    act(() => void (boxes = result.current.clear()));
    expect(boxes).toEqual([el("box")]);
    expect(result.current.holds(el("box"))).toBe(false);
    expect(el("a").style.display).toBe("");
  });

  it("drops an entry whose element left the page: no change in the diff, no hold on a box", () => {
    const { result } = renderHook(() => useTweaks([]));
    act(() => hide(result.current, "a"));
    act(() => hide(result.current, "c", "other"));
    expect(result.current.changes.map((c) => c.part)).toEqual(["a", "c"]);
    el("a").remove();
    el("other").remove();
    // read again (a render, as the next pick makes)
    act(() => hide(result.current, "b"));
    expect(result.current.changes.map((c) => c.part)).toEqual(["b"]);
    expect(result.current.holds(el("box"))).toBe(true);
    const box = el("box");
    box.remove();
    act(() => void result.current.clear());
    expect(result.current.holds(box)).toBe(false);
  });
});
