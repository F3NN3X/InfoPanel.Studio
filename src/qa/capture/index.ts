import { frameBox } from "@/qa/page/tools";
import { fromBase64, pngSize } from "./caps";
import { CAPTURE_MS, isQaWindow, NO_CAPTURE } from "./host";
import { drawMarkup, type Markup } from "./markup";
import { overlayOf, type Overlay } from "./overlay";

export { CAPTURE_MS, isQaWindow, NO_CAPTURE, QA_WINDOW } from "./host";

/**
 * `captureFrame`: one frame of the page as a PNG, at its real size and device pixel ratio, and which path made it (the v3 investigation's
 * D and Q5). In order:
 * - **native**, in the desktop app's Widget QA window on Windows: `qa_capture` (src-tauri/src/qa_window.rs), CDP `Page.captureScreenshot`
 *   clipped to the frame (`native`), or `CapturePreview` cropped to it (`native-preview`). Faithful to what the Studio's webview draws;
 * - **playwright**, under `npm run dev`: the dev server shoots the page's own address in headless Chromium (shot-dev.ts), the path
 *   tools/qa/report.mjs takes. It draws a second copy of the page from its address, with the frame's tweaks (overlay.ts) drawn on it;
 * - **none** anywhere else (a browser tab of the app, macOS, Linux): no image, and why. A DOM-to-image library is not offered: it gets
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
export function capturePathHere(dev = import.meta.env.DEV): "native" | "playwright" | undefined {
  if (isQaWindow()) return "native";
  return dev ? "playwright" : undefined;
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

async function playwrightShot(frameKey: string, tweaks: Overlay): Promise<{ png: Uint8Array; path: CapturePath }> {
  const res = await fetch("/__qa/shot", {
    method: "POST",
    headers: { "X-QA-Notes": "1", "Content-Type": "application/json" },
    body: JSON.stringify({ search: location.search, frameKey, dpr: devicePixelRatio, viewport: { w: innerWidth, h: innerHeight }, ...(tweaks.length ? { tweaks } : {}) }),
  });
  if (!res.ok) throw new Error((await res.text()) || `the dev server answered ${res.status}`);
  const shot = (await res.json()) as { png: string };
  return { png: fromBase64(shot.png), path: "playwright" };
}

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
    const shot = await timed(path === "native" ? nativeShot(box) : playwrightShot(frameKey, overlayOf(box)), timeoutMs, path === "native" ? "Widget QA's window" : "the dev server's capture");
    const png = markup && (markup.boxes?.length || markup.arrows?.length) ? await drawMarkup(shot.png, markup, cssWidth) : shot.png;
    const size = pngSize(png) ?? { width: 0, height: 0 };
    return { ok: true, png, path: shot.path, ...size, dpr: devicePixelRatio };
  } catch (e) {
    return { ok: false, why: `the ${path} capture failed: ${(e as Error).message}` };
  }
}

