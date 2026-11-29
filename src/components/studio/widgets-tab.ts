/** The Widgets page's two tabs, the actions a link can ask of it, and the tab last used (a local flag, kept across reloads). */
export type WidgetsTab = "widgets" | "gauges";
export type WidgetsAction = "import-widget" | "import-gauge" | "older-versions" | "where";

export const WIDGETS_TAB_KEY = "studio.widgets.tab";

export function readWidgetsTab(): WidgetsTab {
  try {
    return localStorage.getItem(WIDGETS_TAB_KEY) === "gauges" ? "gauges" : "widgets";
  } catch {
    return "widgets";
  }
}

export function writeWidgetsTab(tab: WidgetsTab): void {
  try {
    localStorage.setItem(WIDGETS_TAB_KEY, tab);
  } catch {
    // Storage unavailable (private mode, quota): the tab holds for the session.
  }
}
