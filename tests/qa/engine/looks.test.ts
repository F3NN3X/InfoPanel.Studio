// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { lookFindings, summarize } from "@/qa/engine/findings";
import { charsBefore, extentOf, largeCard, readLooks, rowsOf, WASTED_ALLOWED } from "@/qa/engine/looks";

const rect = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top }) as DOMRect;
const at = <T extends Element>(el: T, r: DOMRect, lines: DOMRect[] = [r]): T => {
  el.getBoundingClientRect = () => r;
  el.getClientRects = () => lines as unknown as DOMRectList;
  return el;
};
function frame(w: number, h: number) {
  // computed style reads only on an element in the document
  const box = at(document.body.appendChild(document.createElement("div")), rect(0, 0, w, h));
  const card = at(box.appendChild(document.createElement("div")), rect(0, 0, w, h));
  card.setAttribute("data-part", "card");
  return { box, card };
}
// the line boxes a text node wraps to, as a Range reads them (an element's own rects are one block)
const lineBoxes = new WeakMap<Node, DOMRect[]>();
const realRange = document.createRange.bind(document);
beforeEach(() => {
  document.createRange = () => {
    let node: Node | undefined;
    return { selectNodeContents: (n: Node) => void (node = n), setStart() {}, setEnd() {}, getClientRects: () => (node ? (lineBoxes.get(node) ?? []) : []), getBoundingClientRect: () => rect(0, 0, 0, 0) } as unknown as Range;
  };
});
function text(parent: Element, s: string, r: DOMRect, style: Partial<CSSStyleDeclaration> = {}, part?: string, lines: DOMRect[] = [r]) {
  const el = at(parent.appendChild(document.createElement("span")), r);
  el.textContent = s;
  lineBoxes.set(el.firstChild as Node, lines);
  Object.assign(el.style, { opacity: "1", ...style });
  if (part) el.setAttribute("data-part", part);
  return el;
}
afterEach(() => {
  document.body.replaceChildren();
  document.createRange = realRange;
});
const kinds = (box: Element, widget = "Clock") => readLooks(box, widget).map((r) => r.kind);

describe("looks: pure reads", () => {
  it("counts the characters that fit before a limit, stopping at the first that does not", () => {
    expect(charsBefore(10, 30, (n) => n * 10)).toBe(3);
    expect(charsBefore(2, 100, (n) => n * 10)).toBe(2);
    expect(charsBefore(5, 5, (n) => n * 10)).toBe(0);
  });

  it("groups line boxes into rows by their shared height", () => {
    const lines = [{ top: 0, bottom: 16 }, { top: 2, bottom: 18 }, { top: 20, bottom: 36 }, { top: 90, bottom: 106 }];
    expect(rowsOf(lines, { top: 0, bottom: 50 })).toBe(2);
    expect(rowsOf([{ top: 0, bottom: 2 }], { top: 0, bottom: 50 })).toBe(0);
  });

  it("reads the extent as the bounding box of the marks, each cut to the card", () => {
    const card = rect(0, 0, 100, 100);
    expect(extentOf(card, [])).toBe(0);
    expect(extentOf(card, [rect(0, 0, 50, 50)])).toBe(0.25);
    expect(extentOf(card, [rect(0, 0, 10, 10), rect(90, 90, 200, 200)])).toBeCloseTo(1, 5);
  });

  it("takes a box or a roomy card as large, a tile, strip or column as not", () => {
    expect(largeCard(315, 42)).toBe(false);
    expect(largeCard(110, 110)).toBe(false);
    expect(largeCard(340, 340)).toBe(true);
  });
});

describe("looks: truncated", () => {
  it("flags text written with its own ellipsis after fewer than 4 characters, and not one after 4", () => {
    const { box, card } = frame(200, 100);
    text(card, "Ex…", rect(0, 0, 30, 16));
    text(card, "Long…", rect(0, 20, 50, 36));
    const found = readLooks(box, "Clock").filter((r) => r.kind === "truncated");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ title: "Text cut to 2 characters", detail: "Ex…" });
  });

  it("does not flag text that fits", () => {
    const { box, card } = frame(200, 100);
    text(card, "Plain text", rect(0, 0, 90, 16));
    expect(kinds(box)).not.toContain("truncated");
  });
});

describe("looks: tiny", () => {
  it("flags text under 10 px, and a unit only under 7 px", () => {
    const { box, card } = frame(200, 100);
    text(card, "small", rect(0, 0, 40, 8), { fontSize: "9px" });
    text(card, "ok", rect(0, 10, 40, 20), { fontSize: "10px" });
    text(card, "%", rect(50, 0, 60, 8), { fontSize: "8px" }, "unit");
    text(card, "%", rect(70, 0, 80, 8), { fontSize: "6px" }, "unit");
    const tiny = readLooks(box, "Clock").filter((r) => r.kind === "tiny");
    expect(tiny.map((r) => r.title)).toEqual(["Text drawn at 9 px", "Text drawn at 6 px"]);
  });

  it("does not read hidden text", () => {
    const { box, card } = frame(200, 100);
    text(card, "hidden", rect(0, 0, 40, 8), { fontSize: "6px", display: "none" });
    expect(kinds(box)).not.toContain("tiny");
  });
});

describe("looks: wasted", () => {
  it("flags a large card whose content takes under half of it", () => {
    const { box, card } = frame(400, 400);
    text(card, "hello", rect(0, 0, 60, 16), { fontSize: "16px" });
    expect(kinds(box)).toContain("wasted");
  });

  it("does not flag a card whose content spreads over it, a small card, or an allowlisted widget", () => {
    const full = frame(400, 400);
    text(full.card, "top", rect(0, 0, 400, 16), { fontSize: "16px" });
    text(full.card, "bottom", rect(0, 380, 400, 396), { fontSize: "16px" });
    expect(kinds(full.box)).not.toContain("wasted");
    const small = frame(110, 110);
    text(small.card, "hi", rect(0, 0, 20, 16), { fontSize: "16px" });
    expect(kinds(small.box)).not.toContain("wasted");
    const corner = frame(400, 400);
    text(corner.card, "hello", rect(0, 0, 60, 16), { fontSize: "16px" });
    expect(kinds(corner.box, "PageRail")).not.toContain("wasted");
    expect(Object.values(WASTED_ALLOWED).every((why) => why.length > 0)).toBe(true);
  });

  it("does not flag a card with no marks at all (loading or empty: the empty check covers it)", () => {
    const { box } = frame(400, 400);
    expect(kinds(box)).not.toContain("wasted");
  });

  it("counts an image over 60 % of the card as no content, an svg of that size as content", () => {
    const img = frame(400, 400);
    at(img.card.appendChild(document.createElement("img")), rect(0, 0, 400, 400)).style.opacity = "1";
    text(img.card, "hello", rect(0, 0, 60, 16), { fontSize: "16px" });
    expect(kinds(img.box)).toContain("wasted");
    const svg = frame(400, 400);
    at(svg.card.appendChild(document.createElementNS("http://www.w3.org/2000/svg", "svg")), rect(0, 0, 400, 400)).style.opacity = "1";
    text(svg.card, "hello", rect(0, 0, 60, 16), { fontSize: "16px" });
    expect(kinds(svg.box)).not.toContain("wasted");
  });
});

describe("looks: stacked", () => {
  it("flags two lines of text in a card under 56 px, and one line, or a taller card, not", () => {
    const low = frame(300, 42);
    text(low.card, "label", rect(0, 0, 60, 16), { fontSize: "12px" });
    text(low.card, "value", rect(0, 20, 60, 38), { fontSize: "12px" });
    expect(readLooks(low.box, "Clock").find((r) => r.kind === "stacked")).toMatchObject({ title: "2 lines of text in a 42 px card" });
    const one = frame(300, 42);
    text(one.card, "label", rect(0, 0, 60, 16), { fontSize: "12px" });
    text(one.card, "value", rect(70, 0, 130, 16), { fontSize: "12px" });
    expect(kinds(one.box)).not.toContain("stacked");
    const tall = frame(300, 80);
    text(tall.card, "label", rect(0, 0, 60, 16), { fontSize: "12px" });
    text(tall.card, "value", rect(0, 20, 60, 38), { fontSize: "12px" });
    expect(kinds(tall.box)).not.toContain("stacked");
  });
});

describe("looks: stacked, wrapped", () => {
  it("counts the lines a block wraps to, as its text node's line boxes", () => {
    const { box, card } = frame(300, 42);
    text(card, "a long label that wraps", rect(0, 0, 200, 38), { fontSize: "12px" }, undefined, [rect(0, 0, 200, 16), rect(0, 20, 120, 36)]);
    expect(readLooks(box, "Clock").find((r) => r.kind === "stacked")).toMatchObject({ title: "2 lines of text in a 42 px card" });
  });
});

describe("looks: findings", () => {
  it("makes warnings of the reads, keyed by what they are about, counted in the summary", () => {
    const { box, card } = frame(200, 100);
    text(card, "Ex…", rect(0, 0, 30, 16), { fontSize: "9px" });
    const f = lookFindings({ key: "Clock@1x1", widget: "Clock" }, readLooks(box, "Clock"));
    expect(f.map((x) => [x.kind, x.severity])).toEqual([["truncated", "warn"], ["tiny", "warn"]]);
    expect(f[0].id).toMatch(/^truncated-[0-9a-f]{8}$/);
    expect(summarize(f).byKind).toMatchObject({ truncated: 1, tiny: 1, wasted: 0, stacked: 0 });
  });
});
