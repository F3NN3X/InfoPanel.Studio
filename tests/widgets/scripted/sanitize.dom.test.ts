// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { sanitizeMarkup } from "@/widgets/scripted/sanitize";

// Free markup keeps layout, text, SVG and the widget's handler names, and nothing that can run, load or navigate.

const clean = (html: string) => {
  const div = document.createElement("div");
  div.append(sanitizeMarkup(html, { scope: "p1", assetBase: "/api/packages/plugin.a.b/" }));
  return div.innerHTML;
};

describe("sanitizeMarkup", () => {
  it("drops scripts, event attributes, styles, links and frames", () => {
    const out = clean(
      `<div class="row" onclick="alert(1)" style="position:fixed"><script>alert(1)</script><a href="javascript:alert(1)">x</a><iframe src="https://e"></iframe><img src=x onerror=alert(1)><b>ok</b></div>`
    );
    expect(out).toBe('<div class="row">x<img draggable="false"><b>ok</b></div>');
  });

  it("keeps package images, rewritten to where they are served, and nothing else", () => {
    expect(clean('<img src="assets/a.png" alt="A">')).toBe('<img src="/api/packages/plugin.a.b/assets/a.png" alt="A" draggable="false">');
    expect(clean('<img src="https://evil.example/a.png">')).toBe('<img draggable="false">');
  });

  it("scopes ids and their url(#id) references, and drops other urls", () => {
    const out = clean('<svg viewBox="0 0 10 10"><defs><linearGradient id="g"></linearGradient></defs><rect fill="url(#g)" stroke="url(https://e/x)" width="10"></rect><use href="#g"></use></svg>');
    expect(out).toContain('id="p1-g"');
    expect(out).toContain('fill="url(#p1-g)"');
    expect(out).not.toContain("https://e");
    expect(out).not.toContain("<use");
  });

  it("keeps handler names and values, and refuses ones that aren't names", () => {
    expect(clean('<button data-on-click="pick" data-value="3">3</button>')).toBe('<button data-on-click="pick" data-value="3" type="button">3</button>');
    expect(clean('<button data-on-click="alert(1)">x</button>')).toBe('<button type="button">x</button>');
  });
});
