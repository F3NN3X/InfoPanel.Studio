import { describe, expect, it } from "vitest";
import { DEFAULT_PANEL, planFree, planSizes, planSurfaces, type Frame } from "@/qa/engine";
import { findingFrame, frameLabels } from "@/qa/page/labels";

describe("qa page frame labels", () => {
  it("names a Sizes frame by its span and a Free frame by its px", () => {
    const labels = frameLabels([...planSizes({ id: "W" }, DEFAULT_PANEL, [[2, 1]]), planFree({ id: "W" }, DEFAULT_PANEL, [360, 228])]);
    expect([...labels.values()]).toEqual(["2x1", "free 360×228"]);
  });

  it("names a surface by its id", () => {
    const labels = frameLabels(planSurfaces(DEFAULT_PANEL));
    expect(labels.get(planSurfaces(DEFAULT_PANEL)[3].key)).toBe("surface toast");
    expect(new Set(labels.values()).size).toBe(labels.size);
  });

  it("names a zone by its widget and span, and numbers two alike in page order", () => {
    const zone = (id: string, widget: string): Frame => ({ ...planSizes({ id: widget }, DEFAULT_PANEL, [[2, 1]])[0], key: `${widget}@zone:${id}`, canvas: "screen" });
    const labels = frameLabels([zone("a", "Fps"), zone("b", "Clock"), zone("c", "Fps")]);
    expect([...labels.values()]).toEqual(["Fps · 2x1 #1", "Clock · 2x1", "Fps · 2x1 #2"]);
  });

  it("names a note on no drawn frame by its key, and a widget's own note as the whole widget", () => {
    expect(findingFrame("W@view:gauge", new Map())).toBe("view:gauge");
    expect(findingFrame("W@*", new Map())).toBe("whole widget");
    expect(findingFrame("W@2x1", new Map([["W@2x1", "2x1"]]))).toBe("2x1");
  });
});
