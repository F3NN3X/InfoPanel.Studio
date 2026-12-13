// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { lookTokens, tokenColour } from "@/qa/page/pick";
import { TweakPanel } from "@/qa/page/TweakPanel";
import { tweakDiff } from "@/qa/page/tweak-note";
import { useTweaks } from "@/qa/page/tweaks";

// the Tweak panel's state: what is applied on which frame's box, and what stays of it once its frame is gone

const el = (id: string) => document.getElementById(id)!;
const pick = (id: string, box = "box") => ({ el: el(id), box: el(box) });
const hide = (tweaks: ReturnType<typeof useTweaks>, id: string, box?: string) => tweaks.apply(pick(id, box), "hidden", { display: "none" }, "hidden");

/** The Tweak panel on its own hook's state, which `onTweaks` hands out each render. */
function Panel({ picked, onTweaks }: { picked: ReturnType<typeof pick>; onTweaks: (t: ReturnType<typeof useTweaks>) => void }) {
  const tweaks = useTweaks();
  onTweaks(tweaks);
  return <TweakPanel picked={picked} tweaks={tweaks} onSave={() => {}} onDiscard={() => {}} />;
}

describe("the tweaks", () => {
  beforeEach(() => {
    document.body.innerHTML = `<div id="box" data-qa2-box="W@1x1"><span id="a" data-part="a"></span><span id="b" data-part="b"></span></div><div id="other" data-qa2-box="W@2x2"><span id="c" data-part="c"></span></div>`;
  });
  afterEach(cleanup);

  it("holds the box of the frame a tweak is on, and only that one, until the tweak is put back", () => {
    const { result } = renderHook(() => useTweaks());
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

  it("holds the frame a tweak is on by its key too, so a copy of it (a zoomed Sizes' unscaled one) waits as well", () => {
    const { result } = renderHook(() => useTweaks());
    expect(result.current.holdsFrame("W@1x1")).toBe(false);
    act(() => hide(result.current, "a"));
    expect(result.current.holdsFrame("W@1x1")).toBe(true);
    expect(result.current.holdsFrame("W@2x2")).toBe(false);
    act(() => void result.current.clear());
    expect(result.current.holdsFrame("W@1x1")).toBe(false);
  });

  it("drops an entry whose element left the page: no change in the diff, no hold on a box", () => {
    const { result } = renderHook(() => useTweaks());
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

  it("offers the colour tokens the Look sets where the element is, and no one the Look leaves out", () => {
    el("a").style.setProperty("--foreground", "0 0% 98%");
    el("a").style.setProperty("--primary", "200 80% 50%");
    expect(lookTokens(el("a")).map((t) => t.id)).toEqual(["foreground", "primary"]);
    expect(lookTokens(el("c")).map((t) => t.id)).toEqual([]);
    // the tokens are HSL triplets: a colour is the token inside hsl()
    expect(tokenColour("primary")).toBe("hsl(var(--primary))");
  });

  it("writes a colour tweak with its token's name, and the diff reads it so", () => {
    const { result } = renderHook(() => useTweaks());
    act(() => result.current.apply(pick("a"), "color", { color: tokenColour("primary") }, "Accent"));
    expect(result.current.changes).toEqual([expect.objectContaining({ part: "a", property: "color", to: "Accent" })]);
    expect(result.current.applied(el("a"), "color")).toBe("Accent");
    act(() => void result.current.clear());
    expect(result.current.applied(el("a"), "color")).toBeUndefined();
  });

  it("puts back an inline !important the element had before the tweak, on revert and on clear", () => {
    const { result } = renderHook(() => useTweaks());
    el("a").style.setProperty("font-size", "12px", "important");
    act(() => result.current.apply(pick("a"), "font-size", { "font-size": "18px" }, "18 px"));
    expect(el("a").style.getPropertyValue("font-size")).toBe("18px");
    act(() => void result.current.clear());
    expect(el("a").style.getPropertyValue("font-size")).toBe("12px");
    expect(el("a").style.getPropertyPriority("font-size")).toBe("important");
    // back to where it started, by the same apply: reverted, priority kept
    el("b").style.setProperty("gap", "3px", "important");
    act(() => result.current.apply(pick("b"), "gap", { gap: "9px" }, "9 px"));
    act(() => result.current.reset(pick("b"), "gap", ["gap"]));
    expect(el("b").style.getPropertyValue("gap")).toBe("3px");
    expect(el("b").style.getPropertyPriority("gap")).toBe("important");
    expect(result.current.changes).toEqual([]);
  });

  it("the colour select's \"The Look's own\" takes the colour tweak off: no inline colour, no change in the diff, nothing to save", () => {
    el("a").style.setProperty("--foreground", "0 0% 98%");
    el("a").style.setProperty("--primary", "200 80% 50%");
    let tweaks!: ReturnType<typeof useTweaks>;
    render(<Panel picked={pick("a")} onTweaks={(t) => (tweaks = t)} />);
    const select = screen.getByLabelText("Colour") as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "primary" } });
    expect(tweakDiff(tweaks.changes)).toContain("Accent");
    expect(el("a").style.getPropertyValue("color")).toBe(tokenColour("primary"));
    // a second change, so the entry stays while the colour goes
    act(() => tweaks.apply(pick("a"), "gap", { gap: "9px" }, "9 px"));
    fireEvent.change(select, { target: { value: "" } });
    expect(tweaks.changes.map((c) => c.property)).toEqual(["gap"]);
    expect(el("a").style.getPropertyValue("color")).toBe("");
    expect(select.value).toBe("");
    fireEvent.change(select, { target: { value: "primary" } });
    act(() => tweaks.reset(pick("a"), "gap", ["gap"]));
    fireEvent.change(select, { target: { value: "" } });
    expect(tweaks.changes).toEqual([]);
    expect(el("a").hasAttribute("data-qa2-tweak")).toBe(false);
    expect((screen.getByText("Save as a note") as HTMLButtonElement).disabled).toBe(true);
  });
});
