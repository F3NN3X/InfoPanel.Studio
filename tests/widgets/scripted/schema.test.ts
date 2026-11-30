import { describe, expect, it } from "vitest";
import { checkTree, TREE } from "@/widgets/scripted/schema";

// The guest's answer is untrusted: the schema is what stands between it and the page.

const node = (t: string, p: Record<string, unknown> | null = null, ...c: unknown[]) => ({ t, p, c });

describe("checkTree", () => {
  it("keeps known nodes and props, and drops the rest", () => {
    const out = checkTree(node("box", { dir: "row", gap: 999, onclick: "alert(1)", style: "position:fixed" }, node("stat", { label: "A", value: 1, unit: "%" }), node("script", null, "x"), node("iframe", { src: "https://evil.example" })));
    expect(out).toEqual({ body: { t: "box", dir: "row", gap: 48, align: undefined, justify: undefined, grow: false, wrap: false, scroll: false, onClick: undefined, c: [{ t: "stat", label: "A", value: "1", unit: "%" }] } });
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

  it("keeps handler references, controls and package images, and drops anything that names a URL", () => {
    const out = checkTree(
      node(
        "box",
        { onClick: "select" },
        node("button", { label: "Go", onClick: 0, icon: "play_arrow" }),
        node("slider", { value: 500, min: 0, max: 100, onChange: 1 }),
        node("select", { value: "b", options: [{ value: "a", label: "A" }, { value: "b" }], style: "segmented", onChange: "pick" }),
        node("image", { src: "assets/poster.png" }),
        node("image", { src: "https://evil.example/x.png" }),
        node("image", { src: "../../etc/passwd.png" }),
        node("button", { onClick: "not a name()" })
      )
    );
    if (!("body" in out) || typeof out.body === "string" || out.body.t !== "box") throw new Error("no box");
    expect(out.body.onClick).toBe("select");
    expect(out.body.c).toEqual([
      { t: "button", label: "Go", icon: "play_arrow", variant: undefined, onClick: 0, disabled: false },
      { t: "slider", label: undefined, value: 100, min: 0, max: 100, step: undefined, onChange: 1 },
      { t: "select", label: undefined, value: "b", options: [{ value: "a", label: "A" }, { value: "b", label: "b" }], onChange: "pick", style: "segmented" },
      { t: "image", src: "assets/poster.png", alt: undefined, fit: undefined },
      { t: "button", label: undefined, icon: undefined, variant: undefined, onClick: undefined, disabled: false },
    ]);
  });

  it("caps markup and canvas commands", () => {
    expect(checkTree(node("html", { html: "x".repeat(TREE.html + 1) }))).toEqual({ refused: `markup is longer than ${TREE.html} characters` });
    expect(checkTree(node("canvas", { commands: Array(TREE.commands + 1).fill({}) }))).toEqual({ refused: `more than ${TREE.commands} canvas commands` });
    expect(checkTree(node("canvas", { w: 1e9, commands: [] }))).toEqual({ body: { t: "canvas", w: 8192, h: 150, commands: [] } });
  });
});

describe("a picture on the placement's connection", () => {
  const img = (src: string) => ({ t: "image", p: { src }, c: [] });
  const kept = (src: string) => {
    const tree = checkTree({ body: img(src) });
    return "refused" in tree ? undefined : (tree.body as { t: string }).t;
  };
  it("is named source:<path> on the connection, or source:https://… (the server lets only its connector's hosts through), never another way out", () => {
    expect(kept("source:api/MediaCover/12/poster.jpg?lastWrite=5")).toBe("image");
    expect(kept("source:https://img.example.com/logos/x.png?shape=square")).toBe("image");
    expect(kept("source:http://evil.example/x.png")).not.toBe("image");
    expect(kept("source:https://evil.example/../x.png")).not.toBe("image");
    expect(kept("source://evil.example/x.png")).not.toBe("image");
    expect(kept("source:../etc/passwd")).not.toBe("image");
    expect(kept("source:/api/x.png")).not.toBe("image");
  });
});
