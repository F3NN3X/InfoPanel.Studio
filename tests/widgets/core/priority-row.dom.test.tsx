// @vitest-environment happy-dom
import { cleanup, render } from "@testing-library/react";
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
});

const item = (key: string, w: number, priority: number, alert = false): PriorityRowItem => ({
  key,
  node: <b data-w={w}>{key}</b>,
  priority,
  alert,
  label: `${key} label`,
});
const shownKeys = (c: HTMLElement) => [...c.firstElementChild!.children].filter((e) => !e.hasAttribute("aria-hidden")).map((e) => e.textContent);

describe("PriorityRow", () => {
  it("shows every item that fits and names nothing", () => {
    stub(200);
    const { container } = render(<PriorityRow items={[item("cpu", 50, 1), item("gpu", 50, 2), item("fan", 50, 3)]} gap={5} />);
    expect(shownKeys(container)).toEqual(["cpu", "gpu", "fan"]);
    expect(container.firstElementChild!.getAttribute("title")).toBeNull();
  });

  it("drops the lowest priority on one line and lists it in the title and accessible name", () => {
    stub(110);
    const { container } = render(<PriorityRow items={[item("cpu", 50, 1), item("gpu", 50, 3), item("fan", 50, 2)]} gap={4} />);
    expect(shownKeys(container)).toEqual(["gpu", "fan"]);
    const row = container.firstElementChild!;
    expect(row.getAttribute("title")).toBe("gpu label, fan label; also: cpu label");
    expect(row.getAttribute("aria-label")).toBe("gpu label, fan label; also: cpu label");
    expect(row.getAttribute("role")).toBe("group");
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
});
