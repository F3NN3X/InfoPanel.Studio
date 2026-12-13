// @vitest-environment happy-dom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { Finding, Frame } from "@/qa/engine";
import { FrameCell } from "@/qa/page/FrameCell";
import type { StageView } from "@/qa/page/tone";

// a frame's own marks (the note pin over its box's top right corner, the outline, the label, the Free handle) are off while a picture is taken

const frame = { key: "W@1x1", widget: "W", span: { cols: 1, rows: 1 }, px: { w: 100, h: 60 } } as Frame;
const note = { id: "n", kind: "note", severity: "info", widget: "W", frameKey: "W@1x1", title: "a note", status: "open" } as Finding;
const viewOf = (capturing: boolean): StageView => ({
  data: "fixtures",
  settings: {},
  revision: () => "",
  onBox: () => undefined,
  found: () => [note],
  checked: () => true,
  selected: "W@1x1",
  onSelect: () => {},
  capturing,
});
const cell = (capturing: boolean) =>
  render(
    <FrameCell frame={frame} label="1x1 · 100×60" view={viewOf(capturing)} handle={<span data-handle="" />}>
      <div data-qa2-box="W@1x1" />
    </FrameCell>,
  ).container;

describe("a frame's marks", () => {
  afterEach(cleanup);

  it("draws the pin, the outline, the handle and the label when no picture is taken", () => {
    const c = cell(false);
    expect(c.querySelector(".rounded-full")?.textContent).toBe("1");
    expect(c.querySelector(".outline-ui-accent")).not.toBeNull();
    expect(c.querySelector("[data-handle]")).not.toBeNull();
    expect(c.querySelector("figcaption")?.className).not.toContain("invisible");
  });

  it("draws none of them while a picture is taken, and keeps the frame itself", () => {
    const c = cell(true);
    expect(c.querySelector(".rounded-full")).toBeNull();
    expect(c.querySelector(".outline-ui-accent")).toBeNull();
    expect(c.querySelector("[data-handle]")).toBeNull();
    expect(c.querySelector("figcaption")?.className).toContain("invisible");
    expect(c.querySelector('[data-qa2-box="W@1x1"]')).not.toBeNull();
  });
});
