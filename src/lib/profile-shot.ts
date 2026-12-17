import { type Context, createContext, destroyContext, domToDataUrl } from "modern-screenshot";
import { IMAGE_PROXY_URL } from "@/lib/dashboard-server";

/** The widest a screenshot is (px); the thumbnails are at most 104 px wide. */
const SHOT_WIDTH = 320;
const SHOT_QUALITY = 0.8;
/** A proxied image that takes longer than this becomes blank. */
const FETCH_TIMEOUT_MS = 8000;

/**
 * Studio-only overlays stay out of a shot: whatever carries `data-shot-skip` (selection and hover outlines,
 * rulers, grid, drag ghosts, placeholders, hidden zones), plus the screen fold, hidden-zone badge and resize handles.
 */
const SKIPPED = "[data-shot-skip], [data-screen-fold], [data-hidden-zone], [data-resize-handle]";

export const keep = (node: Node): boolean => !(node instanceof Element && node.matches(SKIPPED));

/** What an image the proxy can't fetch becomes in a shot: a transparent pixel, not a blocked request. */
const BLANK = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";

const asDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/**
 * Images from other origins (cover art, Steam logos, a plugin's local image server) can't be read
 * across origins, so they go through the dashboard's image proxy, the same one Now Playing's tint uses.
 * Same-origin and data URLs take the library's own fetch.
 */
export async function fetchForShot(url: string): Promise<string | false> {
  let target: URL;
  try {
    target = new URL(url, location.href);
  } catch {
    return false;
  }
  if (target.origin === location.origin || !/^https?:$/.test(target.protocol)) return false;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(`${IMAGE_PROXY_URL}?url=${encodeURIComponent(target.href)}`, { signal: abort.signal });
    return res.ok ? await asDataUrl(await res.blob()) : BLANK;
  } catch {
    return BLANK;
  } finally {
    clearTimeout(timer);
  }
}

/** The copy of a page works this long at most before it lets the window draw and answer input. */
const SLICE_MS = 10;
/** Tries in slices; after these the page is copied in one go (a page that keeps changing would never be finished). */
const SLICED_TRIES = 4;

/** The page changed where it was being copied, so the copy may lack what came after: it is begun again. */
class PageChanged extends Error {}
/** The page no longer shows what the shot is of (another screen or page, a drag, gone from the window): there is nothing to copy any more. */
class ShotOver extends Error {}

/**
 * The two hooks that make the library's copy pause. Copying a page reads every style of every element, which froze the studio for over half a
 * second (seconds on a slow PC). The library walks from a node to its next sibling, so a node React took out during a pause would end the walk
 * there without a word: the last node seen must still be in the page after it, else `PageChanged`. And it reads each tag's own styles in a
 * frame it makes, which loads during the first pause and has no body for a moment: `ready` says when the copy can use it. `still`: whether the
 * page shows what the shot is of; a click during a pause can put another page in the same element. A hidden window has nobody to wait for, and
 * its timers run once a second: no pause there.
 */
export function slices({ ready, still }: { ready: () => boolean; still: () => boolean }, now: () => number = () => performance.now(), pause = () => new Promise<void>((resolve) => setTimeout(resolve))) {
  let last: Node | undefined;
  let began = now();
  return {
    filter(node: Node): boolean {
      last = node;
      return keep(node);
    },
    async onCloneEachNode(): Promise<void> {
      if (now() - began < SLICE_MS || document.hidden) return;
      do {
        await pause();
        if (!still()) throw new ShotOver("the page shows something else now");
      } while (!ready());
      if (last && !last.isConnected) throw new PageChanged("the page changed while it was copied");
      began = now();
    },
  };
}

/** Runs `take` in slices, again when the page changed under it, and at last in one go. */
export async function inSlices<T>(take: (sliced: boolean) => Promise<T>): Promise<T> {
  for (let n = 0; n < SLICED_TRIES; n++) {
    try {
      return await take(true);
    } catch (error) {
      if (!(error instanceof PageChanged)) throw error;
    }
  }
  return take(false);
}

/** Whether the frame the library reads a tag's own styles in (`context.sandbox`) can be used: there is none yet, or it has loaded. */
export function sandboxReady(sandbox: HTMLIFrameElement | undefined): boolean {
  const page = sandbox?.contentDocument;
  return !page || (page.readyState === "complete" && !!page.body);
}

/** The app's own faces (src/fonts.css). */
const OWN_FACES = /^["']?Geist( Mono)?["']?$/;

/**
 * Leaves the app's own faces out of a copy: a thumbnail draws them in the fallback. The library would find each file through a `<base>`
 * element, which the page's policy blocks, so it would ask for the wrong address; and eleven font files in every copy help nobody at 320 px.
 * `fontCssTexts` is what it keeps for a rule it has already read.
 */
export function leaveOutOwnFaces(fontCssTexts: Map<string, string>, sheets: Iterable<CSSStyleSheet> = document.styleSheets): void {
  for (const sheet of sheets) {
    let rules: Iterable<CSSRule>;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // another origin's
    }
    for (const rule of rules) if (rule instanceof CSSFontFaceRule && OWN_FACES.test(rule.style.getPropertyValue("font-family"))) fontCssTexts.set(rule.cssText, "/* the app's own */");
  }
}

/**
 * A page element as a small WebP data URL. `zoom` is the CSS zoom the element is drawn under (the studio
 * canvas), so the shot is of the page at its design size. Other-origin images go through the image proxy
 * (`fetchForShot`); `<canvas>` content is copied by the library. The window goes on meanwhile, so the caller says with `wanted` whether the
 * element still shows what the shot is of; it throws when that ends, or the element goes.
 */
export async function captureShot(page: HTMLElement, wanted: () => boolean, zoom = 1): Promise<string> {
  const still = () => page.isConnected && wanted();
  const box = page.getBoundingClientRect();
  const width = Math.round(box.width / zoom);
  const height = Math.round(box.height / zoom);
  const background = getComputedStyle(page).getPropertyValue("--background").trim();
  return inSlices(async (sliced) => {
    if (!still()) throw new ShotOver("the page shows something else now");
    let context: Context<HTMLElement> | undefined;
    const hooks = sliced ? slices({ ready: () => sandboxReady(context?.sandbox), still }) : { filter: keep };
    context = await createContext(page, {
      width,
      height,
      scale: Math.min(1, SHOT_WIDTH / width),
      type: "image/webp",
      quality: SHOT_QUALITY,
      backgroundColor: background ? `hsl(${background})` : null,
      style: { zoom: "1", margin: "0", outline: "none" },
      fetchFn: fetchForShot,
      ...hooks,
    });
    leaveOutOwnFaces(context.fontCssTexts);
    try {
      const shot = await domToDataUrl(context);
      if (!still()) throw new ShotOver("the page shows something else now");
      return shot;
    } finally {
      // the frame and the fetches of a copy given up go too
      destroyContext(context);
    }
  });
}
