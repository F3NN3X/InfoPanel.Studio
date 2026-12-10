import { probeBox, type Issue } from "@/qa/engine/probe";

export * from "@/qa/engine/probe";

function probe(fig: Element): Issue[] {
  const root = fig.querySelector("[data-qa-box]");
  return root ? probeBox(root) : [];
}

/** Gallery figures carry `data-qa-gallery` instead, so the sweeps never see them. */
export const PROBE_SELECTOR = "figure[data-qa-module]";

export function overflowReport(): { module: string; span: string; issues: Issue[] }[] {
  return [...document.querySelectorAll(PROBE_SELECTOR)].map((fig) => ({
    module: fig.getAttribute("data-qa-module")!,
    span: fig.getAttribute("data-qa-span")!,
    issues: probe(fig),
  }));
}
