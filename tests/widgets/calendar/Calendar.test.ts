import { describe, expect, it } from "vitest";
import { drawsOwnTile } from "@/widgets/calendar/Calendar";
import { todayOf, weekOfYear } from "@/widgets/calendar/date";

describe("todayOf", () => {
  it("reads the device's own clock", () => {
    expect(todayOf(new Date(2026, 10, 24, 9, 0).getTime())).toEqual({ day: 24, month: 11, year: 2026, week: weekOfYear(2026, 11, 24) });
    expect(todayOf(new Date(2027, 0, 1, 0, 0).getTime())).toMatchObject({ day: 1, month: 1, year: 2027 });
  });
});

describe("drawsOwnTile", () => {
  it("is the 2x2 only", () => {
    expect(drawsOwnTile(228, 228)).toBe(true);
    expect(drawsOwnTile(110, 110)).toBe(false);
    expect(drawsOwnTile(228, 110)).toBe(false);
  });

  it("leaves a large box to the summary view (Summary card: Always)", () => {
    expect(drawsOwnTile(400, 400)).toBe(false);
    expect(drawsOwnTile(240, 228)).toBe(false);
  });
});
