// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CanvasTip } from "@/components/studio/canvas-tip";
import { ContextTip } from "@/components/studio/context-tip";
import { ADD_TIP_KEY, CANVAS_TIP_KEY, DOTS_TIP_KEY, PAGE_TIP_KEY, THEME_TIP_KEY, TIPS, TIPS_KEY } from "@/components/studio/quick-tips";
import { tipInTurn } from "@/components/studio/tip-turn";

describe("one tip at a time", () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  it("ranks the panel tips, then the canvas's, then the page's and Layers'", () => {
    expect(tipInTurn([TIPS_KEY, PAGE_TIP_KEY, DOTS_TIP_KEY])).toBe(DOTS_TIP_KEY);
    expect(tipInTurn([TIPS_KEY, PAGE_TIP_KEY, CANVAS_TIP_KEY])).toBe(CANVAS_TIP_KEY);
    expect(tipInTurn([TIPS_KEY, THEME_TIP_KEY, PAGE_TIP_KEY])).toBe(PAGE_TIP_KEY);
    expect(tipInTurn([TIPS_KEY, THEME_TIP_KEY])).toBe(THEME_TIP_KEY);
    expect(tipInTurn([TIPS_KEY, "unknown"])).toBe(TIPS_KEY);
    expect(tipInTurn([])).toBeUndefined();
  });

  it("shows only the tip in turn, then the next once it is dismissed", () => {
    render(
      <>
        <ContextTip text={TIPS.menu} />
        <ContextTip text={TIPS.move} storageKey={PAGE_TIP_KEY} />
        <CanvasTip edited={false} />
      </>,
    );
    expect(screen.getByTestId("canvas-tip")).toBeTruthy();
    expect(screen.queryByTestId("context-tip")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss tip" }));
    expect(screen.queryByTestId("canvas-tip")).toBeNull();
    expect(screen.getAllByTestId("context-tip")).toHaveLength(1);
    expect(screen.getByTestId("context-tip").textContent).toContain("Drag to move");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss tip" }));
    expect(localStorage.getItem(PAGE_TIP_KEY)).toBe("1");
    expect(screen.getByTestId("context-tip").textContent).toContain("Right-click for more");
  });

  it("gives the turn back when the panel holding the tip in turn closes", () => {
    const { rerender } = render(
      <>
        <ContextTip text={TIPS.menu} />
        <ContextTip text={TIPS.presets} storageKey={ADD_TIP_KEY} />
      </>,
    );
    expect(screen.getByTestId("context-tip").textContent).toContain("Styles are presets");
    rerender(<ContextTip text={TIPS.menu} />);
    expect(screen.getByTestId("context-tip").textContent).toContain("Right-click for more");
    expect(localStorage.getItem(ADD_TIP_KEY)).toBeNull();
  });
});
