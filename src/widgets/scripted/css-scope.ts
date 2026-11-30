// A scripted widget's own stylesheet (`view.css`): checked and scoped to the widget's boxes, so it styles its markup and kit nodes
// freely (layout and paint) but can't reach the rest of the page, load anything, or outlive the widget.
//
// The stylesheet is parsed by the theme packs' CSS reader (src/looks/css-syntax.ts), which refuses anything it can't read
// exactly, then rebuilt from the parsed rules only:
// - every rule sits inside `@scope ([data-scripted-kind="<id>"])`, in the `scripted` layer, below the app's own styles;
// - refused: `@import` and every at-rule but `@media`, `@supports` and `@keyframes`; `url()` anywhere; `position: fixed` and
//   `sticky`; `content` with `attr()` or `url()`; `behavior`, `-moz-binding`; `!important`;
// - `@keyframes` names are prefixed with the widget's own, and so are the names its `animation` declarations use;
// - under reduced motion, animations and transitions in the widget stop.

import { parseCss, type Rule, type Token, writeRules } from "@/looks/css-syntax";

/** A widget stylesheet is at most this many characters. */
export const CSS_MAX = 64 * 1024;

const REFUSED_PROPS = new Set(["behavior", "-moz-binding"]);

/** A short, CSS-safe tag for a widget kind's keyframes. */
function tagOf(kind: string): string {
  let h = 2166136261;
  for (let i = 0; i < kind.length; i++) h = Math.imul(h ^ kind.charCodeAt(i), 16777619);
  return `sw${(h >>> 0).toString(36)}`;
}

const attrValue = (s: string) => s.replace(/["\\]/g, "");

/** The scoped stylesheet, or the problems that refused it. */
export function scopeWidgetCss(kind: string, css: string): { css: string } | { issues: string[] } {
  if (css.length > CSS_MAX) return { issues: [`the stylesheet is longer than ${CSS_MAX} characters`] };
  const issues: string[] = [];
  const rules = parseCss(css, issues);
  if (issues.length) return { issues };
  const tag = tagOf(kind);
  const frames = new Set<string>();
  const collect = (list: Rule[]) => {
    for (const r of list) {
      if (r.at === "keyframes") {
        const name = r.prelude.find((t) => t.t === "ident" || t.t === "string");
        if (name) frames.add(name.v);
      }
      if (r.rules) collect(r.rules);
    }
  };
  collect(rules);
  const checkValue = (prop: string, value: Token[]) => {
    for (const t of value) {
      if (t.t === "url" || (t.t === "function" && /^(url|image-set|-webkit-image-set|image|src|element|expression)$/i.test(t.v))) issues.push(`${prop}: url() and images are not allowed; draw with kit nodes, markup or the canvas`);
      if (t.t === "delim" && t.v === "!") issues.push(`${prop}: !important is not allowed`);
    }
    if (prop === "position" && value.some((t) => t.t === "ident" && /^(fixed|sticky)$/i.test(t.v))) issues.push("position: fixed and sticky are not allowed");
    if (prop === "content" && value.some((t) => t.t === "function" && /^(attr|counter)$/i.test(t.v))) issues.push("content: attr() is not allowed");
    if (REFUSED_PROPS.has(prop)) issues.push(`${prop} is not allowed`);
  };
  const rename = (value: Token[]): Token[] => value.map((t) => (t.t === "ident" && frames.has(t.v) ? { ...t, v: `${tag}-${t.v}` } : t));
  const walk = (list: Rule[]): Rule[] =>
    list.map((r) => {
      if (r.at !== undefined && !["media", "supports", "keyframes"].includes(r.at)) {
        issues.push(`@${r.at} is not allowed`);
        return r;
      }
      if (r.at === "keyframes") {
        const prelude = r.prelude.map((t) => (t.t === "ident" || t.t === "string" ? { ...t, t: "ident" as const, v: `${tag}-${t.v}` } : t));
        return { ...r, prelude, rules: r.rules?.map((k) => ({ ...k, declarations: k.declarations?.map((d) => (checkValue(d.name, d.value), d)) })) };
      }
      if (r.rules) return { ...r, rules: walk(r.rules) };
      const declarations = r.declarations?.map((d) => {
        checkValue(d.name, d.value);
        return d.name === "animation" || d.name === "animation-name" ? { ...d, value: rename(d.value) } : d;
      });
      return { ...r, declarations };
    });
  const scoped = walk(rules);
  if (issues.length) return { issues: [...new Set(issues)] };
  const root = `[data-scripted-kind="${attrValue(kind)}"]`;
  const keyframes = scoped.filter((r) => r.at === "keyframes");
  const rest = scoped.filter((r) => r.at !== "keyframes");
  const motion = `@media (prefers-reduced-motion: reduce){${root} *,${root}{animation:none!important;transition:none!important}}`;
  return { css: `@layer scripted{${writeRules(keyframes)}@scope (${root}){${writeRules(rest)}}${motion}}` };
}

const mounted = new Map<string, HTMLStyleElement>();

/** Mounts a kind's scoped stylesheet once, for all its placements; a newer stylesheet for the same kind replaces it. */
export function mountWidgetCss(kind: string, css: string): void {
  let el = mounted.get(kind);
  if (!el) {
    el = document.createElement("style");
    el.dataset.scriptedCss = kind;
    document.head.appendChild(el);
    mounted.set(kind, el);
  }
  if (el.textContent !== css) el.textContent = css;
}
