import { describe, expect, it } from "vitest";
import { SURFACES_MODULE } from "@/qa/data/catalog";
import { DEFAULT_PANEL, SURFACES } from "@/qa/engine";
import type { DashboardModule } from "@/modules/types";
import { framesFor, subjectOf } from "@/qa/page/subject";

const mod = (id: string): DashboardModule => ({ id, title: id, prefixes: [], render: () => null });
const clock = mod("Clock");
const cpu = mod("CpuMonitor");
const catalog = [SURFACES_MODULE, clock, cpu];

describe("qa page subject", () => {
  it("draws a widget at its sizes and the app's surfaces once", () => {
    expect(framesFor(clock, DEFAULT_PANEL, { spans: [[1, 1], [2, 1]] }).map((f) => f.key)).toEqual(["Clock@1x1", "Clock@2x1"]);
    const surfaces = framesFor(SURFACES_MODULE, DEFAULT_PANEL, { spans: [[1, 1], [2, 1]] });
    expect(surfaces).toHaveLength(SURFACES.length);
    expect(surfaces.every((f) => f.widget === "AppSurfaces")).toBe(true);
  });

  it("is the app's surfaces on Surfaces, whatever w says, and a widget (never the entry) elsewhere", () => {
    expect(subjectOf("surfaces", "Clock", catalog, catalog)).toBe(SURFACES_MODULE);
    expect(subjectOf("surfaces", "", [], [])).toBe(SURFACES_MODULE);
    expect(subjectOf("sizes", "CpuMonitor", catalog, catalog)).toBe(cpu);
    expect(subjectOf("free", "AppSurfaces", catalog, catalog)).toBe(clock);
    expect(subjectOf("sizes", "gone", catalog, catalog)).toBe(clock);
    expect(subjectOf("sizes", "", [], [])).toBeUndefined();
  });
});
