// @vitest-environment happy-dom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PriorityRow, type PriorityRowItem } from "@/widgets/core/PriorityRow";

// happy-dom lays nothing out: the row's width is stubbed (`box.rowW`, and whether it is laid out at all), and each item's by its data-w
// (the row's parent reads 1000 wide).
const box = { rowW: 0, laid: true };
const rect = (width: number) => ({ width, height: 0, top: 0, left: 0, right: width, bottom: 0, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
const itemW = (el: HTMLElement) => Number(el.querySelector("[data-w]")?.getAttribute("data-w") ?? 0);
const stub = (rowW: number, laid = true) => {
  box.rowW = rowW;
  box.laid = laid;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return rect(this.hasAttribute("data-ip-item") ? itemW(this) : this.hasAttribute("data-parent") ? 1000 : box.rowW);
  });
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockImplementation(() => (box.laid ? [rect(box.rowW)] : []) as unknown as DOMRectList);
};
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  observers.length = 0;
});

const item = (key: string, w: number, priority: number, alert = false): PriorityRowItem => ({
  key,
  node: <b data-w={w}>{key}</b>,
  priority,
  alert,
  label: `${key} label`,
});
const shownKeys = (c: HTMLElement) => [...c.firstElementChild!.children].filter((e) => !e.hasAttribute("aria-hidden") && !e.classList.contains("sr-only")).map((e) => e.textContent);
const droppedKeys = (c: HTMLElement) => [...c.firstElementChild!.children].filter((e) => e.hasAttribute("data-qa-measure")).map((e) => e.textContent);

// every ResizeObserver the row makes, so a test can fire its callback and see it disconnect
const observers: { cb: () => void; observed: Element[]; disconnected: boolean }[] = [];
const stubObserver = () =>
  vi.stubGlobal(
    "ResizeObserver",
    class {
      rec = { cb: () => undefined as void, observed: [] as Element[], disconnected: false };
      constructor(cb: () => void) {
        this.rec.cb = cb;
        observers.push(this.rec);
      }
      observe(el: Element) {
        this.rec.observed.push(el);
      }
      unobserve() {}
      disconnect() {
        this.rec.disconnected = true;
      }
    },
  );

// an item that counts its own renders: each pass of the row renders it once
const renders = { n: 0 };
const Counted = () => {
  renders.n++;
  return <b data-w={50}>a</b>;
};

describe("PriorityRow", () => {
  it("shows every item that fits and names nothing", () => {
    stub(200);
    const { container } = render(<PriorityRow items={[item("cpu", 50, 1), item("gpu", 50, 2), item("fan", 50, 3)]} gap={5} />);
    expect(shownKeys(container)).toEqual(["cpu", "gpu", "fan"]);
    expect(container.firstElementChild!.getAttribute("title")).toBeNull();
  });

  it("drops the lowest priority on one line and lists it in the title, and announces it once after the kept items", () => {
    stub(110);
    const { container } = render(<PriorityRow items={[item("cpu", 50, 1), item("gpu", 50, 3), item("fan", 50, 2)]} gap={4} />);
    expect(shownKeys(container)).toEqual(["gpu", "fan"]);
    const row = container.firstElementChild!;
    expect(row.getAttribute("title")).toBe("gpu label, fan label; not shown: cpu label");
    // the kept items are read as content, not repeated in a label; only what is left out is added, once
    expect(row.hasAttribute("aria-label")).toBe(false);
    expect(row.querySelectorAll(".sr-only")).toHaveLength(1);
    expect(row.querySelector(".sr-only")!.textContent).toBe("not shown: cpu label");
  });

  it("reads room and items in the row's own px under a CSS transform, so the gap and padding match (a scaled preview keeps what the 1:1 panel keeps)", () => {
    // laid out 104 wide, drawn at half: the rects read half, the gap (4) stays 4
    stub(52);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(104);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return rect(this.hasAttribute("data-ip-item") ? itemW(this) / 2 : 52);
    });
    const { container } = render(<PriorityRow items={[item("cpu", 50, 1), item("gpu", 50, 2)]} gap={4} />);
    expect(shownKeys(container)).toEqual(["cpu", "gpu"]);
  });

  it("reads a sub-pixel 1:1 row as unscaled (offsetWidth rounds up to 104, the row is 103.6)", () => {
    stub(103.6);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(104);
    const { container } = render(<PriorityRow items={[item("cpu", 48, 1), item("gpu", 48, 2)]} gap={8} />);
    // 104 of items in 103.6 of room: scale 0.996 would stretch the room to 104 and keep both
    expect(shownKeys(container)).toEqual(["gpu"]);
  });

  it("takes an offsetWidth of 0 as unscaled", () => {
    stub(100);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(0);
    const { container } = render(<PriorityRow items={[item("cpu", 40, 1), item("gpu", 40, 2)]} gap={8} />);
    expect(shownKeys(container)).toEqual(["cpu", "gpu"]);
  });

  it("leaves a CSS zoom out of the scale (a zoomed zone reads as it did before the transform fix)", () => {
    stub(160);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(100);
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((el: Element) => ({ ...real(el), zoom: el.hasAttribute("data-zoom") ? "1.6" : "1", getPropertyValue: () => "" }) as unknown as CSSStyleDeclaration);
    const { container } = render(
      <div data-zoom="">
        <PriorityRow items={[item("cpu", 75, 1), item("gpu", 75, 2)]} gap={8} />
      </div>,
    );
    // 158 of items in 160 of room: dividing the 1.6 out would leave 100
    expect(shownKeys(container.firstElementChild as HTMLElement)).toEqual(["cpu", "gpu"]);
  });

  it("scales a shared parent by its own transform, not the row's", () => {
    stub(200);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute("data-parent") ? 1000 : 200;
    });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return rect(this.hasAttribute("data-ip-item") ? itemW(this) : this.hasAttribute("data-parent") ? 500 : 200);
    });
    const { container } = render(
      <div data-parent="">
        <PriorityRow share={0.25} items={[item("a", 100, 3), item("b", 100, 2), item("c", 100, 1)]} gap={8} />
      </div>,
    );
    // the parent is drawn at half: 1000 of room, a quarter of it is 250 (two fit, 208), not 125
    const row = container.querySelector("[data-parent]")!.firstElementChild as HTMLElement;
    expect([...row.children].filter((e) => !e.hasAttribute("data-qa-measure") && !e.classList.contains("sr-only")).map((e) => e.textContent)).toEqual(["a", "b"]);
  });

  it("never drops an alert, which truncates when alone too wide", () => {
    stub(60);
    const { container } = render(<PriorityRow items={[item("temp", 90, 0, true), item("cpu", 20, 9)]} gap={4} />);
    expect(shownKeys(container)).toEqual(["temp"]);
    expect(container.firstElementChild!.firstElementChild!.className).toContain("truncate");
  });

  it("renders every item once: a dropped one stays mounted, out of the flow, so it is still measured", () => {
    stub(110);
    const tagged = (key: string, w: number, priority: number): PriorityRowItem => ({ key, node: <b data-w={w} data-ip-key={key}>{key}</b>, priority, label: `${key} label` });
    const { container } = render(<PriorityRow items={[tagged("cpu", 50, 1), tagged("gpu", 50, 3), tagged("fan", 50, 2)]} gap={4} />);
    expect(shownKeys(container)).toEqual(["gpu", "fan"]);
    expect(droppedKeys(container)).toEqual(["cpu"]);
    for (const k of ["cpu", "gpu", "fan"]) expect(container.querySelectorAll(`[data-ip-key="${k}"]`)).toHaveLength(1);
    expect(container.querySelectorAll("[data-ip-item]")).toHaveLength(3);
    const gone = container.querySelector("[data-qa-measure]")!;
    expect(gone.getAttribute("aria-hidden")).toBe("true");
    expect(gone.className).toContain("invisible");
    expect(gone.className).toContain("absolute");
  });

  it("marks only a dropped item aria-hidden, invisible and out of the probe", () => {
    stub(60);
    const withButton: PriorityRowItem = { key: "b", node: <button data-w={50}>press</button>, priority: 1, label: "b label" };
    const { container } = render(<PriorityRow items={[withButton]} gap={4} />);
    expect(container.querySelector("[data-qa-measure]")).toBeNull();
    expect(container.querySelector("[aria-hidden]")).toBeNull();
  });

  it("clips the row across, not down (an item taller than it is the probe's to report)", () => {
    stub(100);
    const { container } = render(<PriorityRow items={[item("a", 10, 1)]} />);
    expect(container.firstElementChild!.className).toContain("overflow-x-clip");
  });

  it("measures the content width: the row's padding is not room for items", () => {
    stub(100);
    vi.spyOn(window, "getComputedStyle").mockReturnValue({ getPropertyValue: (p: string) => (p.startsWith("padding") ? "10px" : "") } as unknown as CSSStyleDeclaration);
    const { container } = render(<PriorityRow items={[item("a", 50, 2), item("b", 50, 1)]} gap={4} className="px-2.5" />);
    // 100 - 20 = 80 of content: both (104 with the gap) do not fit
    expect(shownKeys(container)).toEqual(["a"]);
  });

  it("takes a row that is not laid out as not measured: everything shows and nothing is announced as dropped", () => {
    stub(0, false);
    const { container } = render(<PriorityRow items={[item("cpu", 50, 1), item("gpu", 50, 2)]} gap={4} />);
    expect(shownKeys(container)).toEqual(["cpu", "gpu"]);
    expect(droppedKeys(container)).toEqual([]);
    expect(container.querySelector(".sr-only")).toBeNull();
    expect(container.firstElementChild!.hasAttribute("title")).toBe(false);
  });

  it("takes a row laid out at 0 wide as a row with no room: only its alerts stay, cut", () => {
    stub(0);
    const { container } = render(<PriorityRow items={[item("temp", 50, 0, true), item("cpu", 50, 1), item("gpu", 50, 2)]} gap={4} />);
    expect(shownKeys(container)).toEqual(["temp"]);
    expect(droppedKeys(container)).toEqual(["cpu", "gpu"]);
    expect(container.firstElementChild!.firstElementChild!.className).toContain("truncate");
  });

  it("fits the row's exact width, not an integer one", () => {
    stub(100.4);
    const { container } = render(<PriorityRow items={[item("a", 100.3, 1)]} />);
    expect(shownKeys(container)).toEqual(["a"]);
    cleanup();
    stub(100.6);
    const { container: wide } = render(<PriorityRow items={[item("a", 100.9, 1)]} />);
    expect(shownKeys(wide)).toEqual([]);
  });

  it("drops an item holding a button out of sight and out of the tab order (invisible, aria-hidden)", () => {
    stub(60);
    const press: PriorityRowItem = { key: "b", node: <button data-w={50}>press</button>, priority: 1, label: "b label" };
    const { container } = render(<PriorityRow items={[item("a", 50, 2), press]} gap={4} />);
    const span = container.querySelector("button")!.parentElement!;
    expect(span.hasAttribute("data-qa-measure")).toBe(true);
    expect(span.className).toContain("invisible");
    expect(span.getAttribute("aria-hidden")).toBe("true");
  });

  it("fits a share of its parent, not its own width, and says so in its max width", () => {
    stub(5);
    const { container } = render(
      <div data-parent="">
        <PriorityRow share={0.25} items={[item("a", 100, 3), item("b", 100, 2), item("c", 100, 1)]} gap={8} />
      </div>,
    );
    // 250 of the parent's 1000: two (208) fit, three (316) do not
    const row = container.querySelector("[data-parent]")!.firstElementChild as HTMLElement;
    expect([...row.children].filter((e) => !e.hasAttribute("data-qa-measure") && !e.classList.contains("sr-only")).map((e) => e.textContent)).toEqual(["a", "b"]);
    expect(row.style.maxWidth).toBe("25%");
    expect(row.className).toContain("flex-none");
  });

  it("re-measures when a ResizeObserver reports, and watches the row and every item", () => {
    stubObserver();
    stub(200);
    const { container } = render(<PriorityRow items={[item("cpu", 50, 1), item("gpu", 50, 2)]} gap={4} />);
    expect(shownKeys(container)).toEqual(["cpu", "gpu"]);
    expect(observers.at(-1)!.observed).toEqual([container.firstElementChild, ...container.querySelectorAll("[data-ip-item]")]);
    box.rowW = 60;
    act(() => observers.at(-1)!.cb());
    expect(shownKeys(container)).toEqual(["gpu"]);
  });

  it("keeps a truncated alert truncated when the observer reports again (its own width is not what it measures)", () => {
    stubObserver();
    stub(60);
    // a truncated item is as wide as the row: it must not be taken for the item's width
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return rect(this.hasAttribute("data-ip-cut") ? 60 : this.hasAttribute("data-ip-item") ? itemW(this) : box.rowW);
    });
    const { container } = render(<PriorityRow items={[item("temp", 90, 0, true)]} gap={4} />);
    const cut = () => container.querySelector("[data-ip-item]")!.className;
    expect(cut()).toContain("truncate");
    for (let i = 0; i < 3; i++) act(() => observers.at(-1)!.cb());
    expect(cut()).toContain("truncate");
  });

  it("does not read the layout on a re-render of the same items, only when an observer reports or the items change", () => {
    stubObserver();
    stub(200);
    const read = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect");
    const { rerender } = render(<PriorityRow items={[item("a", 50, 1)]} />);
    const after = read.mock.calls.length;
    rerender(<PriorityRow items={[item("a", 50, 1)]} />);
    expect(read.mock.calls.length).toBe(after);
    act(() => observers.at(-1)!.cb());
    expect(read.mock.calls.length).toBeGreaterThan(after);
  });

  it("disconnects its observer on unmount", () => {
    stubObserver();
    stub(100);
    const { unmount } = render(<PriorityRow items={[item("a", 10, 1)]} />);
    expect(observers.every((o) => !o.disconnected)).toBe(true);
    unmount();
    expect(observers.length).toBeGreaterThan(0);
    expect(observers.every((o) => o.disconnected)).toBe(true);
  });

  it("re-measures a changed item list", () => {
    stub(110);
    const { container, rerender } = render(<PriorityRow items={[item("cpu", 50, 1), item("gpu", 50, 2)]} gap={4} />);
    expect(shownKeys(container)).toEqual(["cpu", "gpu"]);
    rerender(<PriorityRow items={[item("cpu", 50, 1), item("gpu", 50, 2), item("fan", 50, 3)]} gap={4} />);
    expect(shownKeys(container)).toEqual(["gpu", "fan"]);
    expect(container.firstElementChild!.getAttribute("title")).toBe("gpu label, fan label; not shown: cpu label");
    rerender(<PriorityRow items={[item("cpu", 50, 1)]} gap={4} />);
    expect(shownKeys(container)).toEqual(["cpu"]);
    expect(container.firstElementChild!.hasAttribute("title")).toBe(false);
  });

  it("costs a kept item's label change no extra render pass (its own observer carries a width change)", () => {
    stubObserver();
    stub(200);
    const counted = (label: string): PriorityRowItem => ({ key: "a", node: <Counted />, priority: 1, label });
    const { rerender } = render(<PriorityRow items={[counted("a 1 %")]} />);
    const before = renders.n;
    rerender(<PriorityRow items={[counted("a 2 %")]} />);
    expect(renders.n - before).toBe(1);
    // and it did not rebuild its observer for it
    expect(observers).toHaveLength(1);
  });

  it("re-probes a cut item when its own text changes", () => {
    stub(60);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return rect(this.hasAttribute("data-ip-cut") ? 60 : this.hasAttribute("data-ip-item") ? itemW(this) : box.rowW);
    });
    const alert = (w: number, label: string): PriorityRowItem => ({ key: "t", node: <b data-w={w}>t</b>, priority: 0, alert: true, label });
    const { container, rerender } = render(<PriorityRow items={[alert(90, "12:34")]} />);
    const cut = () => container.querySelector("[data-ip-item]")!.className;
    expect(cut()).toContain("truncate");
    // the text got shorter: the probe reads its own width again, and it fits
    rerender(<PriorityRow items={[alert(40, "12:3")]} />);
    expect(cut()).not.toContain("truncate");
  });

  it("re-probes on a row resize while an item is cut, instead of reusing its stale width", () => {
    stubObserver();
    stub(60);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return rect(this.hasAttribute("data-ip-cut") ? box.rowW : this.hasAttribute("data-ip-item") ? itemW(this) : box.rowW);
    });
    const { container } = render(<PriorityRow items={[item("t", 90, 0, true), item("d", 20, 1)]} gap={4} />);
    expect(shownKeys(container)).toEqual(["t"]);
    // the cut item's own width shrank (its font did), and the row grew
    container.querySelector("[data-ip-item] [data-w]")!.setAttribute("data-w", "40");
    box.rowW = 70;
    act(() => observers.at(-1)!.cb());
    expect(shownKeys(container)).toEqual(["t", "d"]);
  });
});
