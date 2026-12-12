// @vitest-environment happy-dom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PriorityRow, type PriorityRowItem } from "@/widgets/core/PriorityRow";

// happy-dom lays nothing out: the row's width and each item's width are stubbed (an item's by its data-w).
const stub = (rowW: number) => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => rowW);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
    return Number(this.querySelector("[data-w]")?.getAttribute("data-w") ?? 0);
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
    expect(row.getAttribute("title")).toBe("gpu label, fan label; also: cpu label");
    // the kept items are read as content, not repeated in a label; only what is left out is added, once
    expect(row.hasAttribute("aria-label")).toBe(false);
    expect(row.querySelectorAll(".sr-only")).toHaveLength(1);
    expect(row.querySelector(".sr-only")!.textContent).toBe("also: cpu label");
  });

  it("never drops an alert, which truncates when alone too wide", () => {
    stub(60);
    const { container } = render(<PriorityRow items={[item("temp", 90, 0, true), item("cpu", 20, 9)]} gap={4} />);
    expect(shownKeys(container)).toEqual(["temp"]);
    expect(container.firstElementChild!.firstElementChild!.className).toContain("truncate");
  });

  it("measures the hidden copy of every item, shown or not", () => {
    stub(60);
    const { container } = render(<PriorityRow items={[item("a", 50, 1), item("b", 50, 2)]} gap={4} />);
    const hidden = container.querySelector('[aria-hidden="true"]')!;
    expect([...hidden.children].map((e) => e.textContent)).toEqual(["a", "b"]);
  });

  it("marks the measuring copy aria-hidden, invisible and out of the probe, with nothing focusable reachable in it", () => {
    stub(60);
    const withButton: PriorityRowItem = { key: "b", node: <button data-w={50}>press</button>, priority: 1, label: "b label" };
    const { container } = render(<PriorityRow items={[withButton]} gap={4} />);
    const copy = container.querySelector("[data-qa-measure]")!;
    expect(copy.getAttribute("aria-hidden")).toBe("true");
    expect(copy.className).toContain("invisible");
    // `visibility:hidden` takes a button out of the tab order and the accessibility tree
    expect(copy.querySelector("button")).not.toBeNull();
    expect(copy.closest("[aria-hidden]")).toBe(copy);
  });

  it("measures the content width: the row's padding is not room for items", () => {
    stub(100);
    vi.spyOn(window, "getComputedStyle").mockReturnValue({ paddingLeft: "10px", paddingRight: "10px" } as CSSStyleDeclaration);
    const { container } = render(<PriorityRow items={[item("a", 50, 2), item("b", 50, 1)]} gap={4} className="px-2.5" />);
    // 100 - 20 = 80 of content: both (104 with the gap) do not fit
    expect(shownKeys(container)).toEqual(["a"]);
  });

  it("re-measures when a ResizeObserver reports, and watches both the row and the copy", () => {
    stubObserver();
    let rowW = 200;
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => rowW);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
      return Number(this.querySelector("[data-w]")?.getAttribute("data-w") ?? 0);
    });
    const { container } = render(<PriorityRow items={[item("cpu", 50, 1), item("gpu", 50, 2)]} gap={4} />);
    expect(shownKeys(container)).toEqual(["cpu", "gpu"]);
    expect(observers.at(-1)!.observed).toEqual([container.firstElementChild, container.querySelector("[data-qa-measure]")]);
    rowW = 60;
    act(() => observers.at(-1)!.cb());
    expect(shownKeys(container)).toEqual(["gpu"]);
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
    expect(container.firstElementChild!.getAttribute("title")).toBe("gpu label, fan label; also: cpu label");
    rerender(<PriorityRow items={[item("cpu", 50, 1)]} gap={4} />);
    expect(shownKeys(container)).toEqual(["cpu"]);
    expect(container.firstElementChild!.hasAttribute("title")).toBe(false);
  });
});
