import { describe, expect, it } from "vitest";
import { modules } from "@/modules";
import { layoutPlans } from "@/widgets/widget-qa/plan";
import { LAYOUTS } from "@/widgets/layouts";

describe("the layouts rows", () => {
  it("draws every layout of every widget kind that offers more than its standard one, at its default size", () => {
    for (const m of modules) {
      const offered = LAYOUTS[m.id] ?? [];
      expect(layoutPlans(m).map((l) => l.id)).toEqual(offered.length > 1 ? offered.map((l) => l.id) : []);
    }
    expect(modules.filter((m) => layoutPlans(m).length > 0).length).toBeGreaterThanOrEqual(9);
  });
});
