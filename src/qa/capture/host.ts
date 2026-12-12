/** Where a capture can be taken: the desktop app's Widget QA window, and what a page anywhere else says (index.ts). No imports, so the
 * channel can ask without loading the capture code. */

/** The most one frame's capture may take (the Playwright path's browser start included). */
export const CAPTURE_MS = 15_000;

/** The desktop app's Widget QA window (qa_window.rs `QA`). */
export const QA_WINDOW = "qa";
export const NO_CAPTURE = "no image here: open Widget QA in the desktop app on Windows (Studio → Widget QA), or run the repro command in the repo";

interface TauriWindow {
  __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } };
}

/** Whether this page is the desktop app's Widget QA window. */
export const isQaWindow = (): boolean => typeof window !== "undefined" && (window as TauriWindow).__TAURI_INTERNALS__?.metadata?.currentWindow?.label === QA_WINDOW;

