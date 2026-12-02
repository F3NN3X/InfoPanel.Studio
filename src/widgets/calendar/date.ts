// The Calendar's date, from the device's own clock: no plugin, no sensor snapshot. Pure.

/** The week of the year a date is in (1 for the first days of January), as the widget has always counted it. */
export function weekOfYear(year: number, month: number, day: number): number {
  return Math.ceil((new Date(year, month - 1, day).getTime() - new Date(year, 0, 1).getTime()) / 864e5 / 7);
}

/** Today on the device's clock, as the calendar draws it. */
export function todayOf(now: number): { day: number; month: number; year: number; week: number } {
  const date = new Date(now);
  const year = date.getFullYear(),
    month = date.getMonth() + 1,
    day = date.getDate();
  return { day, month, year, week: weekOfYear(year, month, day) };
}
