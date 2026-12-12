// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import type { Frame } from "@/qa/engine";
import { DEFAULT_PANEL } from "@/qa/engine/panel";
import { adoptionOf, frameBox, frameName, framesOf } from "@/qa/page/tools";

// `window.__qa2`'s frames and theme check read the boxes as the page draws them: a Sizes or Free frame's own, a screen zone's kiosk box.
const frameOf = (key: string, patch: Partial<Frame> = {}): Frame => ({ key, widget: key.split("@")[0], canvas: "sizes", span: { cols: 2, rows: 1 }, px: { w: 158, h: 87 }, cell: { w: 73, h: 87 }, panel: DEFAULT_PANEL, below: false, ...patch });

afterEach(() => {
  document.body.innerHTML = "";
});

describe("qa page tools", () => {
  it("finds a frame's box, a zone's inside its figure, and none for a frame not drawn", () => {
    document.body.innerHTML = '<figure data-qa2-frame="Clock@2x1"><div data-qa2-box="Clock@2x1" id="a"></div></figure><figure data-qa-zone="p1" data-qa2-frame="Fans@zone:p1" style="display: contents"><div data-zone-id="p1" id="b"></div></figure>';
    expect(frameBox("Clock@2x1")?.id).toBe("a");
    expect(frameBox("Fans@zone:p1")?.id).toBe("b");
    expect(frameBox("Clock@1x1")).toBeNull();
    // a Sizes figure is not a zone, whatever its widget draws inside
    document.body.innerHTML = '<figure data-qa2-frame="Grid@2x1"><div data-qa2-box="Other@2x1"><div data-zone-id="inner"></div></div></figure>';
    expect(frameBox("Grid@2x1")).toBeNull();
  });

  it("lists the frames drawn with their span, px and the view their card draws, none under its minimum or a placeholder", () => {
    document.body.innerHTML = '<div data-qa2-box="Clock@2x1"><div data-wp-tier="" data-wp-view="digital"></div></div>';
    const frames = [frameOf("Clock@2x1"), frameOf("Clock@1x1", { below: true }), frameOf("plugin.a.b@zone:p2", { placeholder: true }), frameOf("Clock@free:300x120", { span: { cols: 4, rows: 1 }, px: { w: 300, h: 120 } })];
    expect(framesOf(frames, (f) => f.key === "Clock@2x1")).toEqual([
      { key: "Clock@2x1", widget: "Clock", span: "2x1", view: "digital", px: { w: 158, h: 87 }, checked: true },
      { key: "Clock@free:300x120", widget: "Clock", span: "4x1", px: { w: 300, h: 120 }, checked: false },
    ]);
  });

  it("names a frame as the old reports did, runs the theme check on the frames drawn, `only` the ones whose name starts with it, and names the ones not drawn", () => {
    expect(frameName("CpuMonitor@2x1")).toBe("CpuMonitor 2x1");
    expect(frameName("Clock@zone:p1")).toBe("Clock zone:p1");
    document.body.innerHTML = '<div data-qa2-box="Clock@2x1"></div><div data-qa2-box="Fans@2x1"></div>';
    const frames = [frameOf("Clock@2x1"), frameOf("Fans@2x1"), frameOf("Gone@2x1")];
    const all = adoptionOf(frames, { colours: [], fonts: [], contrastOnly: true }, "classic");
    expect(all.look).toBe("classic");
    expect(all.report).toEqual([
      { frame: "Clock 2x1", flags: [] },
      { frame: "Fans 2x1", flags: [] },
    ]);
    // a frame planned with no box yet is not read as clean
    expect(all.skipped).toEqual(["Gone 2x1"]);
    expect(all.text).toBe("0 of 2 frames flagged\n1 not drawn, not read: Gone 2x1");
    const fans = adoptionOf(frames, { colours: [], fonts: [], contrastOnly: true }, "", "Fans");
    expect(fans.report.map((r) => r.frame)).toEqual(["Fans 2x1"]);
    expect(fans.skipped).toEqual([]);
    expect(() => adoptionOf(frames, { colours: [], fonts: [], contrastOnly: true }, "", "Nope")).toThrow("no frame drawn starts with Nope");
  });
});
