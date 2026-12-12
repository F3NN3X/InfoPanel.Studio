// @vitest-environment happy-dom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FitNum } from "@/widgets/core/views";

// The theme audit found a 2x2 Fans' and a 1x1 Network's figure 2 to 7 px past the card under Anime and Holo: their figures are wider than
// the 0.62 em the size was estimated with. A figure is now measured and shrunk by what it runs over.
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const sized = (natural: (fontPx: number) => number, room: number) => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(room);
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
    return natural(Number.parseFloat(this.style.fontSize) || 16);
  });
};

describe("a figure that fits its width", () => {
  it("is shrunk by what it runs over, and keeps the size it was given when it fits", () => {
    // 4.5 em wide: at 40 px it needs 180 px of the 150 there are
    sized((px) => px * 4.5, 150);
    const { getByText } = render(<FitNum style={{ fontSize: 40 }}>1840 RPM</FitNum>);
    const size = Number.parseFloat(getByText("1840 RPM").style.fontSize);
    expect(size).toBeLessThan(40);
    expect(size * 4.5).toBeLessThanOrEqual(150);
    cleanup();
    sized((px) => px * 3, 150);
    expect(render(<FitNum style={{ fontSize: 40 }}>840</FitNum>).getByText("840").style.fontSize).toBe("40px");
  });
});

describe("a figure that cannot fit", () => {
  it("stops shrinking at 10 px (the rest is clipped with an ellipsis by its card), and does not loop", () => {
    sized((px) => px * 10, 30);
    expect(render(<FitNum style={{ fontSize: 40 }}>1840 RPM</FitNum>).getByText("1840 RPM").style.fontSize).toBe("10px");
  });
});

describe("a list that keeps the rows that end inside it", () => {
  it("drops a row that would run past its bottom (Departures under TUI drew a third 60 px row in 172 px)", async () => {
    const { FitList } = await import("@/widgets/core/views");
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("fit-under-test") ? 172 : 60;
    });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const i = this.dataset.row === undefined ? -1 : Number(this.dataset.row);
      const bottom = i < 0 ? 0 : 60 * (i + 1);
      return { top: 0, bottom, left: 0, right: 0, width: 0, height: bottom, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    const rows = [0, 1, 2].map((i) => (
      <div key={i} data-row={i}>
        row {i}
      </div>
    ));
    const { container } = render(<FitList className="fit-under-test">{rows}</FitList>);
    expect(container.querySelectorAll("[data-row]")).toHaveLength(2);
  });
});
