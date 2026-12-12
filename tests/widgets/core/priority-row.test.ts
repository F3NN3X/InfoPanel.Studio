import { describe, expect, it } from "vitest";
import { droppedLabel, fitPriority } from "@/widgets/core/priority-row";

const it_ = (priority: number, alert = false) => ({ priority, alert });

describe("fitPriority", () => {
  it("keeps everything that fits", () => {
    expect(fitPriority([40, 40, 40], 130, 5, [it_(1), it_(2), it_(3)])).toEqual([true, true, true]);
    expect(fitPriority([40, 40, 40], 129, 5, [it_(1), it_(2), it_(3)])).toEqual([false, true, true]);
  });
  it("drops the lowest priority first and shows the rest in their own order", () => {
    expect(fitPriority([50, 50, 50], 110, 4, [it_(1), it_(3), it_(2)])).toEqual([false, true, true]);
  });
  it("breaks ties in the items' order", () => {
    expect(fitPriority([50, 50, 50], 110, 4, [it_(1), it_(1), it_(1)])).toEqual([true, true, false]);
  });
  it("stops at the first that does not fit rather than skipping to a narrower one", () => {
    expect(fitPriority([30, 90, 10], 60, 0, [it_(3), it_(2), it_(1)])).toEqual([true, false, false]);
  });
  it("never drops an alert, whatever its priority", () => {
    expect(fitPriority([50, 50, 50], 110, 4, [it_(0, true), it_(3), it_(2)])).toEqual([true, true, false]);
  });
  it("counts the alerts' width before the rest", () => {
    expect(fitPriority([60, 40], 70, 5, [it_(0, true), it_(9)])).toEqual([true, false]);
  });
  it("keeps the alerts alone when they overflow", () => {
    expect(fitPriority([80, 80, 20], 100, 5, [it_(0, true), it_(0, true), it_(9)])).toEqual([true, true, false]);
  });
  it("keeps nothing it cannot place, even the first by priority (a lone wide item is dropped)", () => {
    expect(fitPriority([300], 100, 5, [it_(1)])).toEqual([false]);
  });
  it("keeps everything while the row is not measured (null)", () => {
    expect(fitPriority([40, 40], null, 5, [it_(1), it_(2)])).toEqual([true, true]);
  });
  it("keeps only the alerts in a row measured at 0 (no room)", () => {
    expect(fitPriority([40, 40, 40], 0, 5, [it_(1), it_(0, true), it_(2)])).toEqual([false, true, false]);
  });
  it("does not fit a width that is not a number", () => {
    expect(fitPriority([Number.NaN, 10], 100, 0, [it_(2), it_(1)])).toEqual([false, false]);
  });
});

describe("droppedLabel", () => {
  it("is undefined when nothing is dropped", () => {
    expect(droppedLabel(["CPU 12 %", "GPU 90 %"], [true, true])).toBeUndefined();
  });
  it("names what is shown, then what is left out", () => {
    expect(droppedLabel(["CPU 12 %", "GPU 90 %", "Fan 1200 rpm"], [true, false, false])).toBe("CPU 12 %; not shown: GPU 90 %, Fan 1200 rpm");
  });
  it("starts at 'also' when nothing is shown", () => {
    expect(droppedLabel(["GPU 90 %"], [false])).toBe("not shown: GPU 90 %");
  });
});
