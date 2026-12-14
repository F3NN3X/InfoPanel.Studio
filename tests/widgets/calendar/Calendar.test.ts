import { describe, expect, it } from "vitest";
import { drawsOwnTile, monthFits } from "@/widgets/calendar/Calendar";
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

describe("monthFits", () => {
  it("draws the month under the day line in a 2x2 and a 2x7, and keeps the week strip in a shorter card", () => {
    // content heights: a 2x2 of 110 px cells (204), a 2x7 on a 1920x550 panel (291), and a short 2-row card (150)
    expect(monthFits(204)).toBe(true);
    expect(monthFits(291)).toBe(true);
    expect(monthFits(150)).toBe(false);
  });
});
