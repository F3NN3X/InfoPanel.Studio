import { describe, expect, it } from "vitest";
import { idleHeroPx, presetsThatFit, runningClockSize } from "@/widgets/timer/Timer";

describe("presetsThatFit", () => {
  it("shows all before the box is measured", () => {
    expect(presetsThatFit(5, 0, 0)).toBe(5);
  });

  it("counts whole 44px chip rows: one row fits from 44px tall, two from 94px", () => {
    expect(presetsThatFit(9, 300, 44)).toBe(5);
    expect(presetsThatFit(9, 300, 93)).toBe(5);
    expect(presetsThatFit(9, 300, 94)).toBe(9);
  });

  it("keeps one chip per row in a narrow box", () => {
    expect(presetsThatFit(4, 40, 100)).toBe(2);
  });
});

describe("runningClockSize", () => {
  it("leaves the 44px Pause / Stop row and its gap under the clock in a short box", () => {
    expect(runningClockSize("md", 300, 100)).toContain("20px)");
    expect(runningClockSize("md", 300, 140)).toContain("60px)");
  });

  it("is capped by the width, 1/4.2 of it less 8px", () => {
    expect(runningClockSize("md", 300, 400)).toContain("calc(23.81cqi - 1.9px)");
  });

  it("grows with the card's width from 34px at 220 to 96px at 500, and sits at 26px in a tiny box", () => {
    expect(runningClockSize("md", 300, 400)).toContain("clamp(34px, calc(-14.71px + 22.14cqi), 96px)");
    expect(runningClockSize("xs", 100, 100)).toContain("min(26px,");
  });
});

describe("idleHeroPx", () => {
  it("is 48px for 05:00 and shrinks for an hour-long 01:30:00 so it fits a 2x2", () => {
    expect(idleHeroPx("05:00", 196)).toBe(48);
    expect(idleHeroPx("01:30:00", 196) * 8 * 0.62).toBeLessThanOrEqual(196 - 16);
    expect(idleHeroPx("01:30:00", 196)).toBeLessThan(48);
    expect(idleHeroPx("05:00", 0)).toBe(48);
  });
});
