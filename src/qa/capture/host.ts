/** Where a capture can be taken: the desktop app's Widget QA window, and what a page anywhere else says (index.ts). No imports, so the
 * channel can ask without loading the capture code. */

/** The most one frame's capture may take (the Playwright path's browser start included). */
export const CAPTURE_MS = 15_000;

/** The desktop app's Widget QA window (qa_window.rs `QA`). */
export const QA_WINDOW = "qa";
export const NO_CAPTURE = "no image here: open Widget QA in the desktop app on Windows (Settings > Diagnostics), or run the repro command in the repo";

interface TauriWindow {
  __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } };
}

/** Where a tab of the app asks for a picture taken in the app's Widget QA window (sidegrid-server qa_channel.rs `capture_in_window`). */
export const CAPTURE_ENDPOINT = "/api/qa/capture";

let windowCaptures = false;
/** The app's server takes a tab's pictures in its Widget QA window: its stream's hello says so (the desktop app on Windows). */
export const setWindowCapture = (on: boolean): void => void (windowCaptures = on);
export const windowCapture = (): boolean => windowCaptures;

/** Whether this page is the desktop app's Widget QA window. */
export const isQaWindow = (): boolean => typeof window !== "undefined" && (window as TauriWindow).__TAURI_INTERNALS__?.metadata?.currentWindow?.label === QA_WINDOW;

