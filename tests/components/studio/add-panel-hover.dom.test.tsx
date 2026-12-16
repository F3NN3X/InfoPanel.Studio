// @vitest-environment happy-dom
// When the Add panel's details card opens: after a rest on a tile, at once for the keys and while one is open, and never for
// a tile the pointer has left. How long the rest really takes in a browser is tests/visual/one-editor/fixtures.spec.ts.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addCatalog } from "@/components/studio/add-catalog";
import { AddPanel } from "@/components/studio/add-panel";
import { loadWidgetPresets } from "@/components/studio/widget-presets";

// The card's live widget asks for its readings; none come.
class NoEvents {
  addEventListener() {}
  close() {}
}

const catalog = addCatalog(undefined, await loadWidgetPresets());

const show = () =>
  render(
    <AddPanel
      catalog={catalog}
      recent={[]}
      onClearTarget={() => {}}
      onAdd={() => {}}
      onRenamePreset={() => {}}
      onDeletePreset={() => {}}
      density="comfortable"
      previewOnHover
    />
  );

const tile = (i: number) => screen.getAllByTestId("add-tile")[i];
const name = (i: number) => tile(i).getAttribute("aria-label")!;
const card = () => screen.queryByTestId("add-preview");
/** Which tile's card is open. */
const cardName = () => card()?.querySelector(".text-lead")?.textContent;
const search = () => screen.getByRole("combobox");
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("EventSource", NoEvents);
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the Add panel's details card", () => {
  it("opens after 250 ms on a tile, not before", () => {
    show();
    fireEvent.mouseEnter(tile(0));
    wait(249);
    expect(card()).toBeNull();
    wait(1);
    expect(cardName()).toBe(name(0));
  });

  it("doesn't open for a tile the pointer left before then", () => {
    show();
    fireEvent.mouseEnter(tile(0));
    wait(249);
    fireEvent.mouseLeave(screen.getByRole("listbox"));
    wait(1000);
    expect(card()).toBeNull();
    expect(tile(0).getAttribute("aria-selected")).toBe("false");
  });

  it("opens only for the last tile of several, after a rest on that one", () => {
    show();
    fireEvent.mouseEnter(tile(0));
    wait(200);
    fireEvent.mouseEnter(tile(1));
    wait(200);
    fireEvent.mouseEnter(tile(2));
    wait(249);
    expect(card()).toBeNull();
    wait(1);
    expect(cardName()).toBe(name(2));
    wait(1000);
    expect(cardName()).toBe(name(2));
  });

  it("moves to another tile at once while it is open, and closes 120 ms after the pointer leaves", () => {
    show();
    fireEvent.mouseEnter(tile(0));
    wait(250);
    fireEvent.mouseEnter(tile(1));
    expect(cardName()).toBe(name(1));
    fireEvent.mouseLeave(screen.getByRole("listbox"));
    wait(119);
    expect(cardName()).toBe(name(1));
    wait(1);
    expect(card()).toBeNull();
  });

  it("closes on Escape, and stays closed", () => {
    show();
    fireEvent.mouseEnter(tile(0));
    wait(250);
    fireEvent.keyDown(search(), { key: "Escape" });
    expect(card()).toBeNull();
    wait(1000);
    expect(card()).toBeNull();
  });

  it("doesn't open on focus alone; an arrow key opens it at once, in place of a tile still waiting", () => {
    show();
    act(() => search().focus());
    wait(1000);
    expect(card()).toBeNull();
    fireEvent.mouseEnter(tile(2));
    wait(100);
    fireEvent.keyDown(search(), { key: "ArrowDown" });
    expect(cardName()).toBe(name(3));
    wait(1000);
    expect(cardName()).toBe(name(3));
  });

  it("leaves no timer behind when the panel goes while one waits", () => {
    const { unmount } = show();
    const before = vi.getTimerCount();
    fireEvent.mouseEnter(tile(0));
    expect(vi.getTimerCount()).toBe(before + 1);
    unmount();
    expect(vi.getTimerCount()).toBeLessThanOrEqual(before);
    wait(1000);
    expect(card()).toBeNull();
  });
});
