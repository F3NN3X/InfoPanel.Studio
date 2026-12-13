// @vitest-environment happy-dom
import { cleanup, render } from "@testing-library/react";
import { useEffect, useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Frame } from "@/qa/engine";
import type { OnBox } from "@/qa/page/FrameBox";
import { SizesCanvas } from "@/qa/page/SizesCanvas";
import type { StageView } from "@/qa/page/tone";
import { zoomStore } from "@/qa/page/zoom";

// review L7: The stage's zoom to fit scales the frames on the canvas; the checks must not measure a scaled frame. While zoomed they get
// an unscaled copy of each, and none of the scaled ones

vi.mock("@/qa/page/FrameBox", () => ({
  FrameBox: ({ frame, onBox }: { frame: Frame; onBox: OnBox }) => {
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => onBox(frame, () => ref.current), [onBox, frame.key]);
    return <div ref={ref} data-qa2-box={frame.key} style={{ width: frame.px.w, height: frame.px.h }} />;
  },
}));

const frame = (cols: number): Frame => ({ key: `W@${cols}x1`, widget: "W", span: { cols, rows: 1 }, px: { w: 100 * cols, h: 60 } }) as Frame;
const frames = [frame(1), frame(2)];

/** Every box the checks were handed, and whether it sits under a transform. */
function draw(fit: boolean) {
  const boxes: HTMLElement[] = [];
  const view = { data: "fixtures", settings: {}, revision: () => "", onBox: (_f, box) => void boxes.push(box()!), found: () => [], checked: () => false, selected: "", onSelect: () => {} } as StageView;
  const canvas = document.createElement("div");
  canvas.setAttribute("data-qa2-canvas", "");
  canvas.style.padding = "0px";
  Object.defineProperty(canvas, "clientWidth", { value: 2000 });
  Object.defineProperty(canvas, "clientHeight", { value: 1000 });
  document.body.append(canvas);
  render(<SizesCanvas frames={frames} min="1x1" view={view} zoom={fit ? "fit" : 1} />, { container: canvas });
  const scaled = (el: HTMLElement) => {
    for (let at: HTMLElement | null = el; at; at = at.parentElement) if (at.style.transform.includes("scale")) return true;
    return false;
  };
  return { boxes, scaled };
}

describe("Sizes' zoom to fit and the checks", () => {
  afterEach(() => {
    zoomStore.reset();
    cleanup();
    document.body.innerHTML = "";
  });

  it("hands the checks an unscaled copy of each frame while zoomed, and never a scaled one", () => {
    const { boxes, scaled } = draw(true);
    expect(document.querySelector("[data-qa2-zoom]")?.getAttribute("data-qa2-zoom")).not.toBe("100");
    // the frames on the canvas are scaled
    expect([...document.querySelectorAll<HTMLElement>('[data-qa2-box="W@1x1"]')].some(scaled)).toBe(true);
    expect(boxes.map((b) => b.getAttribute("data-qa2-box")).sort()).toEqual(["W@1x1", "W@2x1"]);
    expect(boxes.some(scaled)).toBe(false);
    expect(boxes.every((b) => b.closest("[data-qa2-measured]"))).toBe(true);
  });

  it("at 100 % checks the frames on the canvas themselves, with no copies", () => {
    const { boxes, scaled } = draw(false);
    expect(boxes.map((b) => b.getAttribute("data-qa2-box")).sort()).toEqual(["W@1x1", "W@2x1"]);
    expect(boxes.some(scaled)).toBe(false);
    expect(document.querySelector("[data-qa2-measured]")).toBeNull();
  });
});
