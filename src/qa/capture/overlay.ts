/**
 * A frame's tweaks (4.3) as another copy of the page can draw them: the dev server's Playwright copy (shot-dev.ts) and the desktop app's QA
 * window taking a picture for a tab (`captureFrame`'s `window` path) draw the page from its address, which carries no tweak. Each tweaked
 * element (`data-qa2-tweak`) is named by its path of child indexes from the frame's box and its part, with its whole inline style as the
 * Tweak panel left it; the copy finds the same element, checks it is the same part, and wears that style. Pure DOM, no imports: the Vite
 * config loads it through shot-dev.ts.
 */

export interface OverlayEntry {
  /** The element's child indexes from the frame's box down (`[]`: the box itself). */
  path: number[];
  /** Its `data-part`, or its tag: a copy that draws another element there is refused. */
  part: string;
  /** Its `style` attribute, tweaks included. */
  style: string;
}

export type Overlay = OverlayEntry[];

/** Most tweaked elements, depth of a path and length of a style an overlay carries (a tweak holds at most 24 changes). */
export const OVERLAY_MAX = 24;
export const OVERLAY_DEPTH_MAX = 64;
export const OVERLAY_STYLE_MAX = 2000;
const TWEAKED = "[data-qa2-tweak]";

const partOf = (el: Element): string => el.getAttribute("data-part") ?? el.tagName.toLowerCase();

/** `el`'s child indexes from `box` down; `el` not in `box`: none. */
function pathOf(box: Element, el: Element): number[] | undefined {
  const path: number[] = [];
  for (let at = el; at !== box; at = at.parentElement!) {
    if (!at.parentElement) return undefined;
    path.unshift([...at.parentElement.children].indexOf(at));
  }
  return path;
}

/** The tweaks drawn on `box`'s frame now; none: `[]`. */
export function overlayOf(box: Element): Overlay {
  const tweaked = [...(box.matches(TWEAKED) ? [box] : []), ...box.querySelectorAll(TWEAKED)];
  return tweaked.slice(0, OVERLAY_MAX).flatMap((el) => {
    const path = pathOf(box, el);
    return path ? [{ path, part: partOf(el), style: el.getAttribute("style") ?? "" }] : [];
  });
}

/** What is wrong with an overlay as a request carries it; none: `undefined`. */
export function overlayProblem(o: unknown): string | undefined {
  if (!Array.isArray(o) || o.length > OVERLAY_MAX) return `tweaks is a list of at most ${OVERLAY_MAX} elements`;
  for (const e of o) {
    const ok =
      !!e &&
      typeof e === "object" &&
      Object.keys(e).length === 3 &&
      Array.isArray(e.path) &&
      e.path.length <= OVERLAY_DEPTH_MAX &&
      e.path.every((i: unknown) => Number.isInteger(i) && (i as number) >= 0 && (i as number) < 10_000) &&
      typeof e.part === "string" &&
      e.part.length > 0 &&
      e.part.length <= 120 &&
      typeof e.style === "string" &&
      e.style.length <= OVERLAY_STYLE_MAX;
    if (!ok) return "a tweak is { path, part, style }: child indexes, a part name and an inline style";
  }
  return undefined;
}

/**
 * Draws `overlay` on `box`: each element found by its path, if it is the same part, wears the style. Either all of it is drawn and
 * `undo` puts each element back as it was, or none is and it says why.
 */
export function applyOverlay(box: Element, overlay: Overlay): { undo: () => void } | { problem: string } {
  const found: [Element, OverlayEntry][] = [];
  for (const e of overlay) {
    let el: Element | undefined = box;
    for (const i of e.path) el = el?.children[i];
    if (!el || partOf(el) !== e.part) return { problem: `the tweaked ${e.part} is not drawn the same way here` };
    found.push([el, e]);
  }
  const was = found.map(([el]) => [el, el.getAttribute("style"), el.hasAttribute("data-qa2-tweak")] as const);
  for (const [el, e] of found) {
    el.setAttribute("style", e.style);
    el.setAttribute("data-qa2-tweak", "");
  }
  return {
    undo: () => {
      for (const [el, style, tweaked] of was) {
        if (style === null) el.removeAttribute("style");
        else el.setAttribute("style", style);
        if (!tweaked) el.removeAttribute("data-qa2-tweak");
      }
    },
  };
}
