import { parsePanel, type Finding, type Panel, type QaUrl, type Summary } from "@/qa/engine";

/** A change asked of the page from outside: a Panel may come as its URL text (`1920x550/12x12`). */
export type QaSet = Partial<Omit<QaUrl, "panel">> & { panel?: Panel | string };

/**
 * The page's hooks for tests, the CLI and Claude (`window.__qa2`): its state (the URL's, with the Panel it draws on), a change made as a
 * control makes it, every finding it holds (each checked frame's and the notes on them) and Check all, which resolves to their counts.
 */
export interface Qa2 {
  state(): QaUrl & { panel: Panel };
  set(change: QaSet): void;
  findings(): Finding[];
  checkAll(): Promise<Summary>;
}

declare global {
  interface Window {
    __qa2?: Qa2;
  }
}

/** A change from outside as a patch: a Panel text that does not read is left out. */
export function patchOf(change: QaSet): Partial<QaUrl> {
  const { panel, ...rest } = change;
  const read = typeof panel === "string" ? parsePanel(panel) : panel;
  return read ? { ...rest, panel: read } : rest;
}
