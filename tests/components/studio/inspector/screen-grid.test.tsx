// @vitest-environment happy-dom
// Screen settings' Columns / Rows (F-014): the same whole-profile refusal as Edit's page inspector, pins included, and one undo step.
import { renderHook, act } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { changeScreenGrid } from "@/components/studio/inspector/screen-grid";
import { useConfigHistory } from "@/hooks/use-config-history";
import { defaultConfig, type DashboardConfig, type MonitorProfile, type Placement } from "@/lib/layout";

const zone = (id: string, col: number, row: number, cols = 1, rows = 1): Placement => ({
  id, module: "Clock", colStart: col, rowStart: row, colSpan: cols, rowSpan: rows, visible: true,
});
const pin = (colStart: number, rowStart: number) => ({
  id: "pin", at: { colStart, rowStart, colSpan: 1, rowSpan: 1 }, show: "all" as const, visible: true, name: "Pinned CPU", placement: { id: "pw", module: "Clock" },
});
const screen = (pinned: ReturnType<typeof pin>[]): MonitorProfile => ({
  id: "s1", name: "Desk", width: 1024, height: 600, cols: 4, rows: 3, fit: "fill",
  pages: [{ id: "pg", name: "Main", placements: [zone("a", 3, 1)] }],
  pinned: { items: pinned },
});
const start = (s: MonitorProfile): DashboardConfig => ({ ...defaultConfig(), profiles: [s], activeProfile: "s1" });

function studio(s: MonitorProfile) {
  const toast = vi.fn();
  const hook = renderHook(() => {
    const [config, setConfig] = useState(start(s));
    return { config, history: useConfigHistory(config, setConfig) };
  });
  const change = (cols: number, rows: number) => act(async () => changeScreenGrid(hook.result.current.config.profiles[0], cols, rows, hook.result.current.history.set, toast));
  return { hook, toast, change, now: () => hook.result.current.config.profiles[0] };
}

describe("changeScreenGrid", () => {
  it("refuses a column shrink under a pin alone in the last column, naming it, and changes nothing", async () => {
    const { change, toast, now } = studio(screen([pin(4, 2)]));
    const before = now();
    await change(3, 3);
    expect(toast).toHaveBeenCalledWith("Pinned CPU doesn't fit in 3 × 3. Make room first.");
    expect(now()).toBe(before);
  });

  it("refuses a row shrink under a pin alone in the last row, naming it", async () => {
    const { change, toast, now } = studio(screen([pin(1, 3)]));
    const before = now();
    await change(4, 2);
    expect(toast).toHaveBeenCalledWith("Pinned CPU doesn't fit in 4 × 2. Make room first.");
    expect(now()).toBe(before);
  });

  it("shrinks once the pin moves inward, as one undo step that restores the grid and the pin", async () => {
    const { change, toast, hook, now } = studio(screen([pin(3, 2)]));
    await change(3, 3);
    expect(toast).not.toHaveBeenCalled();
    expect([now().cols, now().rows]).toEqual([3, 3]);
    expect(now().pinned?.items[0].at).toEqual({ colStart: 3, rowStart: 2, colSpan: 1, rowSpan: 1 });
    expect(hook.result.current.history.canUndo).toBe(true);
    act(() => hook.result.current.history.undo());
    expect([now().cols, now().rows]).toEqual([4, 3]);
    expect(hook.result.current.history.canUndo).toBe(false);
  });

  it("grows without a refusal", async () => {
    const { change, toast, now } = studio(screen([pin(4, 2)]));
    await change(5, 3);
    expect(toast).not.toHaveBeenCalled();
    expect(now().cols).toBe(5);
  });
});
