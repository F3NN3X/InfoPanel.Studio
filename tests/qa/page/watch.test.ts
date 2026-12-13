import { describe, expect, it } from "vitest";
import type { FrameState } from "@/qa/capture/proof";
import { reloadedOf, reloadLine, widgetsOf } from "@/qa/page/watch";

// Watch mode's diff-to-summary step (4.7): what Vite's reload changed on a widget's shown frames, as one line and as lists.

const part = (font: string, box = "40x20 at 4,4") => ({ box, font, colour: "rgb(255, 255, 255)" });
const frame = (frameKey: string, findings: string[], parts: FrameState["parts"] = { value: part("14px 400 Inter") }): FrameState => ({ frameKey, findings, parts, colours: {} });

describe("the widgets a hot update is of", () => {
  it("names each widget by its folder, with its files once", () => {
    expect(widgetsOf(["/src/widgets/coding-agents/cards.tsx", "/src/widgets/coding-agents/cards.tsx", "/src/widgets/coding-agents/limits.tsx", "/src/widgets/clock/Clock.tsx"])).toEqual(
      new Map([
        ["CodingAgents", ["cards.tsx", "limits.tsx"]],
        ["Clock", ["Clock.tsx"]],
      ])
    );
  });

  it("leaves out files that are no widget's (the page, the engine, a folder no widget has) and a full reload's `*`", () => {
    expect(widgetsOf(["/src/qa/page/index.tsx", "/src/widgets/core/primitives.tsx", "*", "/src/widgets/not-a-widget/x.tsx"]).size).toBe(0);
  });

  it("reads a Windows path too", () => {
    expect(widgetsOf(["C:\\repo\\src\\widgets\\clock\\Clock.tsx"]).get("Clock")).toEqual(["Clock.tsx"]);
  });
});

describe("what a reload changed, in one line", () => {
  it("says nothing changed in findings, boxes or styles", () => {
    const state = [frame("Clock@2x1", ["overflow-1a2b3c4d"])];
    const r = reloadedOf("Clock", ["Clock.tsx"], state, state, 5);
    expect(r).toMatchObject({ widget: "Clock", files: ["Clock.tsx"], at: 5, summary: "Clock reloaded (Clock.tsx): no change in findings, boxes or styles", gone: [], added: [], changes: [] });
  });

  it("tells a finding gone, a part's font and box that changed, and no new findings", () => {
    const before = [frame("Clock@2x1", ["overflow-1a2b3c4d"], { value: part("14px 400 Inter") })];
    const after = [frame("Clock@2x1", [], { value: part("18px 400 Inter", "52x26 at 4,4") })];
    const r = reloadedOf("Clock", ["Clock.tsx"], before, after, 1);
    expect(r.gone).toEqual(["overflow-1a2b3c4d"]);
    expect(r.changes).toEqual(["Clock@2x1 value: font 14px 400 Inter → 18px 400 Inter", "Clock@2x1 value: box 40x20 at 4,4 → 52x26 at 4,4"]);
    expect(r.summary).toBe("Clock reloaded (Clock.tsx): 1 finding gone · value: font 14px 400 Inter → 18px 400 Inter · value: box 40x20 at 4,4 → 52x26 at 4,4 · no new findings");
  });

  it("tells a new finding, and a part that is new or gone", () => {
    const before = [frame("Clock@2x1", [], { value: part("14px 400 Inter"), unit: part("10px 400 Inter") })];
    const after = [frame("Clock@2x1", ["bleed-00000001"], { value: part("14px 400 Inter") })];
    const r = reloadedOf("Clock", ["Clock.tsx", "presets.ts"], before, after, 1);
    expect(r.added).toEqual(["bleed-00000001"]);
    expect(r.summary).toBe("Clock reloaded (Clock.tsx, presets.ts): unit: gone · 1 new finding");
  });

  it("names the frames it had no state from before for", () => {
    const r = reloadedOf("Clock", ["Clock.tsx"], [], [frame("Clock@1x1", [])], 1);
    expect(r.unread).toEqual(["Clock@1x1"]);
    expect(r.summary).toContain("1 frame not read before the fix");
  });

  it("matches frames by key, not by place", () => {
    const before = [frame("Clock@1x1", ["a"]), frame("Clock@2x1", [])];
    const after = [frame("Clock@2x1", []), frame("Clock@1x1", [])];
    expect(reloadedOf("Clock", ["Clock.tsx"], before, after, 1).gone).toEqual(["a"]);
  });

  it("reloadLine counts an unread frame as a change", () => {
    expect(reloadLine("W", ["a.tsx"], { summary: "x", gone: [], added: [], changes: [], unread: ["W@1x1"] })).toBe("W reloaded (a.tsx): x");
  });
});
