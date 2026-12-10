import { zoneBleeds } from "@/qa/engine/overlap";
import { probeBox, type Issue } from "@/qa/engine/probe";

export * from "@/qa/engine/overlap";

// The engine composes the same probe and bleeds as `probeCheck`/`bleedCheck` (src/qa/engine/checks.ts); this copy goes with the old page in phase 5.
/** The screen's zones in `__qaOverflow`'s shape (module: the widget, span: `zone:<placement id>`): the probe and the bleeds of each zone box. */
export function zoneReport(): { module: string; span: string; issues: Issue[] }[] {
  return [...document.querySelectorAll("figure[data-qa-zone]")].map((fig) => {
    const box = fig.querySelector("[data-qa-box]") ?? fig;
    return { module: fig.getAttribute("data-qa-widget") ?? "", span: `zone:${fig.getAttribute("data-qa-zone")}`, issues: [...probeBox(box), ...zoneBleeds(box).map((b) => b.issue)] };
  });
}
