import { describe, expect, it } from "vitest";
import { checkTree, TREE } from "@/widgets/scripted/schema";

// The guest's answer is untrusted: the schema is what stands between it and the page.

const node = (t: string, p: Record<string, unknown> | null = null, ...c: unknown[]) => ({ t, p, c });

describe("checkTree", () => {
  it("keeps known nodes and props, and drops the rest", () => {
    const out = checkTree(node("box", { dir: "row", gap: 999, onclick: "alert(1)", style: "position:fixed" }, node("stat", { label: "A", value: 1, unit: "%" }), node("script", null, "x"), node("iframe", { src: "https://evil.example" })));
    expect(out).toEqual({ body: { t: "box", dir: "row", gap: 48, align: undefined, justify: undefined, grow: false, wrap: false, c: [{ t: "stat", label: "A", value: "1", unit: "%" }] } });
  });

  it("keeps text as text, never markup", () => {
    const out = checkTree(node("text", null, "<img src=x onerror=alert(1)>"));
    expect("body" in out && out.body).toMatchObject({ t: "text", c: ["<img src=x onerror=alert(1)>"] });
  });

  it("reads a title and a compact readout beside the body", () => {
    const out = checkTree({ title: "CPU", compact: { label: "CPU", value: 42, unit: "%", hist: [1, "x", 3], tone: "hot" }, body: "ok" });
    expect(out).toEqual({ title: "CPU", compact: { label: "CPU", value: "42", unit: "%", sub: undefined, tone: undefined, hist: [1, 0, 3], min: undefined, max: undefined }, body: "ok" });
  });

  it("refuses a tree past its caps", () => {
    const wide = node("box", null, ...Array.from({ length: TREE.nodes + 1 }, () => "x"));
    expect(checkTree(wide)).toEqual({ refused: `more than ${TREE.nodes} nodes` });
    let deep: unknown = "x";
    for (let i = 0; i <= TREE.depth + 1; i++) deep = node("box", null, deep);
    expect(checkTree(deep)).toEqual({ refused: `deeper than ${TREE.depth} levels` });
    expect(checkTree(node("text", null, "y".repeat(TREE.text + 1)))).toEqual({ refused: `a text is longer than ${TREE.text} characters` });
    expect(checkTree(node("spark", { values: Array(TREE.series + 1).fill(1) }))).toEqual({ refused: `a series is longer than ${TREE.series} points` });
  });

  it("drops icon names that aren't plain glyph names", () => {
    expect(checkTree(node("icon", { name: "memory" }))).toEqual({ body: { t: "icon", name: "memory" } });
    expect(checkTree(node("icon", { name: "../../x" }))).toEqual({ body: "" });
  });
});
