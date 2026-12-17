// @vitest-environment happy-dom
// A gauge edited on its screen: Save as new renames it only while it still has the name the save was pressed with.
import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import { expect, it } from "vitest";
import type { StudioBridge } from "@/components/library/library-actions";
import { useGaugeEdit } from "@/components/gauges/use-gauge-edit";
import { CUSTOM_GAUGE_ID } from "@/lib/gauge-studio/model";
import type { DashboardConfig } from "@/lib/layout";

const start = {
  profiles: [{ id: "p", name: "Main", pages: [{ id: "pg", placements: [{ id: "w1", module: CUSTOM_GAUGE_ID, colStart: 1, rowStart: 1, colSpan: 1, rowSpan: 1, visible: true, settings: { label: "CPU" } }] }] }],
} as unknown as DashboardConfig;
const open = { kind: "profile", source: { kind: "widget", zoneId: "w1" } } as Parameters<typeof useGaugeEdit>[1];

it("keeps a newer name of a gauge on a screen", () => {
  const { result } = renderHook(() => {
    const [config, setConfig] = useState(start);
    return useGaugeEdit({ config, profile: { placements: [] }, profileId: "p", setConfig } as unknown as StudioBridge, open, 1);
  });
  act(() => result.current.rename("CPU copy", "CPU"));
  expect(result.current.name).toBe("CPU copy");
  act(() => {
    result.current.rename("Pump");
    result.current.rename("CPU copy 2", "CPU copy");
  });
  expect(result.current.name).toBe("Pump");
});
