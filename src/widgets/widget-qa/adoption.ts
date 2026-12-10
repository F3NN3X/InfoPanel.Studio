import { checkAdoption, type CheckOptions, type FrameFlags } from "@/qa/engine/adoption";

export * from "@/qa/engine/adoption";

/** The QA page's frames the check reads, and what each is: a widget's span, view or layout, a screen view's zone, or a surface. */
export const ADOPTION_SELECTOR = "figure[data-qa-module], figure[data-qa-view], figure[data-qa-layout], figure[data-qa-zone], [data-qa-surface]";

const frameName = (fig: Element): string => {
  const surface = fig.getAttribute("data-qa-surface");
  if (surface) return `surface:${surface}`;
  const view = fig.getAttribute("data-qa-view");
  if (view) return `${fig.getAttribute("data-qa-view-of")} view:${view}`;
  const layout = fig.getAttribute("data-qa-layout");
  if (layout) return `${fig.getAttribute("data-qa-layout-of")} layout:${layout}`;
  const zone = fig.getAttribute("data-qa-zone");
  if (zone) return `${fig.getAttribute("data-qa-widget")} zone:${zone}`;
  return `${fig.getAttribute("data-qa-module")} ${fig.getAttribute("data-qa-span")}`;
};

/** Every frame on the page with what it flags (none: an empty list); `only`: the frames whose name starts with it (`surface:rail`). */
export function adoptionReport(o: Omit<CheckOptions, "chrome">, only = ""): FrameFlags[] {
  return [...document.querySelectorAll(ADOPTION_SELECTOR)].filter((fig) => frameName(fig).startsWith(only)).map((fig) => {
    const root = fig.querySelector("[data-qa-box]") ?? fig;
    return { frame: frameName(fig), flags: checkAdoption(root, { ...o, chrome: fig.hasAttribute("data-qa-chrome") }) };
  });
}
