import { describe, expect, it } from "vitest";
import { OVERFLOW_TOLERANCE_PX, OVERLAP_MIN_AREA_PX2, STACKED_BELOW_PX, TEXT_SLIVER_PX } from "@/qa/engine";
import { lowStrip } from "@/widgets/core/layout";

describe("the thresholds Settings shows", () => {
  it("are the values the checks run on", () => {
    expect([OVERFLOW_TOLERANCE_PX, OVERLAP_MIN_AREA_PX2, TEXT_SLIVER_PX]).toEqual([1, 2, 1.5]);
  });
  it("name the card height under which text counts as stacked", () => {
    expect(lowStrip(STACKED_BELOW_PX - 1)).toBe(true);
    expect(lowStrip(STACKED_BELOW_PX)).toBe(false);
  });
});
