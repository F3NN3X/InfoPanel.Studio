import { describe, expect, it } from "vitest";
import { isUserWidgetId, namedUserModules, userModule } from "@/widgets/widget-qa/packages";

// The page draws widget packages, recipes and code widgets beside the built-ins, through the kiosk's own runtime.
describe("the page's user widgets", () => {
  it("knows a widget package, a recipe and a code widget by their ids, and no built-in", () => {
    expect(["plugin.f3nn3x.proxmox", "recipe:cpu-card", "ext:me.clock"].map(isUserWidgetId)).toEqual([true, true, true]);
    expect(["CpuMonitor", "plugin.bad", "theme.f3nn3x.cyberspec"].map(isUserWidgetId)).toEqual([false, false, false]);
  });

  it("draws a package under its manifest's title and sizes in the Packages section, a recipe in Recipes", () => {
    const pkg = userModule("plugin.f3nn3x.proxmox", { title: "Proxmox", size: { default: [3, 2], min: [2, 1] } });
    expect(pkg).toMatchObject({ id: "plugin.f3nn3x.proxmox", title: "Proxmox", category: "Packages", defaultSize: [3, 2], minCols: 2, minRows: 1 });
    expect(userModule("recipe:cpu-card")).toMatchObject({ category: "Recipes" });
    expect(userModule("CpuMonitor")).toBeUndefined();
  });

  it("draws a module= id the server has not listed, once", () => {
    const listed = [userModule("plugin.f3nn3x.proxmox")!];
    expect(namedUserModules(["plugin.f3nn3x.proxmox", "plugin.f3nn3x.unifi", "CpuMonitor"], listed).map((m) => m.id)).toEqual(["plugin.f3nn3x.unifi"]);
    expect(namedUserModules(undefined, listed)).toEqual([]);
  });
});
