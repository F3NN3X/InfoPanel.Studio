// @vitest-environment happy-dom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PickLayer } from "@/qa/page/PickLayer";

// pick mode's cursor follows the pointer over the frames, and goes when the pointer leaves every frame: no label over the chrome, and
// Enter then picks nothing (not the element last under the pointer)

const el = (id: string) => document.getElementById(id)!;
const hits = vi.fn<(x: number, y: number) => Element[]>();
const move = () => act(() => void window.dispatchEvent(new MouseEvent("pointermove", { clientX: 1, clientY: 1 })));
const enter = () => act(() => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" })));

describe("the pick layer's cursor", () => {
  beforeEach(() => {
    document.body.innerHTML = `<div id="chrome"></div><div id="box" data-qa2-box="W@1x1"><span id="num" data-part="num">38</span></div>`;
    document.elementsFromPoint = hits;
  });
  afterEach(cleanup);

  it("follows the pointer over a frame, and is gone when the pointer leaves every frame", () => {
    const onPick = vi.fn();
    render(<PickLayer active picked={null} startBox={() => null} onPick={onPick} onExit={() => {}} />);
    hits.mockReturnValue([el("num"), el("box"), document.body]);
    move();
    expect(document.querySelector('[data-qa2-pick-mark="cursor"]')).not.toBeNull();
    hits.mockReturnValue([el("chrome"), document.body]);
    move();
    expect(document.querySelector('[data-qa2-pick-mark="cursor"]')).toBeNull();
    enter();
    expect(onPick).not.toHaveBeenCalled();
    // back over the frame, Enter picks what is under the pointer
    hits.mockReturnValue([el("num"), el("box"), document.body]);
    move();
    enter();
    expect(onPick).toHaveBeenCalledWith({ el: el("num"), box: el("box") });
  });
});
