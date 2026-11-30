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

describe("container queries and package fonts", () => {
  it("keeps @container inside the scope and serves a package font under a prefixed name", () => {
    const out = scopeWidgetCss(
      "plugin.f3nn3x.x",
      `@font-face { font-family: "Score"; src: url("assets/score.woff2") format("woff2"); font-weight: 700; }
       .n { font-family: Score, sans-serif; }
       @container (min-width: 400px) { .wide { display: grid; } }`,
      "/api/widgets/plugin.f3nn3x.x/",
    );
    expect("css" in out).toBe(true);
    const css = (out as { css: string }).css;
    expect(css).toMatch(/@font-face\{[^}]*url\(\/api\/widgets\/plugin\.f3nn3x\.x\/assets\/score\.woff2\)/);
    expect(css).toMatch(/font-family:"sw[a-z0-9]+-Score"/);
    expect(css).toMatch(/\.n\{font-family:"sw[a-z0-9]+-Score"/);
    expect(css).toMatch(/@scope \([^)]*\)\{.*@container \(min-width: ?400px\)\{\.wide/);
  });
  it("refuses a font from anywhere but the package's assets, and url() outside @font-face", () => {
    for (const bad of [
      `@font-face { font-family: X; src: url("https://fonts.example.com/x.woff2"); }`,
      `@font-face { font-family: X; src: url("../x.woff2"); }`,
      `@font-face { font-family: X; src: local("Arial"); }`,
      `.a { background: url("assets/x.png"); }`,
    ]) expect(scopeWidgetCss("plugin.a.b", bad, "/p/")).toHaveProperty("issues");
  });
});
