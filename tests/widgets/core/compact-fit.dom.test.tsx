// @vitest-environment happy-dom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { skinContext } from "@/widgets/core/look";
import { SkinCtx } from "@/widgets/core/theme";
import type { Compact } from "@/widgets/core/types";
import { CompactView, compactFitKey } from "@/widgets/core/views";

// CompactView's measured path: a wide 2-row card whose stack runs past it sets the word unit beside the value. happy-dom lays nothing
// out, so the card's overflow is stubbed on the element's scrollHeight / clientHeight.
let overflow = false;
let reads = 0;
const stub = () => {
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(() => {
    reads++;
    return overflow ? 90 : 67;
  });
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => 67);
};
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  overflow = false;
  reads = 0;
});

const friends = (value: number): Compact => ({ label: "Friends", value, unit: "online", sub: "4 in-game", icon: "group", kind: "value" });
const view = (c: Compact, w: number) => (
  <SkinCtx.Provider value={skinContext("default")}>
    <CompactView c={c} shape="strip" w={w} h={87} />
  </SkinCtx.Provider>
);
const stackOf = (el: HTMLElement) => el.querySelector('[data-part="num"]')!.parentElement!;

describe("CompactView's measured unit", () => {
  it("keeps the stack where the card fits, and sets the unit beside the value where it runs past", () => {
    stub();
    const fits = render(view(friends(8), 315));
    expect(stackOf(fits.container).className).toContain("flex-col");
    expect(stackOf(fits.container).className).not.toContain("grid");
    cleanup();
    overflow = true;
    const spills = render(view(friends(8), 315));
    expect(stackOf(spills.container).className).toContain("grid-cols-[minmax(0,auto)_minmax(0,1fr)]");
  });

  it("flips without remounting the value, and measures per size, not per reading", () => {
    stub();
    const { container, rerender } = render(view(friends(8), 315));
    const num = container.querySelector('[data-part="num"]');
    overflow = true;
    rerender(view(friends(8), 316));
    expect(stackOf(container).className).toContain("grid-cols-[minmax(0,auto)_minmax(0,1fr)]");
    expect(container.querySelector('[data-part="num"]')).toBe(num);
    const before = reads;
    rerender(view(friends(9), 316));
    rerender(view(friends(7), 316));
    expect(reads).toBe(before);
    expect(container.querySelector('[data-part="num"]')).toBe(num);
    expect(stackOf(container).className).toContain("grid-cols-[minmax(0,auto)_minmax(0,1fr)]");
  });

  it("measures again when a reading changes the figure's length (a long figure drawn small turning short), not on one of the same length", () => {
    stub();
    const long = (v: string): Compact => ({ ...friends(0), value: v });
    const { container, rerender } = render(view(long("1,234,567,890"), 315));
    expect(stackOf(container).className).toContain("flex-col");
    const before = reads;
    rerender(view(long("1,234,567,891"), 315));
    expect(reads).toBe(before);
    overflow = true;
    rerender(view(long("8"), 315));
    expect(reads).toBeGreaterThan(before);
    expect(stackOf(container).className).toContain("grid-cols-[minmax(0,auto)_minmax(0,1fr)]");
    expect(container.querySelector("[data-spill-unit]")?.textContent).toBe("online");
  });
});

describe("compactFitKey", () => {
  it("keeps the key for a reading of the same length and changes it for a short or long figure", () => {
    const key = (len: number) => compactFitKey("strip", 315, 87, true, true, len);
    expect(key(2)).toBe(key(2));
    expect(key(1)).not.toBe(key(13));
    expect(key(2)).not.toBe(key(5));
    expect(compactFitKey("strip", 315, 87, true, false, 2)).not.toBe(key(2));
    expect(compactFitKey("tile", 315, 87, true, true, 2)).not.toBe(key(2));
  });
});
