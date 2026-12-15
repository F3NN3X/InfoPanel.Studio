// How an update check reads (F-016): per-package outcomes and totals, never "up to date" from absence.
import { describe, expect, it } from "vitest";
import type { UpdateCheck } from "@/components/marketplace/marketplace-api";
import { describeCheck } from "@/components/marketplace/update-outcome";

const SUM = { checked: 0, current: 0, available: 0, needsApproval: 0, updated: 0, failed: 0, skipped: 0, complete: true };
const row = (status: string, extra: Record<string, unknown> = {}) => ({ id: `p.${status}`, title: `T ${status}`, from: "1.0.0", to: "1.1.0", status, ...extra });
const check = (results: unknown[], summary: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
  ({ at: "2026-11-30T12:00:00Z", results, summary: { ...SUM, ...summary }, ...extra }) as unknown as UpdateCheck;

describe("describeCheck", () => {
  it("failed only", () => {
    const d = describeCheck(check([row("failed", { error: "HTTP 502" })], { checked: 1, failed: 1, complete: false }));
    expect(d.text).toBe("1 failed: T failed (HTTP 502)");
    expect(d.failed.map((f) => f.id)).toEqual(["p.failed"]);
    expect(d.upToDate).toBe(false);
  });
  it("names the first of several failures and counts the rest", () => {
    const d = describeCheck(check([row("failed", { error: "a" }), { ...row("failed", { error: "b" }), id: "q", title: "Q" }], { checked: 2, failed: 2, complete: false }));
    expect(d.text).toBe("2 failed: T failed (a) and 1 more");
  });
  it("mixed", () => {
    expect(describeCheck(check([row("updated"), row("failed", { error: "x" })], { checked: 2, updated: 1, failed: 1, complete: false })).text).toBe("Updated 1, 1 failed: T failed (x)");
  });
  it("approval only", () => {
    expect(describeCheck(check([row("needs_approval")], { checked: 1, needsApproval: 1 })).text).toBe("1 update waiting for you");
  });
  it("empty", () => {
    const d = describeCheck(check([], {}));
    expect(d.text).toBe("Nothing from Themely to check");
    expect(d.upToDate).toBe(false);
  });
  it("all current, and current with a skipped package", () => {
    expect(describeCheck(check([row("current")], { checked: 1, current: 1 }))).toMatchObject({ text: "Everything is up to date", upToDate: true });
    expect(describeCheck(check([row("current"), row("skipped", { reason: "No longer listed" })], { checked: 2, current: 1, skipped: 1 })).text).toBe("1 up to date, 1 not checked: T skipped (No longer listed)");
  });
  it("a catalog that could not be read, and one that has expired", () => {
    expect(describeCheck(check([], {}, { error: "offline" })).text).toBe("Couldn't check for updates: offline");
    expect(describeCheck(check([row("available")], { checked: 1, available: 1, complete: false })).text).toBe("Themely's catalog isn't current: nothing can update now");
    expect(describeCheck(check([row("current"), row("skipped", { reason: "x" })], { checked: 2, current: 1, skipped: 1, complete: false })).text).toBe("Themely's catalog isn't current: nothing can update now");
  });
  it("is unknown without results or without totals", () => {
    expect(describeCheck({ at: "t" } as unknown as UpdateCheck).text).toBe("Couldn't tell whether anything is out of date");
    expect(describeCheck({ at: "t", results: [] } as unknown as UpdateCheck).text).toBe("Couldn't tell whether anything is out of date");
    expect(describeCheck(null).upToDate).toBe(false);
  });
});
