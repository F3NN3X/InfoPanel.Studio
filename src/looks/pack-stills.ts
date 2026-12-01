// Pack images on the cards (a material's `background`, pack.css): where they are served from, and the still copy an animated SVG is
// drawn as where the screen allows no motion. The loader makes the still from the file it already read and checked (`svgStill`), and
// writes the moving file's URL as `var(--wp-still-<hash>, url(<moving>))`; while the screen's Effects are below Full, in lite mode or
// under reduced motion the page root carries `data-pack-still` (use-performance.tsx) and the pack's sheet sets every such variable to
// its still. Stage layers keep their own still copy (motion-still.ts): they are drawn by the app, not by CSS.
import { packPath } from "./pack-urls";
import { svgAnimated, svgIssue, svgStill } from "./pack-safety";

/** A file the loader read: its path in the pack and its bytes. */
interface FileLike {
  path: string;
  bytes?: Uint8Array;
}

/** The variable an animated image's URL is read through (a short stable hash of the URL). */
export function stillVar(url: string): string {
  let h = 5381;
  for (let i = 0; i < url.length; i++) h = ((h << 5) + h + url.charCodeAt(i)) >>> 0;
  return `--wp-still-${h.toString(36)}`;
}

/** The still copy of every animated SVG among `files`, by the URL it is served at under `root` (the pack folder's URL, ending in `/`). */
export function stillsOf(files: readonly FileLike[] | undefined, root: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!Array.isArray(files)) return out;
  const dec = new TextDecoder();
  for (const f of files) {
    if (!f.bytes || !/\.svg$/i.test(f.path)) continue;
    const text = dec.decode(f.bytes);
    if (!svgAnimated(text) || svgIssue(text)) continue;
    out[root + packPath(f.path)] = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgStill(text))}`;
  }
  return out;
}

/** The root rule that swaps every animated image of a pack for its still while the page allows no motion; "" for a pack with none. */
export function stillRules(stills: Readonly<Record<string, string>>): string {
  const decls = Object.entries(stills).map(([url, still]) => `${stillVar(url)}:url("${still}");`);
  return decls.length ? `:root[data-pack-still]{${decls.join("")}}` : "";
}

const URL_CALL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s"']*))\s*\)/g;

/** CSS text with each `url()` of an animated image read through its still variable (`var(--wp-still-…, url(…))`). */
export function throughStills(css: string, stills: Readonly<Record<string, string>>): string {
  if (!Object.keys(stills).length) return css;
  return css.replace(URL_CALL, (whole, dq: string | undefined, sq: string | undefined, bare: string | undefined) => {
    const url = dq ?? sq ?? bare ?? "";
    return Object.hasOwn(stills, url) ? `var(${stillVar(url)}, ${whole})` : whole;
  });
}

/** A material's paint with each pack-relative `url()` (the validator passed only those) as served under `root`. */
export function servedUrls(css: string, root: string): string {
  return css.replace(URL_CALL, (_whole, dq: string | undefined, sq: string | undefined, bare: string | undefined) => `url("${root}${packPath(dq ?? sq ?? bare ?? "")}")`);
}
