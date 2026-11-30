// The sample packs (tests/fixtures/packs/sample, copies of the packs the app used to ship, P10, P11), registered as packs in the bundle:
// each passes the loader whole, keeps its marks inside the card's padding, carries only icon names and fonts it may, and says where
// its fonts come from.
import { createElement as h } from "react";
import { renderToString } from "react-dom/server";
import { afterAll, describe, expect, it } from "vitest";
import { resolveT1, resolveVariants } from "@/looks/look";
import { toOklch } from "@/looks/colour";
import { PACK_IDS } from "@/looks/pack";
import { effectIssues, GLOW_MAX, planEffects } from "@/looks/effects";
import { loadPack, packIssues } from "@/looks/pack-load";
import { lintPackCss, scopePackCss } from "@/looks/pack-css";
import { Widget } from "@/widgets/core/Widget";
import { t3Tokens } from "@/widgets/core/t3-tokens";
import fs from "node:fs";
import { contrastOf } from "@/looks/status";
import { slotsWithDecor } from "@/looks/pack-frame";
import { registerSamplePacks, SAMPLE_PACK_IDS, unregisterSamplePacks } from "../fixtures/packs/sample";

registerSamplePacks();
afterAll(() => unregisterSamplePacks());
const IDS = SAMPLE_PACK_IDS;
/** What each pack's header draws, as the shell writes it. */
const HEADER: Record<string, string> = { "field-kit": 'data-part="tab"', "tape-86": 'data-part="tab"', term: 'data-part="legend"', "swiss-mono": 'data-hdr="index"', "neon-stripe": '<span aria-hidden="true">[</span>', overdrive: 'data-part="tab"', holo: 'data-part="header"', "night-glow": 'data-part="header"', paper: 'data-part="header"', "classy-black": 'data-part="header"', "liquid-glass": 'data-part="header"', "black-and-gold": 'data-part="header"', cyberspec: 'data-part="tab"' };
/** The packs that carry a component slot (an ornament or a tab band); the others paint with their material, CSS and stage. */
const SLOTTED = ["field-kit", "tape-86"];

describe.each(IDS)("pack %s", (id) => {
  it("loads without a refusal", async () => {
    const pack = await loadPack(id);
    expect(pack?.id).toBe(id);
    expect(packIssues(pack!)).toEqual([]);
    expect(PACK_IDS.has(id)).toBe(true);
  });

  it("carries real CSS, and it passes the lint and the scoper (vite.config.ts hands `?raw` the file, not an empty string)", async () => {
    const css = (await loadPack(id))!.css ?? "";
    expect(css.trim().length).toBeGreaterThan(0);
    expect(lintPackCss(css)).toEqual([]);
    expect(scopePackCss(id, css)).toContain(`@scope ([data-look="${id}"])`);
  });

  it("serves every file it names from one folder, and each font file has a licence", async () => {
    const pack = (await loadPack(id))!;
    expect(pack.base).toMatch(/^\/.*\/$/);
    for (const layer of pack.stage?.layers ?? []) if (layer.image) expect(pack.assets).toContain(layer.image);
    const meta = (await import(`../fixtures/packs/sample/${id}/pack.json`)).default;
    for (const font of meta.fonts) {
      expect(font.licence).toBe("OFL-1.1");
      expect(font.copyright).toMatch(/^Copyright/);
      expect(pack.assets?.some((a: string) => a.startsWith(font.file.replace(".woff2", "")))).toBe(true);
    }
  });

  it("draws its header variant on the shell, with the card's normal padding and no tui box", async () => {
    const pack = (await loadPack(id))!;
    // biome-ignore lint/correctness/noChildrenProp: the Widget takes a render function as children.
    const html = renderToString(h(Widget, { size: "lg", title: "Title", icon: "memory", children: () => h("i"), t3: pack.look.t3, slots: pack.slots, packId: id }));
    expect(html).toContain(HEADER[id]);
    expect(html).not.toContain("pt-[16px]");
    expect(html).toContain(id === "term" ? "inset-1.5" : "data-wp-body");
  });

  it("carries the OFL text with its fonts and every copyright line it declares", async () => {
    const meta = (await import(`../fixtures/packs/sample/${id}/pack.json`)).default;
    const text = fs.readFileSync(`tests/fixtures/packs/sample/${id}/OFL.txt`, "utf8");
    expect(text).toContain("SIL OPEN FONT LICENSE Version 1.1");
    for (const font of meta.fonts) {
      expect(text).toContain(font.copyright.replace(/^Copyright \d+,? /, "").replace(/\s*\(.*$/, ""));
    }
    // a subset is a Modified Version: it may not carry a Reserved Font Name (Plex, Share, Orbitron)
    for (const font of meta.fonts) expect(`${font.family} ${font.file}`).not.toMatch(/plex|share|orbitron/i);
  });

  it("keeps its ornament within 10 px and every mark inside the card's padding", async () => {
    const pack = (await loadPack(id))!;
    // biome-ignore lint/correctness/noChildrenProp: the Widget takes a render function as children.
    const html = renderToString(h(Widget, { size: "lg", title: "T", icon: "memory", children: () => h("i"), t3: pack.look.t3, slots: pack.slots, packId: id }));
    const pad = Number(/--wp-pad:(\d+(?:\.\d+)?)px/.exec(html)?.[1]);
    // Only Field Kit and Tape '86 have an ornament or tab band (the others only read the padding); their marks are checked below
    expect(html.includes("data-wp-layer")).toBe(SLOTTED.includes(id));
    if (!SLOTTED.includes(id)) return;
    expect(pad).toBeGreaterThanOrEqual(10);
    for (const part of ["ornament", "tab-band"]) {
      if (!html.includes(`data-wp-layer="${part}"`)) continue;
      const layer = html.split(`data-wp-layer="${part}"`)[1].split(/data-wp-layer|data-wp-body/)[0];
      for (const [, style] of layer.matchAll(/<i style="([^"]*)"/g)) {
        const px = (name: string) => Number(new RegExp("(?:^|;)" + name + ":(-?[0-9.]+)").exec(style)?.[1]);
        for (const side of ["top", "left", "right", "bottom"]) expect(px(side) || 0).toBeGreaterThanOrEqual(0);
        const size = part === "ornament" ? Math.max(px("width"), px("height")) : px("height");
        expect(size).toBeLessThanOrEqual(part === "ornament" ? 10 : pad);
      }
    }
  });
});

describe("what each pack teaches the contract", () => {
  it("Term's header is the box-legend variant, not tui's boxed one: the card keeps its normal padding and header height (the overflow runner compares the body rects with Classic)", async () => {
    const pack = (await loadPack("term"))!;
    expect(pack.look.t3).toMatchObject({ "meter-style": "blocks", "cell-radius": "0px", "header-style": "box-legend" });
    expect(t3Tokens(pack.look.t3)).toMatchObject({ header: "box-legend", frame: "legend" });
    expect(t3Tokens(pack.look.t3).boxed).toBeUndefined();
    expect(pack.look.t3?.["border-fill"]).toBeUndefined();
  });

  it("Tape '86 has a stamped look and no rotation: the pack CSS sets no transform", async () => {
    const pack = (await loadPack("tape-86"))!;
    expect(pack.css).not.toMatch(/transform|rotate/i);
  });

  it("Field Kit's yellow is on its strips and corner only, never in its CSS text colours", async () => {
    const pack = (await loadPack("field-kit"))!;
    expect(pack.css).not.toMatch(/(^|[;{\s])color:\s*#F2C230/i);
  });
});

describe("what the second-wave packs teach the contract (P11)", () => {
  it("Overdrive's chromatic fringe is a static text shadow on the numerals: nothing moves, so lite mode and reduced motion change nothing", async () => {
    const pack = (await loadPack("overdrive"))!;
    expect(t3Tokens(pack.look.t3)).toMatchObject({ numChroma: true, header: "label-bar", ringMark: "segmented", meter: "segments" });
    expect(pack.stage?.effects ?? []).toEqual([]);
    expect(pack.css).not.toMatch(/animation/);
  });

  it("Neon Stripe's glow is an app effect inside the caps: a filter class, at most the cap, halved in lite mode, none animated", async () => {
    const pack = (await loadPack("neon-stripe"))!;
    const glow = pack.stage!.effects!.filter((e) => e.kind === "glow");
    expect(glow).toHaveLength(1);
    expect(effectIssues(pack.stage!.effects!)).toEqual([]);
    expect(glow[0].px).toBeLessThanOrEqual(GLOW_MAX);
    const env = { level: "full" as const, lite: false, reduceMotion: false, limitBlur: false, solidPage: false };
    expect(planEffects(glow, env)[0].px).toBe(10);
    expect(planEffects(glow, { ...env, lite: true })[0].px).toBe(5);
    expect(planEffects(glow, env)[0].animate).toBe(false);
    expect(t3Tokens(pack.look.t3)).toMatchObject({ header: "bracket-line", ringMark: "ticks" });
  });

  it("Holo draws 270-degree rings, glows its range rings and carries the radial cluster the connectors need", async () => {
    const pack = (await loadPack("holo"))!;
    expect(t3Tokens(pack.look.t3)).toMatchObject({ ringArc: 270, glow: true });
    expect(pack.connectors).toEqual({ style: "elbow", dot: true });
    expect(pack.stage!.effects!.some((e) => e.kind === "glow")).toBe(true);
    const [template] = pack.templates!;
    expect(template.id).toBe("holo-cockpit");
    // the core is the one largest zone, so the hub rule gives every other zone a spoke
    const zones = template.layouts.standard!.pages[0];
    const area = (z: { at: readonly number[] }) => z.at[2] * z.at[3];
    const [core, ...rest] = [...zones].sort((a, b) => area(b) - area(a));
    expect(area(core)).toBeGreaterThan(area(rest[0]));
    expect(core.module).toBe("FpsMonitor");
  });

  it("Swiss Mono has an index header and one light face for the numerals that cannot be faux-bolded", async () => {
    const pack = (await loadPack("swiss-mono"))!;
    expect(t3Tokens(pack.look.t3)).toMatchObject({ header: "index" });
    const meta = (await import("../fixtures/packs/sample/swiss-mono/pack.json")).default;
    // a single static face registered over the whole weight range is drawn as it is whatever weight a widget asks for
    for (const f of meta.fonts) expect(f.weight).toBe("100 900");
    expect(pack.stage!.layers[1].fill).toMatch(/radial-gradient\(circle \d+px at/);
  });

  it("every second-wave pack keeps to the stage's 3 layers and its own files", async () => {
    for (const id of ["neon-stripe", "overdrive", "swiss-mono", "holo"]) {
      const pack = (await loadPack(id))!;
      expect(pack.stage!.layers.length).toBeLessThanOrEqual(3);
      expect(pack.slots?.icons && Object.keys(pack.slots.icons).length).toBe(24);
    }
  });
});

describe("what the five Looks teach the contract (P11b)", () => {
  const stops = (css: string) => css.match(/#[0-9a-f]{6}/gi) ?? [];

  it("Night Glow's edge is the gradient frame, with no stage effect", async () => {
    const pack = (await loadPack("night-glow"))!;
    expect(t3Tokens(pack.look.t3)).toMatchObject({ frame: "gradient", ringMark: "segmented" });
    expect(t3Tokens(pack.look.t3).numFill).toMatch(/^linear-gradient\(/);
    expect(pack.stage!.effects ?? []).toEqual([]);
    expect(pack.look.radius).toBe("1.125rem");
  });

  it("Black and Gold's gold gradient is on the frame and the numerals, and every stop holds 3:1 on the card", async () => {
    const pack = (await loadPack("black-and-gold"))!;
    expect(t3Tokens(pack.look.t3)).toMatchObject({ frame: "gradient" });
    for (const stop of stops(String(pack.look.t3!["num-fill"]))) expect(contrastOf(stop, "#12100A")).toBeGreaterThanOrEqual(3);
  });

  it("Paper is light, draws a faint hexagon page layer under a gradient hero number, and no effect", async () => {
    const pack = (await loadPack("paper"))!;
    expect(pack.look.modes.supported).toEqual(["light"]);
    expect(pack.stage!.layers[1]).toMatchObject({ minSizeClass: "sm" });
    expect(pack.assets).toContain(pack.stage!.layers[1].image);
    expect(pack.stage!.layers[1].opacity!).toBeLessThanOrEqual(0.9);
    expect(pack.stage!.effects ?? []).toEqual([]);
    for (const stop of stops(String(pack.look.t3!["num-fill"]))) expect(contrastOf(stop, "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
  });

  it("Classy Black's thin numerals are a light face, not a weight the browser would synthesise", async () => {
    const pack = (await loadPack("classy-black"))!;
    const meta = (await import("../fixtures/packs/sample/classy-black/pack.json")).default;
    expect(meta.fonts.map((f: { file: string }) => f.file)).toEqual(["geist-400.woff2", "geist-200.woff2"]);
    for (const f of meta.fonts) expect(f.weight).toBe("100 900");
    expect(pack.css).toMatch(/\[data-part="num"\] \{ font-family: pack-classy-num/);
    expect(pack.assets?.some((a: string) => a.startsWith("geist-200.woff2"))).toBe(true);
  });

  it("a blurred card falls back where the blur is off, and a page keeps at most 8 backdrop layers (6 card zones, the island and an alert)", () => {
    // lite mode, a solid page and an engine without backdrop-filter all take the fallback; the page limit is 6 card zones (index.css, the browser specs count the layers)
    const css = fs.readFileSync("src/index.css", "utf8");
    expect(css).toMatch(/data-lite-motion\]\[data-pack-worn\] \[data-wp-tier\]\[data-mat-blur\] \{\s+backdrop-filter: none !important;\s+background: var\(--w-mat-fallback\)/);
    expect(css).toMatch(/@supports not \(\(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)\) \{\s+\[data-wp-tier\]\[data-mat-blur\] \{ background: var\(--w-mat-fallback\)/);
    expect(css).toMatch(/\[data-page-grid\] > :nth-child\(n \+ 7\) \[data-wp-tier\]\[data-mat-blur\],\s+:root\[data-pack-worn\] \[data-studio-page\] \[data-zone-id\]:nth-child\(n \+ 7 of \[data-zone-id\]\) \[data-wp-tier\]\[data-mat-blur\] \{\s+backdrop-filter: none !important;/);
  });

  it("a pack brings its bundled face (no font host is asked for)", async () => {
    for (const id of ["night-glow", "paper", "classy-black", "liquid-glass", "black-and-gold"]) {
      const css = (await loadPack(id))!.css;
      expect(css, id).toMatch(/font-family: pack-/);
      expect(css, id).not.toMatch(/url\(|@import|@font-face/);
    }
  });
});

describe("what Cyberspec teaches the contract", () => {
  it("a pack in the bundle carries the frame and ornaments of its pack.json to the card, as a user pack does", async () => {
    const pack = (await loadPack("cyberspec"))!;
    // the kit's panel: two corners cut 18 px, a hatched band down the leading edge, the tint and dot grid, its lines in the panel line (55 % of
    // the accent) turning to the state's tone, the head rule, and the glow, caption and tab drawn outside the card
    expect(pack.frame).toMatchObject({ corners: "cut", size: 18, which: ["tr", "bl"], stroke: 1, alpha: 0.55, band: { edge: "left", width: 10 }, tone: "state", rule: true });
    expect(Object.keys(pack.frame ?? {}).sort()).toEqual(["alpha", "band", "caption", "corners", "glow", "grid", "rule", "size", "stroke", "tab", "tint", "tone", "which"]);
    expect(pack.ornaments?.map((o) => o.kind)).toEqual(["reticle", "ticks"]);
    for (const o of pack.ornaments ?? []) expect(o.minSizeClass, o.kind).toBeDefined();
    expect(slotsWithDecor(pack)?.decor).toEqual({ frame: pack.frame, ornaments: pack.ornaments });
    // a pack without either keeps its slots as they were
    const overdrive = (await loadPack("overdrive"))!;
    expect(overdrive.frame).toBeUndefined();
    expect(slotsWithDecor(overdrive)).toBe(overdrive.slots);
  });

  it("its variants are the kit's six themes, each recolouring every text role", async () => {
    const pack = (await loadPack("cyberspec"))!;
    expect(pack.look.variants?.map((v) => v.id)).toEqual(["crimson", "voltage", "toxin", "ice", "ultraviolet", "monochrome"]);
    const t1 = resolveT1(pack.look, "dark");
    const resolved = resolveVariants(pack.look);
    for (const v of resolved) {
      // every variant sets the same keys, so one replaces the other
      expect(Object.keys(v.values), v.id).toEqual(["accent", "textColor", "mutedColor", "ok", "warn", "crit"]);
      for (const [key, colour] of Object.entries(v.values)) expect(contrastOf(colour, t1.surface), `${v.id} ${key}`).toBeGreaterThanOrEqual(4.5);
      // the label bar is the accent with the page colour on it
      expect(contrastOf(t1.bg, v.values.accent), v.id).toBeGreaterThanOrEqual(4.5);
    }
    // Crimson is the Look's own colours, so picking it after another theme puts them back
    const crimson = resolved[0].values;
    expect([crimson.accent, crimson.textColor, crimson.mutedColor].map((c) => c.toUpperCase())).toEqual([t1.accent, t1.fg, t1.muted].map((c) => c.toUpperCase()));
    // Toxin's secondary text is green and its text green-white, not Crimson's red and cyan (the v1 bug); its labels are its accent
    expect(pack.look.t3?.["label-color"]).toBe("{accent}");
    const toxin = resolved.find((v) => v.id === "toxin")!.values;
    expect(toxin.mutedColor).not.toBe(crimson.mutedColor);
    expect(toOklch(toxin.mutedColor)!.h).toBeGreaterThan(130);
    expect(toOklch(toxin.textColor)!.l).toBeGreaterThan(0.9);
  });

  it("its CRT treatment is the kit's static raster at Full only, with no glitch bars across the page (v3): the kit's glitch is the motion block's, on text", async () => {
    const pack = (await loadPack("cyberspec"))!;
    const effects = pack.stage!.effects!;
    expect(effectIssues(effects)).toEqual([]);
    const env = { level: "full" as const, lite: false, reduceMotion: false, limitBlur: false, solidPage: false, sizeClass: "md" as const };
    const full = planEffects(effects, env);
    expect(full.map((e) => e.kind)).toEqual(["scanlines", "vignette"]);
    expect(full.filter((e) => e.animate)).toEqual([]);
    expect(pack.motion?.glitch).toBeDefined();
    expect(planEffects(effects, { ...env, level: "calm" })).toEqual([]);
    expect(planEffects(effects, { ...env, reduceMotion: true })).toEqual([]);
    expect(planEffects(effects, { ...env, lite: true })).toEqual([]);
  });

  it("drives every widget's series, its meters and its icons from the variant's accent and inks (v3)", async () => {
    const sk = t3Tokens((await loadPack("cyberspec"))!.look.t3);
    expect(sk.series?.every((c) => /^var\(--w-(accent|muted|fg)\)$/.test(c))).toBe(true);
    expect([sk.meterOk, sk.iconColor]).toEqual(["var(--w-accent)", "var(--w-accent)"]);
  });
});
