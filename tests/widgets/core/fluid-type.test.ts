import { describe, expect, it } from "vitest";
import { fluidAtMost, fluidOfWidth, fluidRamp } from "@/widgets/core/fluid-type";

describe("fluidRamp", () => {
  it("is a straight line between the two edges, flat outside them", () => {
    expect(fluidRamp(20, 100, 60, 300)).toBe("clamp(20px, calc(0px + 20cqi), 60px)");
    expect(fluidRamp(60, 300, 20, 100)).toBe("clamp(20px, calc(0px + 20cqi), 60px)");
  });

  it("is a flat size where both edges are the same width (no slope to divide by)", () => {
    expect(fluidRamp(20, 100, 60, 100)).toBe("60px");
  });
});

describe("fluidOfWidth and fluidAtMost", () => {
  it("takes a share of the width, less some px", () => {
    expect(fluidOfWidth(0.25, 8)).toBe("calc(25cqi - 8px)");
  });

  it("is the smallest length, never under the floor", () => {
    expect(fluidAtMost(18, 26, "10cqi", 40.456)).toBe("max(18px, min(26px, 10cqi, 40.46px))");
  });
});
