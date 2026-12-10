import { formatQaUrl, samePanel, type QaUrl } from "@/qa/engine";

/**
 * The page's state is its URL (`?qa&w=…`, the engine's `parseQaUrl`/`formatQaUrl`). A change lands in history as the browser's Back
 * should see it: another widget or canvas is a new entry, a selection or a picker the same one. A change of data reloads the page: the
 * demo streams are installed before anything mounts.
 */
export type Navigation = "push" | "replace" | "reload";

export function navigationOf(prev: QaUrl, next: QaUrl): Navigation {
  if (prev.data !== next.data) return "reload";
  return prev.w !== next.w || prev.canvas !== next.canvas ? "push" : "replace";
}

/**
 * What a change leaves selected: a change of what is drawn (widget, canvas, Panel, layout, page) clears it unless the change sets it. A
 * free size is the widget's: another widget starts at its own default.
 */
export function applyPatch(prev: QaUrl, patch: Partial<QaUrl>): QaUrl {
  const { free: _, ...kept } = prev;
  const next = { ...(patch.w !== undefined && patch.w !== prev.w && !("free" in patch) ? kept : prev), ...patch };
  const panelMoved = !!prev.panel !== !!next.panel || (prev.panel && next.panel && !samePanel(prev.panel, next.panel));
  const moved = next.w !== prev.w || next.canvas !== prev.canvas || next.layout !== prev.layout || next.page !== prev.page || panelMoved;
  return moved && !("sel" in patch) ? { ...next, sel: "" } : next;
}

/** The address a state is at, on the page's own path, keeping its hash. */
export const hrefOf = (u: QaUrl, loc: Pick<Location, "pathname" | "hash"> = window.location): string => `${loc.pathname}${formatQaUrl(u)}${loc.hash}`;
