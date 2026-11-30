// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { ATTR_MAX, sanitizeMarkup, sanitizeStyle } from "@/widgets/scripted/sanitize";

// Free markup keeps layout, text, SVG and the widget's handler names, and nothing that can run, load or navigate.

const clean = (html: string) => {
  const div = document.createElement("div");
  div.append(sanitizeMarkup(html, { scope: "p1", assetBase: "/api/packages/plugin.a.b/" }));
  return div.innerHTML;
};

describe("sanitizeMarkup", () => {
  it("drops scripts, event attributes, styles that pin, links and frames", () => {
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

describe("style attributes and source: pictures", () => {
  it("keeps allowed style declarations and custom properties, and drops what loads, pins or escapes", () => {
    expect(sanitizeStyle("width: 40%; color: var(--w-accent); --pct: 40%; position: absolute; top: 0")).toBe(
      "width: 40%; color: var(--w-accent); --pct: 40%; position: absolute; top: 0",
    );
    expect(sanitizeStyle("position: fixed; background: url(https://e/x.png); color: red !important; behavior: x; width: expression(1)")).toBe("");
    expect(sanitizeStyle("background-image: image-set('x.png' 1x); height: 3px; color: \\72 ed")).toBe("height: 3px");
    expect(clean('<div style="width:50%;position:fixed">x</div>')).toBe('<div style="width: 50%">x</div>');
  });
  it("sends a source: picture through the app's image route, and drops it when the package has none", () => {
    const div = document.createElement("div");
    div.append(sanitizeMarkup('<img src="source:api/covers/1.jpg"><img src="source:https://img.example.com/a.png">', { scope: "p1", assetBase: "/p/", sourceImage: (p) => `/img?path=${encodeURIComponent(p)}` }));
    expect(div.innerHTML).toBe('<img src="/img?path=api%2Fcovers%2F1.jpg" draggable="false"><img src="/img?path=https%3A%2F%2Fimg.example.com%2Fa.png" draggable="false">');
    expect(clean('<img src="source:api/covers/1.jpg">')).toBe('<img draggable="false">');
  });

  it("keeps a chart line's geometry whole, and cuts any other long attribute", () => {
    const d = `M0 0${" L12.5,-3.25e1".repeat(600)} Z`;
    const points = "0,0 ".repeat(1000).trim();
    expect(d.length).toBeGreaterThan(ATTR_MAX);
    const svg = new DOMParser().parseFromString(clean(`<svg><path d="${d}"></path><polyline points="${points}"></polyline><text class="${"x".repeat(3000)}">t</text></svg>`), "text/html");
    expect(svg.querySelector("path")?.getAttribute("d")).toBe(d);
    expect(svg.querySelector("polyline")?.getAttribute("points")).toBe(points);
    expect(svg.querySelector("text")?.getAttribute("class")).toHaveLength(ATTR_MAX);
    // a d that holds anything but numbers and path commands is cut as before
    const odd = `M0 0 ${"L1 1 ".repeat(500)}x`;
    expect(new DOMParser().parseFromString(clean(`<svg><path d="${odd}"></path></svg>`), "text/html").querySelector("path")?.getAttribute("d")).toHaveLength(ATTR_MAX);
  });

  it("drops <use> with its content", () => {
    expect(clean('<svg><use href="#a"><circle r="1"></circle></use><rect width="1"></rect></svg>')).toBe('<svg><rect width="1"></rect></svg>');
  });
});
