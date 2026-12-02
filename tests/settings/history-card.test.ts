import { describe, expect, it } from "vitest";
import { hintOf } from "@/settings/sections/history-card";

// Settings › About › History says what the server reports: the real size on disk, and the tiers' keeps as the server has
// them set, so a change to those constants needs no change here.

describe("the history row's hint", () => {
  it("shows the size and the server's own keeps", () => {
    const keep = { raw: 6 * 3_600_000, minute: 7 * 86_400_000 };
    expect(hintOf({ enabled: true, bytes: 3 * 1024 * 1024, keys: 12, keep })).toBe(
      "3.0 MB, 12 sensors. What graphs and alert rules read: as recorded for 6 hours, per minute for 7 days, then per hour.",
    );
    expect(hintOf({ enabled: true, bytes: 512, keys: 1, keep: { raw: 86_400_000, minute: 3_600_000 } })).toContain("for 1 day, per minute for 1 hour");
    expect(hintOf({ enabled: true, bytes: 512, keys: 1 })).toBe("512 B, 1 sensor.");
  });

  it("says why there is nothing to show", () => {
    expect(hintOf({ enabled: false, bytes: 0, keys: 0 })).toMatch(/^Off/);
    expect(hintOf(null)).toMatch(/can't be reached/);
  });
});
