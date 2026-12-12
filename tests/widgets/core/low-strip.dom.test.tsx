// @vitest-environment happy-dom
// A tui card in a low strip (one grid row, under 56 px) draws one line: its title (the box-legend one and the plain tui one) is kept
// for the accessible name only, the compact view's own label shows instead, and the top padding is the low strip's.
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Widget } from "@/widgets/core/Widget";

// happy-dom lays nothing out: every observed element reports this size, once, as it is observed.
const stubBox = (w: number, h: number) =>
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private cb: ResizeObserverCallback) {}
      observe(el: Element) {
        this.cb([{ target: el, borderBoxSize: [{ inlineSize: w, blockSize: h }], contentRect: { width: w, height: h } } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
      unobserve() {}
      disconnect() {}
    },
  );
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const drawn = (skin: string, w: number, h: number, t3?: Record<string, string | number>, o: { noCompact?: boolean; compactView?: "off" } = {}) => {
  stubBox(w, h);
  const compact = () => ({ label: "CPU", value: "57%" });
  const view = render(<Widget size="xs" title="CPU" icon="memory" skin={skin as never} t3={t3} compact={o.noCompact ? undefined : compact} compactView={o.compactView} />);
  return view.container;
};
const visibleTitle = (c: HTMLElement) => [...c.querySelectorAll('[data-part="header"]')].filter((e) => !e.classList.contains("sr-only"));

describe.each([
  ["plain tui", "tui", undefined],
  ["box-legend", "tui", { "header-style": "box-legend" }],
] as const)("a %s card in a low strip", (_name, skin, t3) => {
  it("keeps the title for the accessible name, not drawn, and the compact label shows", () => {
    const c = drawn(skin, 315, 42, t3 as Record<string, string | number> | undefined);
    const sr = c.querySelector('header.sr-only[data-part="header"]');
    expect(sr?.textContent).toBe("CPU");
    expect(visibleTitle(c)).toEqual([]);
    expect(c.querySelector('[data-part="card"]')?.textContent).toContain("CPU");
    expect(c.querySelectorAll('[data-wp-view="compact"]').length).toBe(1);
  });

  it("keeps its title where no compact view draws the label: no compact prop, or compactView off", () => {
    for (const o of [{ noCompact: true }, { compactView: "off" as const }]) {
      const c = drawn(skin, 315, 42, t3 as Record<string, string | number> | undefined, o);
      expect(c.querySelector("header.sr-only")).toBeNull();
      expect(visibleTitle(c).length).toBe(1);
      expect(c.querySelector('[data-wp-view="compact"]')).toBeNull();
      cleanup();
    }
  });

  it("hides the title of a narrow 100x42 tile too, the compact label shown in its place", () => {
    const c = drawn(skin, 100, 42, t3 as Record<string, string | number> | undefined);
    expect(c.querySelector('header.sr-only[data-part="header"]')?.textContent).toBe("CPU");
    expect(visibleTitle(c)).toEqual([]);
    expect(c.querySelectorAll('[data-wp-view="compact"]').length).toBe(1);
  });

  it("draws the title on the border again in a taller strip, where the label is the title's", () => {
    const c = drawn(skin, 315, 100, t3 as Record<string, string | number> | undefined);
    expect(c.querySelector("header.sr-only")).toBeNull();
    expect(c.querySelector('[data-part="header"]')).not.toBeNull();
    expect(c.querySelector('[data-part="legend"]') !== null).toBe(!!t3);
  });
});
