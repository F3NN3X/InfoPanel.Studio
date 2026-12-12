import { afterEach, describe, expect, it, vi } from "vitest";

const presets = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/components/studio/widget-presets", () => ({ loadWidgetPresets: presets.load }));
vi.mock("@/modules", () => ({ modules: [{ id: "DeviceBatteries", title: "Batteries", viewKey: "view" }] }));

import { forgetRailWidgets, loadRailWidgets } from "@/qa/page/rail-widgets";

afterEach(() => {
  forgetRailWidgets();
  presets.load.mockReset();
});

describe("qa page rail widgets", () => {
  it("lists each widget's rail presets with the preset's view and settings, loading once", async () => {
    presets.load.mockResolvedValue({ DeviceBatteries: [{ name: "Tall", size: "rail", view: "stack", settings: { n: 2 } }, { name: "Wide", size: "wide" }], Clock: [{ name: "Big", size: "wide" }] });
    expect(await loadRailWidgets()).toEqual([{ module: "DeviceBatteries", name: "Batteries · Tall", settings: { view: "stack", n: 2 } }]);
    await loadRailWidgets();
    expect(presets.load).toHaveBeenCalledTimes(1);
  });

  it("gives none when the presets fail to load, so the rail is still drawn and checked and Check all is not left waiting", async () => {
    presets.load.mockRejectedValue(new Error("chunk failed"));
    await expect(loadRailWidgets()).resolves.toEqual([]);
  });
});
