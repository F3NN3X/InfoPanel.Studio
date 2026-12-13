// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { SLOTS } from "@/looks/user-css";
import { modules } from "@/modules";
import { renderModule } from "@/widgets/test-render";

/**
 * The names a widget gives the direct children of its card body, for Widget QA to say which element a finding is about
 * (`CodingAgents › header.value`). They are NOT the pack slots: `data-part` is also the pack CSS contract (`SLOTS`), and a slot name on a
 * new element would repaint it under every pack.
 */
const STRUCTURE = ["title", "body", "list", "item", "sub", "time", "name", "media", "axis", "legend-item", "empty"];

/** The widgets whose body still has a direct child with no `data-part`; it only shrinks. Its body is the shared audio viz canvas. */
const UNNAMED = ["Visualizer"];

/** The direct children of a rendered card's body (`[data-wp-body]`) as `[data-part or "", tag]`. */
function bodyChildren(html: string): [string, string][] {
  const host = document.createElement("div");
  host.innerHTML = html;
  const body = host.querySelector("[data-wp-body]");
  return body ? [...body.children].map((c): [string, string] => [c.getAttribute("data-part") ?? "", c.tagName.toLowerCase()]) : [];
}

describe("every built-in widget names the direct children of its card body", () => {
  const found = modules.map((m) => ({ id: m.id, children: bodyChildren(renderModule(m)) }));

  it("renders a body for the widgets it reads", () => {
    expect(found.filter((f) => f.children.length).length).toBeGreaterThan(60);
  });

  it("leaves no direct child unnamed, but the ones listed", () => {
    const unnamed = found.filter((f) => f.children.some(([part]) => !part)).map((f) => f.id);
    expect(unnamed.sort()).toEqual([...UNNAMED].sort());
  });

  it("only lists a widget that still has an unnamed child (the list shrinks)", () => {
    for (const id of UNNAMED) expect(found.find((f) => f.id === id)?.children.some(([part]) => !part), id).toBe(true);
  });

  it("takes its names from the structure vocabulary or the pack's own parts", () => {
    const names = new Set(found.flatMap((f) => f.children.map(([part]) => part)).filter(Boolean));
    for (const name of names) expect(STRUCTURE.includes(name) || SLOTS.has(name), name).toBe(true);
  });

  it("keeps the structure names out of the pack slots, so a pack cannot repaint them", () => {
    for (const name of STRUCTURE) expect(SLOTS.has(name), name).toBe(false);
  });

  it("starts with the widgets Gate 0 listed", () => {
    for (const id of ["MenuBar", "MeterBridge", "Calendar", "CoreHeatmap", "DayPlanner"]) {
      const f = found.find((x) => x.id === id)!;
      expect(f.children.length, id).toBeGreaterThan(0);
      expect(f.children.every(([part]) => part), id).toBe(true);
    }
  });
});
