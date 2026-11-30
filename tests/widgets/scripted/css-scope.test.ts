import { describe, expect, it } from "vitest";
import { scopeWidgetCss } from "@/widgets/scripted/css-scope";

// A widget's stylesheet styles its own boxes only, loads nothing and can't pin itself over the page.

describe("scopeWidgetCss", () => {
  it("scopes every rule to the widget kind, in the scripted layer", () => {
    const out = scopeWidgetCss("plugin.a.b", ".row { display: flex; gap: 4px } @media (min-width: 400px) { .row { gap: 8px } }");
    if (!("css" in out)) throw new Error(out.issues.join());
    expect(out.css.startsWith("@layer scripted{")).toBe(true);
    expect(out.css).toContain('@scope ([data-scripted-kind="plugin.a.b"]){.row{display:flex;gap:4px;}@media (min-width: 400px){.row{gap:8px;}}}');
    expect(out.css).toContain("prefers-reduced-motion");
  });

  it("gives keyframes the kind's own names, in their animations too", () => {
    const out = scopeWidgetCss("plugin.a.b", "@keyframes pulse { from { opacity: 0 } to { opacity: 1 } } .dot { animation: pulse 1s infinite }");
    if (!("css" in out)) throw new Error(out.issues.join());
    const name = /@keyframes (sw[a-z0-9]+-pulse)/.exec(out.css)?.[1];
    expect(name).toBeTruthy();
    expect(out.css).toContain(`animation:${name} 1s infinite`);
    expect(out.css).not.toMatch(/animation:pulse/);
  });

  it("refuses what reaches out of the widget or loads anything", () => {
    for (const [css, why] of [
      ["@import 'x.css';", "@import"],
      [".a { background: url(https://evil.example/x.png) }", "url()"],
      [".a { background-image: image-set('x.png' 1x) }", "url()"],
      [".a { position: fixed }", "fixed"],
      [".a { content: attr(data-x) }", "attr()"],
      ["@font-face { font-family: x; src: local(x) }", "@font-face"],
      [".a { color: red !important }", "!important"],
    ] as const) {
      const out = scopeWidgetCss("plugin.a.b", css);
      expect("issues" in out && out.issues.join(" "), css).toContain(why);
    }
  });
});
