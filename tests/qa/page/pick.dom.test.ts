// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { firstPart, keysAreTheirs, nearestPart, partName, stepPart, widgetOfBox } from "@/qa/page/pick";

// a frame's box as a widget draws it: a card with an icon and a label, a value with a unit, and an element with no part
const html = `<div id="box" data-qa2-box="CodingAgents@2x4"><div data-part="card" id="card"><div><span data-part="icon" id="icon"></span><span data-part="label" id="label">Agents</span></div><span data-part="num" id="num">38%<span data-part="unit" id="unit">5h</span></span><div id="plain"><i id="inner"></i></div></div></div>`;
const el = (id: string) => document.getElementById(id)!;

describe("picking an element", () => {
  beforeEach(() => {
    document.body.innerHTML = html;
  });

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
