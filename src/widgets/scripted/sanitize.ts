// A scripted widget's free markup (the `html` node): parsed as an inert document, then rebuilt from an allow-list of elements and
// attributes, so nothing that can run, load or navigate survives. What stays is layout, text, inline SVG, the widget's own classes
// and a `style` attribute rebuilt from an allow-list of layout and colour properties (`sanitizeStyle`); the rest of its style comes
// from its scoped widget.css (css-scope.ts).
//
// - No script, no event attribute, no link or form, no frame or embed, no `<use>` (it can pull in other documents).
// - An attribute keeps `ATTR_MAX` characters, except an SVG `d` or `points` made only of numbers and path commands, kept whole.
// - `style`: allowed properties and `--custom` properties only, never `url()`, `expression()`, `image-set()`, `@`, `\` or a comment,
//   and `position` only `static`, `relative` or `absolute`.
// - `src` only on `<img>`: a path inside the package (rewritten to where the app serves it), or `source:<path>` /
//   `source:https://…` for a picture on the connection or a connector host (the `images` grant, through the app's image route);
//   no `href`/`xlink:href`.
// - `id`s are prefixed with the placement's scope, and `url(#id)` references with them, so two placements' gradients never clash.
// - `data-on-click` / `data-on-input` / `data-on-change` name handlers in `define({ on })`, and `data-value` is the value a click
//   sends; render.tsx routes them. Other `data-` attributes and `aria-*` are kept as text.

const ELEMENTS = new Set([
  "div", "span", "p", "b", "i", "strong", "em", "small", "sub", "sup", "br", "hr", "ul", "ol", "li", "table", "thead", "tbody", "tfoot",
  "tr", "td", "th", "caption", "h1", "h2", "h3", "h4", "h5", "h6", "img", "figure", "figcaption", "section", "header", "footer", "button",
  "label", "progress", "meter", "time", "code", "pre", "mark",
  "svg", "g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon", "text", "tspan", "defs", "lineargradient",
  "radialgradient", "stop", "clippath", "mask", "pattern", "title", "desc",
]);

const COMMON = new Set(["class", "id", "title", "role", "dir", "lang", "tabindex"]);
const BY_ELEMENT: Record<string, ReadonlySet<string>> = {
  img: new Set(["src", "alt", "width", "height", "loading"]),
  td: new Set(["colspan", "rowspan"]),
  th: new Set(["colspan", "rowspan", "scope"]),
  progress: new Set(["value", "max"]),
  meter: new Set(["value", "min", "max", "low", "high", "optimum"]),
  time: new Set(["datetime"]),
  button: new Set(["type", "disabled"]),
};
const SVG_ATTRS = new Set([
  "viewbox", "width", "height", "x", "y", "x1", "x2", "y1", "y2", "cx", "cy", "r", "rx", "ry", "d", "points", "fill", "fill-opacity",
  "fill-rule", "stroke", "stroke-width", "stroke-opacity", "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "stroke-dashoffset",
  "opacity", "transform", "text-anchor", "dominant-baseline", "font-size", "font-weight", "offset", "stop-color", "stop-opacity",
  "gradientunits", "gradienttransform", "spreadmethod", "fx", "fy", "clip-path", "mask", "patternunits", "preserveaspectratio",
  "vector-effect", "pathlength", "dx", "dy", "clip-rule", "xmlns",
]);
/** Attributes whose value may hold `url(#id)`: references are rewritten to the scoped ids, and any other `url(...)` is dropped. */
const URL_ATTRS = new Set(["fill", "stroke", "clip-path", "mask"]);
const EVENTS = new Set(["data-on-click", "data-on-input", "data-on-change"]);
const HANDLER = /^[A-Za-z_$][A-Za-z0-9_$]{0,47}$/;
const ASSET = /^(?![/\\])(?!.*\.\.)[A-Za-z0-9._/-]{1,200}\.(png|jpg|jpeg|webp|gif|svg)$/;
const SVG_NS = "http://www.w3.org/2000/svg";
/** The longest attribute value kept; the rest is cut. A path's `d` and a polyline's `points` are kept whole (`PATH_DATA`, `POINTS`). */
export const ATTR_MAX = 2000;
const PATH_DATA = /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,+\-\s]*$/;
const POINTS = /^[0-9eE.,+\-\s]*$/;

/** What a `style` attribute may set: layout, box, type and colour. Anything that loads, positions outside the box or animates by name is out. */
const STYLE_PROPS = new Set([
  "color", "background-color", "background", "background-image", "background-size", "background-position", "background-repeat", "opacity",
  "width", "height", "min-width", "min-height", "max-width", "max-height", "aspect-ratio", "box-sizing",
  "display", "flex", "flex-grow", "flex-shrink", "flex-basis", "flex-direction", "flex-wrap", "flex-flow", "order",
  "grid", "grid-template", "grid-template-columns", "grid-template-rows", "grid-template-areas", "grid-column", "grid-row", "grid-area",
  "grid-auto-flow", "grid-auto-columns", "grid-auto-rows", "gap", "row-gap", "column-gap",
  "align-items", "align-self", "align-content", "justify-content", "justify-items", "justify-self", "place-items", "place-content", "place-self",
  "margin", "margin-top", "margin-right", "margin-bottom", "margin-left", "margin-inline", "margin-block",
  "padding", "padding-top", "padding-right", "padding-bottom", "padding-left", "padding-inline", "padding-block",
  "border", "border-top", "border-right", "border-bottom", "border-left", "border-color", "border-width", "border-style", "border-radius",
  "outline", "box-shadow", "overflow", "overflow-x", "overflow-y", "visibility",
  "position", "top", "right", "bottom", "left", "inset", "z-index",
  "font-size", "font-weight", "font-style", "font-family", "font-variant-numeric", "line-height", "letter-spacing", "text-align",
  "text-transform", "text-overflow", "text-decoration", "text-shadow", "white-space", "word-break", "overflow-wrap", "vertical-align",
  "transform", "transform-origin", "transition", "filter", "object-fit", "object-position", "mix-blend-mode",
  "fill", "stroke", "stroke-width", "stroke-dasharray", "stroke-dashoffset", "stroke-linecap",
]);
const STYLE_BAD = /url\s*\(|expression\s*\(|image-set\s*\(|element\s*\(|javascript:|@|\\|\/\*|<|>/i;

/** A `style` attribute rebuilt from its allowed declarations (empty: none survived). */
export function sanitizeStyle(style: string): string {
  const out: string[] = [];
  for (const decl of style.slice(0, 2000).split(";")) {
    const at = decl.indexOf(":");
    if (at < 0) continue;
    const prop = decl.slice(0, at).trim().toLowerCase();
    const value = decl.slice(at + 1).trim();
    if (!value || STYLE_BAD.test(value) || /!\s*important/i.test(value)) continue;
    const custom = /^--[a-z0-9-]{1,40}$/.test(prop);
    if (!custom && !STYLE_PROPS.has(prop)) continue;
    if (prop === "position" && !/^(static|relative|absolute)$/i.test(value)) continue;
    out.push(`${prop}: ${value}`);
    if (out.length >= 40) break;
  }
  return out.join("; ");
}

export interface SanitizeOptions {
  /** Prefix for ids (one per placement). */
  scope: string;
  /** Where the package's files are served, ending in `/`. */
  assetBase: string;
  /** The app's image route for a `source:` picture (PackageWidget, when the package has the `images` grant); none: dropped. */
  sourceImage?: (path: string) => string;
}

/** The markup as a fragment of safe nodes, made in `doc` (the page's document, so the nodes can be attached). */
export function sanitizeMarkup(html: string, opts: SanitizeOptions, doc: Document = document): DocumentFragment {
  // A <template> parses without running anything or loading images; its content is inert until adopted.
  const tpl = doc.createElement("template");
  tpl.innerHTML = html;
  const out = doc.createDocumentFragment();
  const ids = (v: string) => v.replace(/url\(\s*#([A-Za-z][\w-]{0,63})\s*\)/g, (_, id: string) => `url(#${opts.scope}-${id})`);
  const copy = (src: Node, parent: Node, inSvg: boolean, depth: number) => {
    if (depth > 32) return;
    if (src.nodeType === 3) {
      parent.appendChild(doc.createTextNode(src.textContent ?? ""));
      return;
    }
    if (src.nodeType !== 1) return;
    const el = src as Element;
    const name = el.localName.toLowerCase();
    if (!ELEMENTS.has(name)) {
      // Unknown or refused elements go, and their content with them when it could be code or a document of its own.
      if (["script", "style", "template", "iframe", "object", "embed", "noscript", "foreignobject", "use", "math"].includes(name)) return;
      for (const kid of Array.from(el.childNodes)) copy(kid, parent, inSvg, depth + 1);
      return;
    }
    const svg = inSvg || name === "svg";
    const made = svg ? doc.createElementNS(SVG_NS, el.localName) : doc.createElement(name);
    for (const attr of Array.from(el.attributes)) {
      const a = attr.name.toLowerCase();
      const v = attr.value;
      if (a.startsWith("on") || a.includes("href") || a.startsWith("xmlns:") || a.startsWith("xlink")) continue;
      if (a === "style") {
        const clean = sanitizeStyle(ids(v));
        if (clean) made.setAttribute("style", clean);
        continue;
      }
      if (EVENTS.has(a)) {
        if (HANDLER.test(v)) made.setAttribute(a, v);
        continue;
      }
      if (a === "data-value" || (a.startsWith("data-") && /^data-[a-z0-9-]{1,32}$/.test(a)) || /^aria-[a-z]{1,24}$/.test(a)) {
        made.setAttribute(a, v.slice(0, 200));
        continue;
      }
      if (a === "id") {
        if (/^[A-Za-z][\w-]{0,63}$/.test(v)) made.setAttribute("id", `${opts.scope}-${v}`);
        continue;
      }
      if (a === "src") {
        if (name === "img" && ASSET.test(v)) made.setAttribute("src", opts.assetBase + v);
        else if (name === "img" && v.startsWith("source:") && v.length <= 600 && opts.sourceImage) made.setAttribute("src", opts.sourceImage(v.slice(7)));
        continue;
      }
      const allowed = COMMON.has(a) || BY_ELEMENT[name]?.has(a) || (svg && SVG_ATTRS.has(a));
      if (!allowed) continue;
      if (URL_ATTRS.has(a) || a === "transform") {
        const scoped = ids(v);
        if (/url\(/i.test(scoped.replace(/url\(#[\w-]+\)/g, ""))) continue;
        made.setAttribute(attr.name, scoped);
        continue;
      }
      if (/url\(|javascript:|expression\(/i.test(v)) continue;
      // a chart line's geometry is kept whole (the markup's own cap bounds it): numbers and path commands only, nothing to load
      if (svg && ((a === "d" && PATH_DATA.test(v)) || (a === "points" && POINTS.test(v)))) {
        made.setAttribute(attr.name, v);
        continue;
      }
      made.setAttribute(attr.name, v.slice(0, ATTR_MAX));
    }
    if (name === "button" && !made.hasAttribute("type")) made.setAttribute("type", "button");
    if (name === "img") made.setAttribute("draggable", "false");
    parent.appendChild(made);
    for (const kid of Array.from(el.childNodes)) copy(kid, made, svg, depth + 1);
  };
  for (const kid of Array.from(tpl.content.childNodes)) copy(kid, out, false, 0);
  return out;
}
