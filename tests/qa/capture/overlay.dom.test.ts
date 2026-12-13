// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { applyOverlay, overlayOf } from "@/qa/capture/overlay";

// a frame's tweaks carried to another copy of the page (the dev server's capture, the QA window taking a tab's picture): the same
// elements, found by their place in the frame and their part, wear the tweaked styles, and are put back after

const frame = (id: string) => `<div id="${id}" data-qa2-box="Clock@2x4"><div data-part="card"><span data-part="label">Time</span><span data-part="num" style="color: red">12:00</span></div></div>`;

describe("a frame's tweak overlay", () => {
  beforeEach(() => {
    document.body.innerHTML = frame("here") + frame("copy");
  });

  it("is each tweaked element's place, part and whole inline style; none tweaked: none", () => {
    const here = document.getElementById("here")!;
    expect(overlayOf(here)).toEqual([]);
    const num = here.querySelector<HTMLElement>('[data-part="num"]')!;
    num.style.setProperty("font-size", "18px", "important");
    num.setAttribute("data-qa2-tweak", "");
    const card = here.querySelector<HTMLElement>('[data-part="card"]')!;
    card.style.setProperty("gap", "2px", "important");
    card.setAttribute("data-qa2-tweak", "");
    expect(overlayOf(here)).toEqual([
      { path: [0], part: "card", style: card.getAttribute("style") },
      { path: [0, 1], part: "num", style: num.getAttribute("style") },
    ]);
  });

  it("draws on the copy's same elements, and undo puts each back as it was", () => {
    const here = document.getElementById("here")!;
    const num = here.querySelector<HTMLElement>('[data-part="num"]')!;
    num.style.setProperty("font-size", "18px", "important");
    num.setAttribute("data-qa2-tweak", "");
    const copy = document.getElementById("copy")!;
    const theirs = copy.querySelector<HTMLElement>('[data-part="num"]')!;
    const drawn = applyOverlay(copy, overlayOf(here));
    if (!("undo" in drawn)) throw new Error(drawn.problem);
    expect(theirs.style.getPropertyValue("font-size")).toBe("18px");
    expect(theirs.style.getPropertyPriority("font-size")).toBe("important");
    expect(theirs.hasAttribute("data-qa2-tweak")).toBe(true);
    drawn.undo();
    expect(theirs.getAttribute("style")).toBe("color: red");
    expect(theirs.hasAttribute("data-qa2-tweak")).toBe(false);
  });

  it("draws nothing when the copy draws another element there, and says so", () => {
    const copy = document.getElementById("copy")!;
    const drawn = applyOverlay(copy, [{ path: [0, 0], part: "label", style: "gap: 2px" }, { path: [0, 1], part: "unit", style: "display: none !important" }]);
    expect(drawn).toEqual({ problem: "the tweaked unit is not drawn the same way here" });
    expect(copy.querySelector('[data-part="label"]')!.getAttribute("style")).toBeNull();
    expect(applyOverlay(copy, [{ path: [0, 7], part: "num", style: "" }])).toEqual({ problem: "the tweaked num is not drawn the same way here" });
  });
});
