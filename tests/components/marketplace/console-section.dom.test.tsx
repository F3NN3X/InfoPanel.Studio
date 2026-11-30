// @vitest-environment happy-dom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import ConsoleSection, { budgetOf } from "@/components/marketplace/console-section";

describe("a widget package's budget", () => {
  it("is the median and the slowest step against the limit", () => {
    expect(budgetOf([])).toBeUndefined();
    expect(budgetOf([0.4, 0.5, 0.6])).toMatchObject({ tone: "ok", text: "0.50 ms a step (slowest 0.60 ms) of 50 ms" });
    expect(budgetOf([15, 16, 17])?.tone).toBe("warn");
    expect(budgetOf([1, 1, 45])?.tone).toBe("crit");
  });
});

describe("the Console section", () => {
  it("says nothing was written for a widget that wrote nothing", () => {
    render(<ConsoleSection pkg="plugin.none.here" />);
    expect(screen.getByTestId("console-section")).toBeTruthy();
    expect(screen.getByText(/Nothing written yet/)).toBeTruthy();
  });
});
