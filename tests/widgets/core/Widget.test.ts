import { createElement as h } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { STANDARD_DEFAULTS } from "@/modules/standard-settings";
import { SKINS, SKIN_NAMES, SkinCtx } from "@/widgets/core/theme";
import { skinContext } from "@/widgets/core/look";
import { CompactView, StudioView } from "@/widgets/core/views";
import { ButtonTile } from "@/widgets/core/button-tile";
import { LedLadder, Num, Ring, Spark } from "@/widgets/core/primitives";
import { chromeOf } from "@/modules/standard-settings";
import { Widget, type LayoutBox } from "@/widgets/core/Widget";
import { CardLayer } from "@/widgets/core/card-frame";
import type { Compact, Shape, Studio, Tier } from "@/widgets/core/types";
import { CHIP_TINT, OSD_TINT, WASH_TINT, readableInks } from "@/looks/contract";
import { STATUS_LIGHT, contrastOf, oklabMix, overHex } from "@/looks/status";

const compact: Compact = { label: "CPU", value: 62.5, d: 1, unit: "%", pct: 62.5, hist: [10, 40, 30, 62], icon: "memory", sub: "8 cores" };
const studio: Studio = { label: "CPU", value: 62.5, unit: "%", pct: 62.5, live: true, rows: [{ n: "Core 0", v: "40%", pct: 40, dot: true }] };
const body = (b: LayoutBox) => h("span", null, `${b.size} ${b.shape}`);

describe("Widget smoke render", () => {
  it("has skins to render", () => {
    expect(SKIN_NAMES.length).toBeGreaterThan(0);
  });

  const draw = (skin: string, variant: "default" | "studio", size: Tier) =>
    // biome-ignore lint/correctness/noChildrenProp: the Widget takes a render function as children.
    renderToString(h(Widget, { skin, variant, size, title: "System", icon: "dashboard", compact, studio, surface: "auto", children: body }));

  it.each(SKIN_NAMES)("%s renders with its title", (skin) => {
    const html = draw(skin, "default", "lg");
    expect(html).toContain("--w-accent");
    expect(html).toContain("System");
  });

  it("renders the studio variant and the smallest tier", () => {
    for (const [variant, size] of [["studio", "lg"], ["default", "xs"], ["studio", "xs"]] as const) expect(draw("default", variant, size)).toContain("--w-accent");
  });
});

describe("Widget look", () => {
  const render = (look: Record<string, string | number | boolean>, extra: Record<string, unknown> = {}) =>
    // biome-ignore lint/correctness/noChildrenProp: the Widget takes a render function as children.
    renderToString(h(Widget, { title: "Template title", icon: "memory", size: "lg", children: body, look: { ...STANDARD_DEFAULTS, ...look }, ...extra }));

  it("takes the theme corner radius unless the look sets one, whatever the skin", () => {
    expect(render({}, { skin: "brutal" })).toContain("border-radius:var(--radius, 1rem)");
    expect(render({ radius: "12" }, { skin: "macos" })).toContain("border-radius:12px");
  });

  it("inks a card with its tone where a level's text colours would not read on it (docs/theming.md)", () => {
    // navy on near-black and white on near-white: under 3:1 and 2:1, so the tone's ink stands
    const dark = render({ surface: "glass", textColor: "#1e2240", mutedColor: "#202020" });
    expect(dark).toContain("--w-fg:#f4f4f5");
    expect(dark).toContain("--w-muted:#a1a1aa");
    expect(dark).not.toContain("#1e2240");
    const light = render({ surface: "matte-light", textColor: "#ffffff" });
    expect(light).toContain("--w-fg:#18181b");
  });

  it("sets the whole token contract on every card (docs/theming.md)", async () => {
    const { CONTRACT_TOKENS } = await import("@/looks/contract");
    for (const surface of ["glass", "matte-light", "theme", "solid"]) {
      const html = render({ surface });
      for (const token of CONTRACT_TOKENS) expect(html, `${surface} ${token}`).toContain(`${token}:`);
    }
  });

  it("carries the text colour override on a legacy surface: the shell's text variables", () => {
    const html = render({ surface: "matte-light", textColor: "#ff0000", mutedColor: "#2f7a2f" });
    expect(html).toContain("--w-fg:#ff0000");
    expect(html).toContain("--w-muted:#2f7a2f");
    expect(html).not.toContain("--wp-fg");
    expect(html).not.toContain("--wp-muted");
    expect(html).toContain("color:var(--w-fg)");
  });

  it("fades the card and blurs behind it from the look's opacity and blur", () => {
    const html = render({ surface: "glass", surfaceOpacity: 40, blur: "16" });
    // The shell writes its material as --w-mat-* variables; the [data-mat] rule in index.css paints them.
    expect(html).toContain("--w-mat-blur:blur(min(16px, var(--wp-blur-cap, 16px)))");
    expect(render({ surface: "solid", surfaceOpacity: 40, blur: "8" })).toContain("blur(min(8px, var(--wp-blur-cap, 8px)))");
  });

  it("renders the default glass surface and the forced layout tier", () => {
    const html = render({ layout: "simple" }, { size: undefined });
    expect(html).toContain("xs box");
    expect(html).toContain("linear-gradient(155deg, rgba(24, 24, 27, 0.85)");
  });

  it("applies title, accent, text colours, zoom, padding and custom CSS", () => {
    const html = render({ label: "My CPU", accent: "#ff0000", textColor: "#f0d0ff", scale: 150, padding: "8", customCss: ":scope { outline: 1px solid red }" }, { skin: "synth" });
    expect(html).toContain("My CPU");
    expect(html).not.toContain("Template title");
    expect(html).toContain("--w-accent:#ff0000");
    expect(html).toContain("--w-fg:#f0d0ff");
    expect(html).toContain("zoom:1.5");
    expect(html).toContain("padding:5.33px");
    expect(html).toContain("@scope");
    expect(html).toContain("data-wp-scope");
  });

  it("shows the background image and keeps the skin accent without an explicit one", () => {
    const html = render({ background: "/bg.png", backgroundOn: true }, { skin: "synth" });
    expect(html).toContain('src="/bg.png"');
    expect(html).toContain("--w-accent:#ff4fd8");
  });

  it("treats an empty surface as unset", () => {
    expect(render({ surface: "" }, { surface: "solid" })).toContain("#141418");
  });

  it("renders the legacy light material with dark text", () => {
    const html = render({ surface: "matte-light" });
    expect(html).toContain("--w-fg:#18181b");
    expect(html).toContain("rgb(244, 244, 245)");
  });

  it("marks a light card with data-mode and its status variables, darkens a failing accent, and gives a dark card the dark status set (D3, D27; docs/theming.md: every card carries the whole contract)", () => {
    const light = render({ surface: "matte-light" });
    expect(light).toContain('data-mode="light"');
    // the light set's green, moved only as far as it must be to read on the card and the grounds it paints (its panel, its wash, its chip)
    const ok = /--w-ok:(#[\da-f]{6})/i.exec(light)![1];
    expect(ok).toBe(readableInks({ "--w-fg": "#18181b", "--w-ok": STATUS_LIGHT.ok }, "#f4f4f5")["--w-ok"]);
    for (const ground of ["#f4f4f5", oklabMix("#f4f4f5", "#18181b", OSD_TINT)!, overHex("#f4f4f5", "#18181b", WASH_TINT)!, overHex("#f4f4f5", ok, CHIP_TINT)!])
      expect(contrastOf(ok, ground)!).toBeGreaterThanOrEqual(4.5);
    expect(light).toContain("--w-accent:#27795d");
    expect(light).not.toContain("--accent:#34d399");
    expect(render({ surface: "matte-light", accent: "#ac8ff8" })).toContain("--w-accent:#ac8ff8");
    const dark = render({ surface: "glass" });
    expect(dark).not.toContain("data-mode");
    expect(dark).toContain("--w-accent:#34d399");
    expect(dark).toContain("--w-ok:#3CC97F");
  });

  it("hands the shell's status variables to a LedLadder on a light card only: a theme card on a dark page keeps the literals (G1)", () => {
    const ladder = (surface: string) =>
      // biome-ignore lint/correctness/noChildrenProp: the Widget takes a render function as children.
      renderToString(h(Widget, { title: "T", icon: "memory", size: "lg", look: { ...STANDARD_DEFAULTS, surface }, children: () => h(LedLadder, { value: 100, n: 10 }) }));
    expect(ladder("matte-light")).toContain("var(--w-warn, #EDB232)");
    for (const dark of ["theme", "glass"]) {
      expect(ladder(dark)).not.toContain("var(--w-warn, #EDB232)");
      expect(ladder(dark)).toContain("background:#EDB232");
    }
  });

  it("takes a Look's status colours over the mode's own (L33)", () => {
    // a colour that reads on the card and its OSD panel stays as written; one just short of it is moved only as far as it must be
    const html = render({ surface: "matte-light", warn: "#7A4F00", crit: "#A8340F" });
    expect(html).toContain("--w-warn:#7A4F00");
    expect(html).toContain("--w-crit:#A8340F");
  });
});

describe("views", () => {
  const ctx = skinContext("default");
  const inCtx = (el: ReturnType<typeof h>) => renderToString(h(SkinCtx.Provider, { value: ctx }, el));

  it("renders CompactView for every shape and kind", () => {
    const shapes: [Shape, number, number][] = [["tile", 150, 150], ["tile", 110, 110], ["strip", 420, 120], ["column", 120, 300]];
    for (const [shape, w, hh] of shapes)
      for (const kind of ["spark", "bar", "ring", "text", "value"] as const) {
        const html = inCtx(h(CompactView, { c: { ...compact, kind }, shape, w, h: hh }));
        expect(html).toContain("CPU");
      }
    expect(inCtx(h(CompactView, { c: { ...compact, img: "/a.png" }, shape: "tile", w: 150, h: 150 }))).toContain("/a.png");
  });

  it("sets a one-row strip's label beside its value, without the sub line, with a text value in a priority row", () => {
    const low = inCtx(h(CompactView, { c: { ...compact, kind: "value" }, shape: "strip", w: 315, h: 42 }));
    expect(low).toContain("CPU");
    expect(low).not.toContain("flex-col gap-1.5");
    expect(low).not.toContain("8 cores");
    expect(inCtx(h(CompactView, { c: { ...compact, kind: "value" }, shape: "strip", w: 315, h: 87 }))).toContain("8 cores");
    const track = { label: "Spotify", value: "Sample Track", kind: "text" as const, pct: 40, img: "/a.png" };
    // the text value sits in a priority row (the label and the bar go first, measured on the client); a static render has no widths, so it keeps them all, once
    for (const w of [156, 475]) {
      const row = inCtx(h(CompactView, { c: track, shape: "strip", w, h: 42 }));
      expect(row, `${w}`).toContain('data-part="label"');
      expect(row, `${w}`).toContain("Sample Track");
      expect(row, `${w}`).toContain("data-ip-item");
      expect(row, `${w}`).not.toContain("data-qa-measure");
    }
  });

  it("draws a card 56 px and taller as before: the word unit on its own line under the value, the sub line, no row title", () => {
    const counted: Compact = { label: "Friends", value: 8, unit: "online", sub: "4 in-game", icon: "group", kind: "value" };
    const at = (shape: Shape, w: number, hh: number) => inCtx(h(CompactView, { c: counted, shape, w, h: hh }));
    for (const hh of [41, 55]) {
      const low = at("strip", 315, hh);
      expect(low, `${hh}`).not.toContain("4 in-game");
      expect(low, `${hh}`).toContain('class="truncate" title="Friends"');
    }
    for (const [shape, w, hh] of [["strip", 315, 56], ["strip", 315, 87], ["strip", 635, 99], ["strip", 635, 100], ["tile", 156, 87], ["tile", 64, 64]] as [Shape, number, number][]) {
      const html = at(shape, w, hh);
      expect(html, `${shape} ${w}x${hh}`).toContain("4 in-game");
      expect(html, `${shape} ${w}x${hh}`).not.toContain("items-baseline gap-1.5");
      expect(html, `${shape} ${w}x${hh}`).not.toContain('class="truncate" title=');
    }
  });

  it("sets a button tile's glyph beside its name only when the caller says the card is one short row, whatever the tile's size", () => {
    const tile = (row: boolean | undefined, w: number, hh: number) => inCtx(h(ButtonTile, { w, h: hh, icon: "volume_up", name: "Master", tint: "#f00", active: false, corner: "8px", onPress: () => {}, ...(row === undefined ? null : { row }) }));
    expect(tile(true, 315, 42)).toContain("flex-row");
    for (const [w, hh] of [[315, 42], [60, 45], [200, 120]]) {
      expect(tile(undefined, w, hh)).toContain("flex-col");
      expect(tile(false, w, hh)).not.toContain("flex-row");
    }
  });

  it("blurs the compact value when the card asks (Hide IP), as a text card and as a hero", () => {
    for (const kind of ["text", "value"] as const) {
      const quiet = inCtx(h(CompactView, { c: { ...compact, value: "192.0.2.1", kind }, shape: "tile", w: 228, h: 228 }));
      const hidden = inCtx(h(CompactView, { c: { ...compact, value: "192.0.2.1", kind, blur: true }, shape: "tile", w: 228, h: 228 }));
      expect(quiet).not.toContain("blur-xs");
      expect(hidden).toContain("blur-xs hover:blur-0");
    }
  });

  it("glides line graphs with Graph updates: Smooth, and keeps them static when Stepped", () => {
    const spark = (smoothing: string) =>
      renderToString(h(SkinCtx.Provider, { value: skinContext("default", { chrome: chromeOf({ smoothing }) }) }, h(Spark, { values: [1, 5, 3, 8, 6, 4], graph: "line" })));
    expect(spark("smooth")).toContain("overflow-hidden");
    expect(spark("stepped")).toContain("overflow-visible");
  });

  it("draws StudioView labels in the shell's font unless the skin has its own", () => {
    expect(inCtx(h(StudioView, { c: studio, w: 300, h: 80 }))).not.toContain("Geist Mono");
    const own = renderToString(h(SkinCtx.Provider, { value: skinContext("instrument") }, h(StudioView, { c: studio, w: 300, h: 80 })));
    expect(own).toContain("IBM Plex Sans");
  });

  it("renders every StudioView layout", () => {
    const cases: [Studio, number, number][] = [
      [studio, 300, 80],
      [{ ...studio, rows: undefined, hist: [1, 2, 3] }, 220, 200],
      [{ label: "Mix", meters: [{ n: "A", v: 40 }, { n: "B", v: 80 }] }, 220, 150],
      [{ ...studio }, 220, 220],
      [{ label: "Cores", value: 50, cells: [10, 50, 90, 30] }, 220, 160],
      [{ label: "Now", value: "Song", img: "/c.png", progress: { a: "1:00", b: "3:00", pct: 33 } }, 300, 160],
    ];
    for (const [c, w, hh] of cases) expect(inCtx(h(StudioView, { c, w, h: hh }))).toContain(c.img ? String(c.value) : c.label!);
  });
});

describe("Number glow reaches a ring's centre", () => {
  const ring = () => h(Ring, { value: 72 }, h(Num, null, "72"));
  const render = (look: Record<string, string>) =>
    // biome-ignore lint/correctness/noChildrenProp: the Widget takes a render function as children.
    renderToString(h(Widget, { title: "CPU", surface: "auto", look: { ...STANDARD_DEFAULTS, ...look }, children: ring }));

  it("flags the scope and sets the glow variables, and the ring's number is a numeral the stylesheet reaches", () => {
    const html = render({ numGlow: "strong" });
    expect(html).toContain('data-wp-numglow="strong"');
    expect(html).toMatch(/class="tabular-nums[^"]*"[^>]*>72</);
  });

  it("leaves a widget on Auto unflagged", () => {
    const html = render({});
    expect(html).not.toContain("data-wp-numglow");
  });
});

describe("Widget slots", () => {
  // biome-ignore lint/correctness/noChildrenProp: the Widget takes a render function as children.
  const render = (skin: string) => renderToString(h(Widget, { skin, size: "md", title: "System", compact, children: body }));

  it("draws the frame its skin names, and nothing extra for a skin with none", () => {
    expect(render("tui")).toContain("inset-1.25");
    expect((render("hud").match(/border-[lr] border-[tb]/g) ?? []).length).toBe(4);
    const plain = render("default");
    expect(plain).not.toContain("inset-1.25");
    expect(plain).not.toContain("data-wp-layer");
    expect(plain).not.toContain("--wp-pad");
  });

  it("marks the card root for a pack to style", () => {
    expect(render("default")).toContain('data-part="card"');
  });
});

const ornamentSlot = () => h("i");

describe("shell layers", () => {
  it("renders an ornament in a click-through, hidden layer", () => {
    const html = renderToString(h(CardLayer, { part: "ornament", Slot: ornamentSlot }));
    expect(html).toContain('data-wp-layer="ornament"');
    expect(html).toContain("pointer-events-none");
    expect(html).toContain('aria-hidden="true"');
  });
});

const Orn = () => h("i", { "data-t": "orn" });
const Band = () => h("i", { "data-t": "band" });

describe("Widget slot layout", () => {
  const values = [1, 5, 2, 8, 3, 9];
  // biome-ignore lint/correctness/noChildrenProp: the Widget takes a render function as children.
  const render = (skin: string, extra: Record<string, unknown> = {}) => renderToString(h(Widget, { skin, size: "lg", title: "T", icon: "memory", children: () => h(Spark, { values, graph: "area" }), ...extra }));
  const slotted = (tokens: object) => {
    SKINS.qa = { ...SKINS.default, ...tokens };
    return render("qa");
  };
  afterEach(() => {
    delete SKINS.qa;
  });

  it("hands the padding to the layers as --wp-pad and draws frame, ornament, tab band, then the padded body in that order", () => {
    const html = slotted({ frame: "inset", ornament: Orn, tabBand: Band });
    expect(html).toContain("--wp-pad:20px");
    const at = (s: string) => html.indexOf(s);
    expect(at('inset-1.25')).toBeGreaterThan(-1);
    expect(at('inset-1.25')).toBeLessThan(at('data-wp-layer="ornament"'));
    expect(at('data-wp-layer="ornament"')).toBeLessThan(at('data-wp-layer="tab-band"'));
    expect(at('data-wp-layer="tab-band"')).toBeLessThan(at("data-wp-body"));
  });

  it("follows the Look's padding and draws nothing without a slot", () => {
    const html = slotted({ ornament: Orn });
    expect(html).toContain('data-t="orn"');
    expect(html).not.toContain('data-wp-layer="tab-band"');
    const none = render("default");
    expect(none).not.toContain("--wp-pad");
    expect(none).not.toContain('data-wp-layer="ornament"');
  });

  it("keeps a child's useId (a graph's gradient id) the same with and without the slots", () => {
    const idOf = (html: string) => html.match(/sp_?[A-Za-z0-9_]*R[A-Za-z0-9_]*/)?.[0];
    const plain = idOf(render("default"));
    expect(plain).toBeTruthy();
    expect(idOf(slotted({ frame: "inset", ornament: Orn, tabBand: Band }))).toBe(plain);
  });
});
