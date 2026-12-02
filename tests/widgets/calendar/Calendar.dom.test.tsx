// @vitest-environment happy-dom
// The Calendar draws today from this device's clock, not from the InfoPanel clock plugin's sensor snapshot.
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Calendar from "@/widgets/calendar/Calendar";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 10, 24, 9, 0));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** A plugin snapshot from another day (12 Oct 2026), as an InfoPanel clock plugin would send it. */
const SNAPSHOT = {
  "plugins.clock-plugin.clock.day": "12",
  "plugins.clock-plugin.clock.month": "10",
  "plugins.clock-plugin.clock.year": "2026",
};

describe("Calendar", () => {
  it("marks today from the device clock, not the plugin snapshot", () => {
    const { container } = render(<Calendar data={SNAPSHOT} />);
    expect(container.textContent).toContain("November");
    expect(container.textContent).toContain("24");
    expect(container.textContent).not.toContain("October");
  });
});
