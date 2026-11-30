// @vitest-environment happy-dom
// The strip under Theme's preview: a click previews, Enter on the previewed card applies, the arrows walk the cards, the
// star favourites without previewing.
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { lookPreset } from "@/components/studio/look-gallery-model";
import { gridColumns, ThemeStrip } from "@/components/studio/theme-strip";
import type { StripItem } from "@/components/studio/theme-strip-model";

// The thumbnails draw real widgets; the strip's behaviour is what is tested here.
vi.mock("@/components/studio/look-thumb", () => ({ LookThumb: () => null }));

const item = (id: string, pack = false): StripItem => ({ id, name: id.toUpperCase(), preset: lookPreset({ id, name: id, description: "" }), look: true, pack });

function mount(over: Partial<React.ComponentProps<typeof ThemeStrip>> = {}) {
  const calls = { preview: vi.fn(), apply: vi.fn(), hover: vi.fn(), favourite: vi.fn(), visible: vi.fn(), all: vi.fn() };
  render(
    <ThemeStrip
      items={[item("hud", true), item("classic"), item("paper")]}
      appliedId="classic"
      favourites={["paper"]}
      onFavourite={calls.favourite}
      onPreview={calls.preview}
      onApply={calls.apply}
      onHover={calls.hover}
      onVisible={calls.visible}
      allCount={27}
      onAll={calls.all}
      {...over}
    />
  );
  return calls;
}

describe("ThemeStrip", () => {
  it("marks the applied theme and the favourites, tells the preview its order, and ends with Browse all", () => {
    const calls = mount();
    expect(screen.getByRole("button", { name: "CLASSIC, applied" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Favourite PAPER" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Favourite HUD" }).getAttribute("aria-pressed")).toBe("false");
    expect(calls.visible).toHaveBeenLastCalledWith(["hud", "classic", "paper"]);
    fireEvent.click(screen.getByRole("button", { name: "Browse all 27" }));
    expect(calls.all).toHaveBeenCalledOnce();
  });

  it("a click previews; Enter on the previewed card applies it; Enter on another one only previews", () => {
    const calls = mount({ previewId: "hud" });
    fireEvent.click(screen.getByRole("button", { name: /^PAPER/ }));
    expect(calls.preview).toHaveBeenCalledWith(expect.objectContaining({ id: "paper" }));
    fireEvent.keyDown(screen.getByRole("button", { name: /^PAPER/ }), { key: "Enter" });
    expect(calls.apply).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("button", { name: /^HUD/ }), { key: "Enter" });
    expect(calls.apply).toHaveBeenCalledWith(expect.objectContaining({ id: "hud" }));
  });

  it("the arrows move focus along the cards (and step the preview while one is shown)", () => {
    const calls = mount();
    const first = screen.getByRole("button", { name: /^HUD/ });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /^CLASSIC/ }));
    expect(calls.preview).not.toHaveBeenCalled();
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(first);
  });

  it("the arrows preview the card they reach while one is previewed", () => {
    const calls = mount({ previewId: "hud" });
    const first = screen.getByRole("button", { name: /^HUD/ });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(calls.preview).toHaveBeenCalledWith(expect.objectContaining({ id: "classic" }));
  });

  it("puts the favourites in a section of their own above the rest, and has no sections without any", () => {
    mount();
    const favs = screen.getByRole("region", { name: "Favourites" });
    expect([...favs.querySelectorAll("[data-look-card]")].map((e) => e.getAttribute("data-look-card"))).toEqual(["paper"]);
    const more = screen.getByRole("region", { name: "More themes" });
    expect([...more.querySelectorAll("[data-look-card]")].map((e) => e.getAttribute("data-look-card"))).toEqual(["hud", "classic"]);
  });

  it("fits as many columns of at least a compact card as the width holds, and grows the cards to fill the row", () => {
    expect(gridColumns(0)).toEqual({ cols: 1, card: 148 });
    expect(gridColumns(148 * 3 + 24)).toEqual({ cols: 3, card: 148 });
    expect(gridColumns(930)).toEqual({ cols: 5, card: 176 });
  });

  it("has one grid and no headings when nothing is a favourite", () => {
    mount({ favourites: [] });
    expect(screen.queryByRole("region", { name: "Favourites" })).toBeNull();
    expect(screen.queryByText("More themes")).toBeNull();
  });

  it("the star favourites the theme and does not preview it", () => {
    const calls = mount();
    fireEvent.click(screen.getByRole("button", { name: "Favourite HUD" }));
    expect(calls.favourite).toHaveBeenCalledWith("hud");
    expect(calls.preview).not.toHaveBeenCalled();
  });

  it("only one card is a tab stop: the previewed one, else the applied one", () => {
    mount();
    const stops = screen.getAllByRole("button").filter((b) => b.hasAttribute("data-look-card") && b.getAttribute("tabindex") === "0");
    expect(stops.map((b) => b.getAttribute("data-look-card"))).toEqual(["classic"]);
  });
});
