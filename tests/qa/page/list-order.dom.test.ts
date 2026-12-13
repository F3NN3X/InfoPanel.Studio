// @vitest-environment happy-dom
import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { DashboardModule } from "@/modules/types";
import { sortSections, type StatusCounts } from "@/qa/page/filters";
import { useListCounts } from "@/qa/page/list-order";
import { subjectOf } from "@/qa/page/subject";

// review L2: sorted by most findings, the list keeps its order while Check all runs, so its rows and the default subject (no `w`) stay put

const mod = (id: string): DashboardModule => ({ id, title: id, prefixes: [], render: () => null });
const catalog = [mod("Alpha"), mod("Beta"), mod("Gamma")];
const sections = [{ id: "all", category: "All", mods: catalog }];
const issues = (n: number): StatusCounts => ({ checked: true, issues: n, flags: 0, looks: 0, notes: 0, accepted: 0 }) as StatusCounts;

describe("the list's order while Check all runs", () => {
  it("is the order the job started with, whatever results come in, and is sorted again when it ends", () => {
    let live: Record<string, StatusCounts | undefined> = { Gamma: issues(1) };
    const counts = (id: string) => live[id];
    const ids = catalog.map((m) => m.id);
    const { result, rerender } = renderHook(({ running }) => useListCounts(running, ids, counts), { initialProps: { running: false } });
    const order = () => sortSections(sections, "findings", result.current)[0].mods.map((m) => m.id);
    const subject = () => subjectOf("sizes", "", catalog, sortSections(sections, "findings", result.current)[0].mods)?.id;
    expect(order()).toEqual(["Gamma", "Alpha", "Beta"]);
    rerender({ running: true });
    const during = result.current;
    // results come in mid-run: Beta now has the most
    live = { Gamma: issues(1), Beta: issues(5) };
    rerender({ running: true });
    expect(result.current).toBe(during);
    expect(order()).toEqual(["Gamma", "Alpha", "Beta"]);
    expect(subject()).toBe("Gamma");
    rerender({ running: false });
    expect(order()).toEqual(["Beta", "Gamma", "Alpha"]);
    expect(subject()).toBe("Beta");
  });
});
