// @vitest-environment happy-dom
// Theme's panel (declutter D5b): the theme card with its count, Reset, Change and Update; What this theme brings; Basics' Font and
// Background rows; Advanced's header legend, the rows' change counts and hover locks, and the Burn-in care row.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppearancePreset } from "@/lib/appearance-presets";
import { ThemeBasicsRows } from "@/components/studio/theme-basics";
import { THEME_CARDS } from "@/components/studio/theme-cards";
import { AdvancedHeader, FineTuneRow } from "@/components/studio/theme-fine-tune";
import { ThemeLookCard } from "@/components/studio/theme-look-card";
import type { PartText } from "@/components/studio/theme-pack-model";
import { BurnInRow } from "@/components/studio/theme-parts";

// The thumbnails draw real widgets; the card's text and buttons are what is tested here.
vi.mock("@/components/studio/look-thumb", () => ({ LookThumb: () => null }));

afterEach(cleanup);

const preset = { id: "current", name: "Desk" } as unknown as AppearancePreset;
const parts: PartText[] = [
  { id: "scenery", label: "Scenery", hint: "Art behind the widgets", value: "3 layers" },
  { id: "font", label: "Font", hint: "Its own", value: "Geist" },
];
const card = (over: Partial<ComponentProps<typeof ThemeLookCard>> = {}) =>
  render(<ThemeLookCard preview={preset} name="Desk" kindLine="Theme pack" changes={{ count: 2, what: "Colors · Corners" }} onChange={() => {}} brings={[]} {...over} />);

describe("the theme card", () => {
  it("says how many changes it has, with what changed on hover, and Change opens Browse", () => {
    const onChange = vi.fn();
    card({ onChange });
    const line = screen.getByText("2 changes");
    expect(line.closest("[title]")?.getAttribute("title")).toBe("Colors · Corners");
    expect(screen.getByText("Theme pack")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(onChange).toHaveBeenCalled();
  });

  it("says '1 change', and shows no count, Reset or Update when it matches the theme", () => {
    const { unmount } = card({ changes: { count: 1, what: "Colors" }, reset: { name: "Desk", onReset: () => {} } });
    expect(screen.getByText("1 change")).toBeTruthy();
    unmount();
    card({ changes: { count: 0, what: "" }, reset: { name: "Desk", onReset: () => {} }, update: { name: "Desk", text: "x", onUpdate: () => {} } });
    expect(screen.queryByText(/change/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Update/ })).toBeNull();
  });

  it("Reset (named for the theme) and Update <name> sit beside each other while it has changes", () => {
    const onReset = vi.fn();
    const onUpdate = vi.fn();
    card({ reset: { name: "Desk", onReset }, update: { name: "Desk", text: "Save 2 changes", onUpdate } });
    expect(screen.getByRole("button", { name: "Reset" }).getAttribute("title")).toBe("Reset to Desk");
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    fireEvent.click(screen.getByRole("button", { name: "Update Desk" }));
    expect(onReset).toHaveBeenCalled();
    expect(onUpdate).toHaveBeenCalled();
  });

  it("a page's note takes the kind line's place", () => {
    card({ note: "From Desk · Main follows it" });
    expect(screen.getByText("From Desk · Main follows it")).toBeTruthy();
    expect(screen.queryByText("Theme pack")).toBeNull();
    expect(screen.queryByText("2 changes")).toBeNull();
  });

  it("What this theme brings opens a read-only list of a pack's parts, and is absent for a plain theme", () => {
    const { unmount } = card({ brings: parts });
    const toggle = screen.getByRole("button", { name: /What this theme brings/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("list", { name: "What this theme brings" })).toBeNull();
    fireEvent.click(toggle);
    const list = screen.getByRole("list", { name: "What this theme brings" });
    expect([...list.querySelectorAll("li")].map((r) => r.textContent)).toEqual(["SceneryArt behind the widgets3 layers", "FontIts ownGeist"]);
    expect(list.querySelector("button, input, select")).toBeNull();
    unmount();
    card({ brings: [] });
    expect(screen.queryByRole("button", { name: /What this theme brings/ })).toBeNull();
  });
});

describe("Basics' Font and Background rows", () => {
  const rows = (over: Partial<ComponentProps<typeof ThemeBasicsRows>> = {}) =>
    render(
      <ThemeBasicsRows
        own
        screen="Desk"
        font="geist"
        fontLabel="Geist"
        fonts={[
          { value: "geist", label: "Geist" },
          { value: "inter", label: "Inter" },
        ]}
        onFont={() => {}}
        background="Solid #000000"
        onChangeBackground={() => {}}
        {...over}
      />
    );

  it("a screen picks its font from a list and opens the Background picker with Change", () => {
    const onFont = vi.fn();
    const onChangeBackground = vi.fn();
    rows({ onFont, onChangeBackground });
    fireEvent.change(screen.getByRole("combobox", { name: "Font" }), { target: { value: "inter" } });
    expect(onFont).toHaveBeenCalledWith("inter");
    expect(screen.getByText("Solid #000000")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Change background" }));
    expect(onChangeBackground).toHaveBeenCalled();
    expect(document.querySelector('[data-nav-section="font"]')).not.toBeNull();
  });

  it("a page shows its screen's font and cannot change the background", () => {
    rows({ own: false });
    expect(screen.queryByRole("combobox", { name: "Font" })).toBeNull();
    expect(screen.getByText(/from Desk/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Change background" }).hasAttribute("disabled")).toBe(true);
  });
});

describe("Advanced", () => {
  it("the header's legend carries the counts; at a page it is the follow / own switch", () => {
    const { unmount } = render(<AdvancedHeader heading="Advanced" from="Desk look" fromCount={6} setCount={2} />);
    expect(screen.getByText("Advanced")).toBeTruthy();
    expect(screen.getByText("From Desk look · 6")).toBeTruthy();
    expect(screen.getByText("Set here · 2")).toBeTruthy();
    unmount();
    const onToggle = vi.fn();
    render(<AdvancedHeader heading="Advanced" from="Desk" fromCount={8} setCount={0} follow={{ own: false, page: "Main", screen: "Desk", onToggle }} />);
    expect(screen.queryByText(/Set here/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Give Main its own theme" }));
    expect(onToggle).toHaveBeenCalled();
  });

  const row = (over: Partial<ComponentProps<typeof FineTuneRow>> = {}) =>
    render(
      <FineTuneRow
        card={THEME_CARDS[0]}
        chip={{ state: "custom", from: "screen", fromName: "Desk" }}
        summary="Zinc · accent from palette"
        open={false}
        onToggle={() => {}}
        keptOverride={false}
        overrides={0}
        changedCount={3}
        onReset={() => {}}
        {...over}
      >
        rows
      </FineTuneRow>
    );

  it("a row shows its change count, and its lock stays hidden until hover or focus unless it is on", () => {
    const { unmount } = row({ lock: { on: false, screen: "Desk", onToggle: () => {} } });
    expect(screen.getByText("3 changes")).toBeTruthy();
    const lock = screen.getByRole("button", { name: "Lock" });
    expect(lock.className).toContain("opacity-0");
    expect(lock.className).toContain("group-hover/row:opacity-100");
    expect(lock.className).toContain("focus-visible:opacity-100");
    unmount();
    row({ lock: { on: true, screen: "Desk", onToggle: () => {} }, changedCount: 1 });
    expect(screen.getByText("1 change")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Locked/ }).className).not.toContain("opacity-0");
  });

  it("Backspace on a changed row resets it, and a row that follows shows no count", () => {
    const onReset = vi.fn();
    const { container, unmount } = row({ onReset });
    fireEvent.keyDown(container.querySelector("section")!, { key: "Backspace" });
    expect(onReset).toHaveBeenCalled();
    unmount();
    row({ chip: { state: "theme", from: "screen", fromName: "Desk" } });
    expect(screen.queryByText(/change/)).toBeNull();
  });

  it("Burn-in care keeps 'Safe when static' as its subtitle and opens to the screen's protection with Change", () => {
    const onChangeProtection = vi.fn();
    render(<BurnInRow burnIn="Safe when static" needsCare={false} protection="Pixel shift off · idle dim off" onChangeProtection={onChangeProtection} />);
    expect(screen.getByText("Safe when static")).toBeTruthy();
    expect(screen.queryByText(/Pixel shift/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Burn-in care/ }));
    expect(screen.getByText("Pixel shift off · idle dim off")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Change burn-in care" }));
    expect(onChangeProtection).toHaveBeenCalled();
  });
});
