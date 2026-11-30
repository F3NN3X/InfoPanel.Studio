// A scripted widget's free markup (the `html` node): parsed as an inert document, then rebuilt from an allow-list of elements and
// attributes, so nothing that can run, load or navigate survives. What stays is layout, text, inline SVG and the widget's own
// classes; style comes from its scoped widget.css (css-scope.ts), never a `style` attribute.
//
// - No script, no event attribute, no `style`, no link or form, no frame or embed, no `<use>` (it can pull in other documents).
// - `src` only on `<img>`, and only a path inside the package (rewritten to where the app serves it); no `href`/`xlink:href`.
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

export interface SanitizeOptions {
  /** Prefix for ids (one per placement). */
  scope: string;
  /** Where the package's files are served, ending in `/`. */
  assetBase: string;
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
      if (a.startsWith("on") || a === "style" || a.includes("href") || a.startsWith("xmlns:") || a.startsWith("xlink")) continue;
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
      made.setAttribute(attr.name, v.slice(0, 2000));
    }
    if (name === "button" && !made.hasAttribute("type")) made.setAttribute("type", "button");
    if (name === "img") made.setAttribute("draggable", "false");
    parent.appendChild(made);
    for (const kid of Array.from(el.childNodes)) copy(kid, made, svg, depth + 1);
  };
  for (const kid of Array.from(tpl.content.childNodes)) copy(kid, out, false, 0);
  return out;
}
