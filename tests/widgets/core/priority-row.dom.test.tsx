// @vitest-environment happy-dom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PriorityRow, type PriorityRowItem } from "@/widgets/core/PriorityRow";

// happy-dom lays nothing out: the row's width is stubbed, and each item's by its data-w (the row's parent reads 1000 wide).
const stub = (rowW: number) => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute("data-parent") ? 1000 : rowW;
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const width = this.hasAttribute("data-ip-item") ? Number(this.querySelector("[data-w]")?.getAttribute("data-w") ?? 0) : 0;
    return { width, height: 0, top: 0, left: 0, right: width, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
  });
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

  it("takes a row that measures 0 wide as not measured: everything shows and nothing is announced as dropped", () => {
    stub(0);
    const { container } = render(<PriorityRow items={[item("cpu", 50, 1), item("gpu", 50, 2)]} gap={4} />);
    expect(shownKeys(container)).toEqual(["cpu", "gpu"]);
    expect(droppedKeys(container)).toEqual([]);
    expect(container.querySelector(".sr-only")).toBeNull();
    expect(container.firstElementChild!.hasAttribute("title")).toBe(false);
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
    let rowW = 200;
    stub(rowW);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => rowW);
    const { container } = render(<PriorityRow items={[item("cpu", 50, 1), item("gpu", 50, 2)]} gap={4} />);
    expect(shownKeys(container)).toEqual(["cpu", "gpu"]);
    expect(observers.at(-1)!.observed).toEqual([container.firstElementChild, ...container.querySelectorAll("[data-ip-item]")]);
    rowW = 60;
    act(() => observers.at(-1)!.cb());
    expect(shownKeys(container)).toEqual(["gpu"]);
  });

  it("keeps a truncated alert truncated when the observer reports again (its own width is not what it measures)", () => {
    stubObserver();
    stub(60);
    // a truncated item is as wide as the row: it must not be taken for the item's width
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const width = this.hasAttribute("data-ip-cut") ? 60 : this.hasAttribute("data-ip-item") ? Number(this.querySelector("[data-w]")?.getAttribute("data-w") ?? 0) : 0;
      return { width, height: 0, top: 0, left: 0, right: width, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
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
});
