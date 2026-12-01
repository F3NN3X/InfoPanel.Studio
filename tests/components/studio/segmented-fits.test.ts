import { describe, expect, it } from "vitest";
import { segmentedFits } from "@/components/studio/setting-rows";

describe("a choice as a segmented set", () => {
  it("only when its up to four labels fit across the inspector", () => {
    expect(segmentedFits(["Internet", "Network health", "Cameras"])).toBe(true);
    expect(segmentedFits(["Left", "Center", "Right"])).toBe(true);
    expect(segmentedFits(["Automatic", "Internet and Network health", "Internet and Cameras", "Network health and Cameras"])).toBe(false);
    expect(segmentedFits(["a", "b", "c", "d", "e"])).toBe(false);
  });
});
