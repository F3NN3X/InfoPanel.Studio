// @vitest-environment happy-dom
// The page tabs at 12+ pages: edge fades, the page on the canvas scrolled into view, roving arrow keys, the kiosk icon and the amber dot.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FADE_PX, PageTabs, scrollDelta, scrollEdges } from "@/components/studio/page-tabs";
import type { ProfilePage } from "@/lib/layout";

const pages = Array.from({ length: 14 }, (_, i) => ({ id: `p${i}`, name: `Page ${i + 1}`, placements: [] })) as unknown as ProfilePage[];
const noop = vi.fn();
const tabs = (props: Partial<Parameters<typeof PageTabs>[0]> = {}) => (
  <PageTabs
    inBar
    leftOpen
    onToggleLeft={noop}
    pages={pages}
    current="p0"
    onSelect={noop}
    onAdd={noop}
    onRename={noop}
    onMove={noop}
    onDuplicate={noop}
    onDelete={noop}
    onIcon={noop}
    onPageSettings={noop}
    renamingId={null}
    onRenamingChange={noop}
    deletingId={null}
    onDeletingChange={noop}
    {...props}
  />
);

describe("scrollEdges", () => {
  it("fades the end the tabs run past, and the start once scrolled", () => {
    expect(scrollEdges(0, 300, 900)).toEqual({ start: false, end: true });
    expect(scrollEdges(200, 300, 900)).toEqual({ start: true, end: true });
    expect(scrollEdges(600, 300, 900)).toEqual({ start: true, end: false });
    expect(scrollEdges(0, 300, 300)).toEqual({ start: false, end: false });
    // a fractional scroll position is not a hidden tab
    expect(scrollEdges(0.4, 300, 300.6)).toEqual({ start: false, end: false });
  });
});

describe("scrollDelta", () => {
  const row = { left: 100, right: 400 };
  it("is 0 for a tab in view, clear of the fades", () => {
    expect(scrollDelta(row, { left: 150, right: 250 })).toBe(0);
  });
  it("scrolls a tab hidden at the end into view, past the fade", () => {
    expect(scrollDelta(row, { left: 380, right: 480 })).toBe(480 - 400 + FADE_PX);
  });
  it("scrolls a tab hidden at the start into view, past the fade", () => {
    expect(scrollDelta(row, { left: 40, right: 140 })).toBe(40 - 100 - FADE_PX);
  });
});

describe("the page tabs row", () => {
  it("fades its ends when the tabs overflow, as the row is scrolled", () => {
    render(tabs());
    const list = screen.getByRole("tablist", { name: "Pages" });
    expect(screen.queryByTestId("tabs-fade-start")).toBeNull();
    Object.defineProperty(list, "clientWidth", { configurable: true, value: 300 });
    Object.defineProperty(list, "scrollWidth", { configurable: true, value: 1200 });
    fireEvent.scroll(list);
    expect(screen.queryByTestId("tabs-fade-start")).toBeNull();
    expect(screen.getByTestId("tabs-fade-end")).toBeTruthy();
    list.scrollLeft = 400;
    fireEvent.scroll(list);
    expect(screen.getByTestId("tabs-fade-start")).toBeTruthy();
    list.scrollLeft = 900;
    fireEvent.scroll(list);
    expect(screen.queryByTestId("tabs-fade-end")).toBeNull();
  });

  it("scrolls the page on the canvas into view when it changes", () => {
    const { rerender } = render(tabs());
    const list = screen.getByRole("tablist", { name: "Pages" });
    const scrollBy = vi.fn();
    list.scrollBy = scrollBy;
    list.getBoundingClientRect = () => ({ left: 0, right: 300, top: 0, bottom: 28, width: 300, height: 28, x: 0, y: 0, toJSON: () => ({}) });
    const far = screen.getByRole("tab", { name: /Page 12/ });
    far.getBoundingClientRect = () => ({ left: 900, right: 1000, top: 0, bottom: 28, width: 100, height: 28, x: 900, y: 0, toJSON: () => ({}) });
    act(() => rerender(tabs({ current: "p11" })));
    expect(scrollBy).toHaveBeenCalledWith(expect.objectContaining({ left: 1000 - 300 + FADE_PX }));
  });

  it("moves between tabs with the arrow keys, wrapping at the ends", () => {
    const onSelect = vi.fn();
    render(tabs({ onSelect }));
    const first = screen.getByRole("tab", { name: /Page 1$/ });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(onSelect).toHaveBeenLastCalledWith("p1");
    fireEvent.keyDown(first, { key: "ArrowLeft" });
    expect(onSelect).toHaveBeenLastCalledWith("p13");
  });

  it("marks the page the kiosks show with a screen icon that says where, and a pinned-over page with an amber dot", () => {
    render(tabs({ kioskPage: "p2", kioskLabel: "Shown on Panel 1", warned: new Set(["p3"]) }));
    expect(screen.getByLabelText("Shown on Panel 1")).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Page 3/ }).querySelector('[aria-label="Shown on Panel 1"]')).not.toBeNull();
    const dot = screen.getByRole("img", { name: /pinned in place covers a widget/ });
    expect(screen.getByRole("tab", { name: /Page 4/ }).contains(dot)).toBe(true);
  });
});
