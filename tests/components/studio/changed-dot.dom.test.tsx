// @vitest-environment happy-dom
// The shared "changed" dot (declutter D3, O8): a filled dot where something differs from the theme, Reset on hover and focus,
// no mark where nothing differs, the slot kept on rows, and the inherit chip's menu behind the dot of a section.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChangedDot } from "@/components/studio/changed-dot";
import { InheritChip } from "@/components/studio/inherit-chip";
import { SourceDot } from "@/components/studio/inspector/source-dot";

afterEach(cleanup);

describe("ChangedDot", () => {
  it("renders nothing for an unchanged thing, or only a blank slot with reserve", () => {
    const { container, rerender } = render(<ChangedDot changed={false} label="Accent" />);
    expect(container.firstChild).toBeNull();
    rerender(<ChangedDot changed={false} label="Accent" reserve />);
    expect(container.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("is a named reset button when it can reset: 'Reset <setting> to the theme'", () => {
    const onReset = vi.fn();
    render(<ChangedDot changed label="Accent" onReset={onReset} />);
    fireEvent.click(screen.getByRole("button", { name: "Reset Accent to the theme" }));
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it("is a plain mark where there is nothing to reset (a tab, a section)", () => {
    render(<ChangedDot changed label="Style tab" />);
    expect(screen.getByRole("img", { name: "Style tab: changed" })).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("SourceDot", () => {
  it("marks a value set here and shows nothing for one that follows, with no hollow dot", () => {
    const onReset = vi.fn();
    const { container, rerender } = render(<SourceDot state="here" label="Corners" onReset={onReset} />);
    fireEvent.click(screen.getByRole("button", { name: "Reset Corners to the theme" }));
    expect(onReset).toHaveBeenCalledTimes(1);
    for (const state of ["default", "app", "profile"] as const) {
      rerender(<SourceDot state={state} label="Corners" onReset={onReset} />);
      expect(screen.queryByRole("button")).toBeNull();
      expect(container.querySelector(".border-ui-source")).toBeNull();
    }
  });
});

describe("InheritChip as a dot", () => {
  it("keeps its menu behind the dot: the parent value, Reset to inherited and Edit <level>", async () => {
    const user = userEvent.setup();
    const on = { onReset: vi.fn(), onJump: vi.fn() };
    render(<InheritChip dot state="custom" from="screen" fromName="Desk" parentText="#3D8BFF" {...on} />);
    await user.click(screen.getByRole("button", { name: "Changed here" }));
    expect(await screen.findByText(/Without it: #3D8BFF/)).toBeTruthy();
    await user.click(screen.getByRole("menuitem", { name: /Edit .* ↗/ }));
    expect(on.onJump).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Changed here" }));
    await user.click(await screen.findByRole("menuitem", { name: /Reset to inherited/ }));
    expect(on.onReset).toHaveBeenCalledTimes(1);
  });

  it("is hidden at rest while the section follows (shown with the header's hover or focus)", () => {
    render(<InheritChip dot state="inherited" from="screen" fromName="Desk" />);
    expect(screen.getByRole("button", { name: /From Desk/ }).className).toContain("opacity-0");
  });
});
