import { frameBox } from "@/qa/page/tools";
import { fromBase64, pngSize } from "./caps";
import { CAPTURE_ENDPOINT, CAPTURE_MS, isQaWindow, NO_CAPTURE, windowCapture } from "./host";
import { drawMarkup, type Markup } from "./markup";
import { overlayOf, type Overlay } from "./overlay";

export { CAPTURE_MS, isQaWindow, NO_CAPTURE, QA_WINDOW, setWindowCapture } from "./host";

/**
 * `captureFrame`: one frame of the page as a PNG, at its real size and device pixel ratio, and which path made it (the v3 investigation's
 * D and Q5). In order:
 * - **native**, in the desktop app's Widget QA window on Windows: `qa_capture` (src-tauri/src/qa_window.rs), CDP `Page.captureScreenshot`
 *   clipped to the frame (`native`), or `CapturePreview` cropped to it (`native-preview`). Faithful to what the Studio's webview draws;
 * - **playwright**, under `npm run dev`: the dev server shoots the page's own address in headless Chromium (shot-dev.ts), the path
 *   tools/qa/report.mjs takes. It draws a second copy of the page from its address, with the frame's tweaks (overlay.ts) drawn on it;
 * - **window**, in a browser tab of the desktop app on Windows (the server says so: `windowCapture`): the server opens or wakes the app's
 *   Widget QA window, brings it to this page's address and the frame's tweaks, and takes the frame natively there (qa_channel.rs
 *   `capture_in_window`). The tab keeps being the page the agent drives; only the picture is the window's, of the same state;
 * - **none** anywhere else (macOS, Linux, a server with no window): no image, and why. A DOM-to-image library is not offered: it gets
 *   fonts, pack-script canvases and `backdrop-filter` wrong, which is what Widget QA looks at.
 * The two paths differ by about 2.5 % of pixels on their own, so a before and after pair must come from one path: each image says which.
 * Every capture has a timeout (`CAPTURE_MS`): a suspended webview never answers.
 */

export type CapturePath = "native" | "native-preview" | "playwright";

export interface Captured {
  ok: true;
  png: Uint8Array;
  path: CapturePath;
  /** Device px. */
  width: number;
  height: number;
  dpr: number;
}

export interface NoCapture {
  ok: false;
  why: string;
}

export type Capture = Captured | NoCapture;

/** The path a capture takes here, if any. */
export function capturePathHere(dev = import.meta.env.DEV): "native" | "playwright" | "window" | undefined {
  if (isQaWindow()) return "native";
  if (dev) return "playwright";
  return windowCapture() ? "window" : undefined;
}

const frame = () => new Promise((r) => requestAnimationFrame(() => r(undefined)));

const timed = <T>(work: Promise<T>, ms: number, what: string): Promise<T> =>
  Promise.race([work, new Promise<T>((_, no) => setTimeout(() => no(new Error(`${what} did not answer in ${Math.round(ms / 1000)} s`)), ms))]);

async function nativeShot(box: HTMLElement): Promise<{ png: Uint8Array; path: CapturePath }> {
  // Widget QA's page does not scroll its document, only its canvases: the box's rect in the viewport is its rect in the document
  box.scrollIntoView({ block: "center", inline: "center" });
  await frame();
  await frame();
  const r = box.getBoundingClientRect();
  const { invoke } = await import("@tauri-apps/api/core");
  const shot = await invoke<{ png: string; path: CapturePath }>("qa_capture", { rect: { x: r.left, y: r.top, width: r.width, height: r.height, dpr: devicePixelRatio } });
  return { png: fromBase64(shot.png), path: shot.path };
}

/**
 * The page's address for a copy that takes its picture: without the rail screen (`view=`) and Compare's columns (`cmp=`, `cols=`), so the
 * copy opens on the canvas with its frames shown, not on a screen that hides them (a picture of that screen, at the frame's place).
 */
export function captureSearch(search: string): string {
  // the other parts stay as written: the window compares its levers with the tab's as text
  const kept = search.replace(/^\?/, "").split("&").filter((part) => part && !["view", "cmp", "cols"].includes(part.split("=")[0]));
  return `?${kept.join("&")}`;
}

async function playwrightShot(frameKey: string, tweaks: Overlay): Promise<{ png: Uint8Array; path: CapturePath }> {
  const res = await fetch("/__qa/shot", {
    method: "POST",
    headers: { "X-QA-Notes": "1", "Content-Type": "application/json" },
    body: JSON.stringify({ search: captureSearch(location.search), frameKey, dpr: devicePixelRatio, viewport: { w: innerWidth, h: innerHeight }, ...(tweaks.length ? { tweaks } : {}) }),
  });
  if (!res.ok) throw new Error((await res.text()) || `the dev server answered ${res.status}`);
  const shot = (await res.json()) as { png: string };
  return { png: fromBase64(shot.png), path: "playwright" };
}

async function windowShot(frameKey: string, tweaks: Overlay, timeoutMs: number): Promise<{ png: Uint8Array; path: CapturePath }> {
  const res = await fetch(CAPTURE_ENDPOINT, {
    method: "POST",
    headers: { "X-QA-Notes": "1", "Content-Type": "application/json" },
    body: JSON.stringify({ frameKey, search: captureSearch(location.search), timeoutMs: Math.round(timeoutMs), ...(tweaks.length ? { tweaks } : {}) }),
  });
  if (!res.ok) throw new Error((await res.text()) || `the app's server answered ${res.status}`);
  const shot = (await res.json()) as { png: string; path: CapturePath };
  return { png: fromBase64(shot.png), path: shot.path };
}

const PATH_NAME = { native: "Widget QA's window", playwright: "the dev server's capture", window: "Widget QA's window" } as const;

/**
 * The frame `frameKey` as a PNG, with `markup` (boxes and arrows in the frame's px) drawn on it, by the first path there is here; or why
 * there is no image.
 */
export async function captureFrame(frameKey: string, { markup, timeoutMs = CAPTURE_MS, dev = import.meta.env.DEV }: { markup?: Markup; timeoutMs?: number; dev?: boolean } = {}): Promise<Capture> {
  const path = capturePathHere(dev);
  if (!path) return { ok: false, why: NO_CAPTURE };
  const box = frameBox(frameKey);
  if (!box) return { ok: false, why: `${frameKey} is not drawn on the page now` };
  const cssWidth = box.getBoundingClientRect().width;
  try {
    const shot = await timed(path === "native" ? nativeShot(box) : path === "window" ? windowShot(frameKey, overlayOf(box), timeoutMs) : playwrightShot(frameKey, overlayOf(box)), timeoutMs, PATH_NAME[path]);
    const png = markup && (markup.boxes?.length || markup.arrows?.length) ? await drawMarkup(shot.png, markup, cssWidth) : shot.png;
    const size = pngSize(png) ?? { width: 0, height: 0 };
    return { ok: true, png, path: shot.path, ...size, dpr: devicePixelRatio };
  } catch (e) {
    return { ok: false, why: `the ${path} capture failed: ${(e as Error).message}` };
  }
}

