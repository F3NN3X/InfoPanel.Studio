import { describe, expect, it } from "vitest";
import { crossing } from "@/qa/page/LeaderLine";

const rect = { left: 40, right: 60, top: 40, bottom: 60 };

describe("the leader line under the frame toolbar", () => {
  it("is cut where it runs through the toolbar's box", () => {
    const [a, b] = crossing({ x1: 0, y1: 50, x2: 100, y2: 50 }, rect)!;
    expect(a).toBeCloseTo(0.4);
    expect(b).toBeCloseTo(0.6);
  });

  it("is whole when it misses the box", () => {
    expect(crossing({ x1: 0, y1: 10, x2: 100, y2: 10 }, rect)).toBeUndefined();
    expect(crossing({ x1: 0, y1: 0, x2: 30, y2: 100 }, rect)).toBeUndefined();
  });
});
