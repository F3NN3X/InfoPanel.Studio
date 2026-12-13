import { describe, expect, it } from "vitest";
import { DEFAULT_GAUGE_SPEC, withTextFloor } from "@/widgets/CustomGauge";

describe("withTextFloor", () => {
  it("leaves a gauge drawn at its own size or larger", () => {
    expect(withTextFloor(DEFAULT_GAUGE_SPEC, 1)).toBe(DEFAULT_GAUGE_SPEC);
    expect(withTextFloor(DEFAULT_GAUGE_SPEC, 2)).toBe(DEFAULT_GAUGE_SPEC);
  });

  it("grows the value text so it draws at 10 px on screen at a small scale", () => {
    const k = 0.2;
    const text = withTextFloor(DEFAULT_GAUGE_SPEC, k).text;
    expect(text && text.size * k).toBeGreaterThanOrEqual(10);
  });

  it("keeps a text that is already big enough", () => {
    const big = { ...DEFAULT_GAUGE_SPEC, text: { ...DEFAULT_GAUGE_SPEC.text!, size: 80 } };
    expect(withTextFloor(big, 0.5).text?.size).toBe(80);
  });
});
