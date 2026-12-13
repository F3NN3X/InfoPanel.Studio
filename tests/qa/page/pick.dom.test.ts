// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { anchorOf, firstPart, keysAreTheirs, nearestPart, partName, sourceOf, stepPart, targetAt, widgetOfBox } from "@/qa/page/pick";

// a frame's box as a widget draws it: a card with an icon and a label, a value with a unit, and an element with no part
const html = `<div id="box" data-qa2-box="CodingAgents@2x4"><div data-part="card" id="card"><div><span data-part="icon" id="icon"></span><span data-part="label" id="label">Agents</span></div><span data-part="num" id="num">38%<span data-part="unit" id="unit">5h</span></span><div id="plain"><i id="inner"></i></div></div></div>`;
const el = (id: string) => document.getElementById(id)!;

/** happy-dom lays nothing out: every element is drawn 10×10, one marked `data-zero` 0×0. */
const laidOut = () =>
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const n = this.hasAttribute("data-zero") ? 0 : 10;
    return { left: 0, top: 0, width: n, height: n, right: n, bottom: n, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
  });

describe("picking an element", () => {
  beforeEach(() => {
    document.body.innerHTML = html;
    laidOut();
  });
  afterEach(() => vi.restoreAllMocks());

  it("finds the widget a box draws and the nearest part at or above an element, no higher than the box", () => {
    expect(widgetOfBox(el("box"))).toBe("CodingAgents");
    expect(nearestPart(el("label"), el("box"))).toBe(el("label"));
    expect(nearestPart(el("inner"), el("box"))).toBe(el("card"));
    expect(nearestPart(el("box"), el("box"))).toBeNull();
  });

  it("names a part by its chain of parts, and an element without one by its nearest named ancestor and its tag", () => {
    expect(partName(el("card"), el("box"))).toEqual({ name: "CodingAgents › card", named: true });
    expect(partName(el("label"), el("box"))).toEqual({ name: "CodingAgents › card.label", named: true });
    expect(partName(el("unit"), el("box"))).toEqual({ name: "CodingAgents › card.num.unit", named: true });
    expect(partName(el("inner"), el("box"))).toEqual({ name: "CodingAgents › card i", named: false });
  });

  it("steps with the arrow keys: up to the parent part, down to the first child part, across to siblings, stopping at the ends", () => {
    const box = el("box");
    expect(firstPart(box)).toBe(el("card"));
    expect(stepPart(el("card"), box, "child")).toBe(el("icon"));
    expect(stepPart(el("icon"), box, "next")).toBe(el("label"));
    expect(stepPart(el("label"), box, "next")).toBe(el("num"));
    expect(stepPart(el("num"), box, "next")).toBeNull();
    expect(stepPart(el("icon"), box, "prev")).toBeNull();
    expect(stepPart(el("num"), box, "child")).toBe(el("unit"));
    expect(stepPart(el("unit"), box, "parent")).toBe(el("num"));
    expect(stepPart(el("card"), box, "parent")).toBeNull();
    expect(stepPart(el("unit"), box, "child")).toBeNull();
  });

  it("passes over parts that are not drawn: display none (or under it) and zero-size", () => {
    const box = el("box");
    el("label").style.display = "none";
    expect(stepPart(el("icon"), box, "next")).toBe(el("num"));
    expect(stepPart(el("num"), box, "prev")).toBe(el("icon"));
    el("unit").setAttribute("data-zero", "");
    expect(stepPart(el("num"), box, "child")).toBeNull();
    el("num").style.display = "none";
    el("unit").removeAttribute("data-zero");
    // under a hidden part, the unit is not drawn either
    expect(stepPart(el("icon"), box, "next")).toBeNull();
    expect(stepPart(el("card"), box, "child")).toBe(el("icon"));
  });

  it("from an element that is no part: up to its part, down to the first part inside it, across to the parts before and after it", () => {
    const box = el("box");
    // #plain comes after num in the card
    expect(stepPart(el("plain"), box, "parent")).toBe(el("card"));
    expect(stepPart(el("plain"), box, "prev")).toBe(el("num"));
    expect(stepPart(el("plain"), box, "next")).toBeNull();
    expect(stepPart(el("plain"), box, "child")).toBeNull();
    // the div around icon and label: the parts inside it come after it, and nothing of the card's comes before
    const wrap = el("icon").parentElement!;
    expect(stepPart(wrap, box, "child")).toBe(el("icon"));
    expect(stepPart(wrap, box, "next")).toBe(el("icon"));
    expect(stepPart(wrap, box, "prev")).toBeNull();
  });

  it("picks under a point only when a frame is on top there: an overlay over a frame (a toast, a menu) covers it", () => {
    const toast = document.createElement("div");
    document.body.append(toast);
    const hits = vi.fn<(x: number, y: number) => Element[]>();
    document.elementsFromPoint = hits;
    hits.mockReturnValue([el("label"), el("card"), el("box"), document.body]);
    expect(targetAt(1, 1)).toEqual({ el: el("label"), box: el("box") });
    hits.mockReturnValue([el("inner"), el("plain"), el("card"), el("box")]);
    expect(targetAt(1, 1)).toEqual({ el: el("card"), box: el("box") });
    hits.mockReturnValue([toast, el("label"), el("card"), el("box"), document.body]);
    expect(targetAt(1, 1)).toBeNull();
    hits.mockReturnValue([document.body]);
    expect(targetAt(1, 1)).toBeNull();
    el("box").setAttribute("data-qa2-box", "CodingAgents@2x4|after");
    hits.mockReturnValue([el("label"), el("card"), el("box")]);
    expect(targetAt(1, 1)).toBeNull();
  });
});

describe("the keys pick mode leaves alone", () => {
  it("are those in a field, a text area, a select, an editable element, a dialog or a menu, and not those on a frame or a button", () => {
    document.body.innerHTML = `<input id="i"><textarea id="t"></textarea><select id="s"></select><div contenteditable="true" id="e"></div><div role="dialog"><button id="d"></button></div><div role="menu"><button id="m"></button></div><button id="b"></button>`;
    for (const id of ["i", "t", "s", "e", "d", "m"]) expect(keysAreTheirs(el(id)), id).toBe(true);
    expect(keysAreTheirs(el("b"))).toBe(false);
    expect(keysAreTheirs(document.body)).toBe(false);
    expect(keysAreTheirs(null)).toBe(false);
  });
});

describe("a picked element's source and anchor (4.1)", () => {
  beforeEach(() => {
    document.body.innerHTML = html;
  });

  it("reads the stamped source off the element or the nearest one above it inside the frame, and none in a build", () => {
    expect(sourceOf(el("num"), el("box"))).toBeUndefined();
    el("num").setAttribute("data-src", "src/widgets/coding-agents/view.tsx:41");
    expect(sourceOf(el("num"), el("box"))).toBe("src/widgets/coding-agents/view.tsx:41");
    expect(sourceOf(el("unit"), el("box"))).toBe("src/widgets/coding-agents/view.tsx:41");
    // a stamp on the box's own parent is outside the frame
    el("box").parentElement!.setAttribute("data-src", "outside:1");
    expect(sourceOf(el("label"), el("box"))).toBeUndefined();
    // a core primitive's own stamp gives way to the widget's line above it, and stands where nothing else is stamped
    el("unit").setAttribute("data-src", "src/widgets/core/primitives.tsx:1150");
    expect(sourceOf(el("unit"), el("box"))).toBe("src/widgets/coding-agents/view.tsx:41");
    el("num").removeAttribute("data-src");
    expect(sourceOf(el("unit"), el("box"))).toBe("src/widgets/core/primitives.tsx:1150");
  });

  it("is the part's name, its box as fractions of the frame, the inspector's styles and the source", () => {
    const rect = (e: HTMLElement, x: number, y: number, w: number, h: number) => (e.getBoundingClientRect = () => ({ left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, x, y, toJSON: () => ({}) }));
    rect(el("box"), 100, 50, 200, 100);
    rect(el("num"), 120, 70, 40, 20);
    el("num").setAttribute("data-src", "src/widgets/coding-agents/view.tsx:41");
    const a = anchorOf(el("num"), el("box"));
    expect(a.part).toBe("CodingAgents › card.num");
    expect(a.box).toEqual([0.1, 0.2, 0.2, 0.2]);
    // (a colour that is a Look token adds its name as colorToken; happy-dom resolves no custom property, so it is not asserted)
    expect(Object.keys(a.styles).slice(0, 7)).toEqual(["fontFamily", "fontSize", "fontWeight", "lineHeight", "color", "padding", "gap"]);
    expect(a.src).toBe("src/widgets/coding-agents/view.tsx:41");
    delete el("num").dataset.src;
    expect(anchorOf(el("num"), el("box")).src).toBeUndefined();
  });
});
