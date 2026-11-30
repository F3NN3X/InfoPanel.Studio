// @vitest-environment happy-dom
// The part inspector: Value range and Colour zones are one closed "Range and zones" fold, not repeated under every part, and Shape,
// Ticks and Value text keep their extra rows under Advanced.
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PartInspector } from "@/components/gauges/inspector/part-inspector";
import { setMoreOpen } from "@/components/studio/inspector/more-rows";
import { STARTERS } from "@/lib/infopanel/gauges/presets";
import type { PartId } from "@/lib/gauge-studio/parts";

const FOLDS = ["gauge:range-zones", "gauge:shape:advanced", "gauge:ticks:advanced", "gauge:text:advanced"];
afterEach(() => {
  cleanup();
  for (const k of FOLDS) setMoreOpen(k, false);
});

const gauge = { ...STARTERS[0].gauge, shape: "arc" as const, ticks: { count: 11, length: 8, width: 2, color: "#fff" }, text: { format: "{value}{unit}", size: 40, color: "#fff", weight: 600, y: 0.5, font: "" } };
const inspect = (part: PartId) =>
  render(
    <PartInspector
      part={part}
      g={gauge as never}
      set={vi.fn()}
      view={{ sensor: null, live: true, endLabels: true, follow: true }}
      onView={vi.fn()}
      onOpenSources={vi.fn()}
      zones={{ thresholds: null, from: "none" }}
      onOpenRule={vi.fn()}
    />
  );

describe("PartInspector", () => {
  it("shows one closed Range and zones fold under a part, and Value range only once opened", async () => {
    const user = userEvent.setup();
    inspect("shape");
    const fold = screen.getByRole("button", { name: /Range and zones/ });
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("region", { name: "Value range" })).toBeNull();
    await user.click(fold);
    expect(screen.getByRole("region", { name: "Value range" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Colour zones" })).toBeTruthy();
  });

  it("keeps Type in view and Reverse under Advanced for a Shape", async () => {
    const user = userEvent.setup();
    inspect("shape");
    expect(screen.getByText("Type")).toBeTruthy();
    expect(screen.queryByText("Reverse")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Advanced" }));
    expect(screen.getByText("Reverse")).toBeTruthy();
  });

  it("keeps Count and Length in view and Minor ticks under Advanced for Ticks", async () => {
    const user = userEvent.setup();
    inspect("ticks");
    expect(screen.getByText("Count")).toBeTruthy();
    expect(screen.queryByText("Minor ticks")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Advanced" }));
    expect(screen.getByText("Minor ticks")).toBeTruthy();
  });

  it("keeps Size and Color in view and Format under Advanced for Value text", async () => {
    const user = userEvent.setup();
    inspect("text");
    expect(screen.getByText("Size")).toBeTruthy();
    expect(screen.queryByText("Format")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Advanced" }));
    expect(screen.getByText("Format")).toBeTruthy();
  });
});
