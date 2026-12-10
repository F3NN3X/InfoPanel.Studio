import { bleedCheck, probeCheck, runChecks } from "@/qa/engine/checks";
import { DEFAULT_PANEL } from "@/qa/engine/panel";
import type { Issue } from "@/qa/engine/probe";

export * from "@/qa/engine/overlap";

const NO_SCOPE = { look: "", variant: "", data: "", build: "" };

/** The screen's zones in `__qaOverflow`'s shape (module: the widget, span: `zone:<placement id>`): what the engine's probe and bleed checks read in each zone box. */
export function zoneReport(): { module: string; span: string; issues: Issue[] }[] {
  return [...document.querySelectorAll("figure[data-qa-zone]")].map((fig) => {
    const box = (fig.querySelector("[data-qa-box]") ?? fig) as HTMLElement;
    const module = fig.getAttribute("data-qa-widget") ?? "";
    const span = `zone:${fig.getAttribute("data-qa-zone")}`;
    const issues: Issue[] = [];
    const frame = { key: `${module}@${span}`, widget: module, canvas: "screen" as const, span: { cols: 1, rows: 1 }, px: { w: 0, h: 0 }, cell: { w: 0, h: 0 }, panel: DEFAULT_PANEL, below: false };
    runChecks([probeCheck, bleedCheck], box, { ...NO_SCOPE, frame, raw: { probed: (p) => void issues.push(...p.map((x) => x.issue)) } });
    return { module, span, issues };
  });
}
