import { describe, expect, it } from "vitest";
import { isRoomy, legendFits, sizeClassOf } from "@/widgets/core/size-class";

describe("sizeClassOf", () => {
  it("is low-strip under 56 px tall, whatever the width", () => {
    expect(sizeClassOf(156, 42)).toBe("low-strip");
    expect(sizeClassOf(156, 55)).toBe("low-strip");
    expect(sizeClassOf(600, 55)).toBe("low-strip");
    expect(sizeClassOf(40, 40)).toBe("low-strip");
  });
  it("leaves the low strip at 56 px: a strip by aspect", () => {
    expect(sizeClassOf(156, 56)).toBe("strip");
    expect(sizeClassOf(146, 56)).toBe("strip");
    expect(sizeClassOf(145, 56)).toBe("tile");
  });
  it("splits strip and box at aspect 2.6 and 160 px tall", () => {
    expect(sizeClassOf(260, 100)).toBe("strip");
    expect(sizeClassOf(259, 100)).toBe("box");
    expect(sizeClassOf(624, 150)).toBe("strip");
    expect(sizeClassOf(780, 160)).toBe("box");
  });
  it("splits column at aspect 0.62 and 260 wide", () => {
    expect(sizeClassOf(124, 200)).toBe("column");
    expect(sizeClassOf(125, 200)).toBe("tile");
    expect(sizeClassOf(260, 500)).toBe("box");
    expect(sizeClassOf(259, 500)).toBe("column");
  });
  it("splits tile and box at 240x240", () => {
    expect(sizeClassOf(239, 239)).toBe("tile");
    expect(sizeClassOf(240, 239)).toBe("box");
    expect(sizeClassOf(239, 240)).toBe("box");
  });
  it("is a box before the card is measured", () => {
    expect(sizeClassOf(0, 0)).toBe("box");
  });
});

describe("isRoomy", () => {
  it("is 360x340 and up", () => {
    expect(isRoomy(360, 340)).toBe(true);
    expect(isRoomy(359, 340)).toBe(false);
    expect(isRoomy(360, 339)).toBe(false);
  });
});

describe("legendFits", () => {
  it("is false for a page rail's 72 px slot and true from 96 px, and before the card is measured", () => {
    expect(legendFits(72)).toBe(false);
    expect(legendFits(95)).toBe(false);
    expect(legendFits(96)).toBe(true);
    expect(legendFits(0)).toBe(true);
  });
});
