// The colours a worn pack gives the island's pill and the alerts' cards (L25): readable on every sample pack (tests/fixtures/packs/sample), and the black tint only.
import type { CSSProperties } from "react";
import { afterAll, describe, expect, it } from "vitest";
import { resolveT1, resolveVariants } from "@/looks/look";
import { loadPack } from "@/looks/pack-load";
import { contrastOf } from "@/looks/status";
import { bannerTone, chromeOf, overlayCss } from "@/looks/chrome";
import { ISLAND_DEFAULTS } from "@/lib/island/config";
import { islandSkin } from "@/components/island/island-look";
import { registerSamplePacks, SAMPLE_PACK_IDS, unregisterSamplePacks } from "../fixtures/packs/sample";

registerSamplePacks();
afterAll(() => unregisterSamplePacks());
const IDS = SAMPLE_PACK_IDS;
/** index.css mixes the muted alert text 78 % ink over the fill. */
const mix = (ink: string, fill: string) => {
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [a, b] = [rgb(ink), rgb(fill)];
  return `#${a.map((v, i) => Math.round(v * 0.78 + b[i] * 0.22).toString(16).padStart(2, "0")).join("")}`;
};

describe("a pack's chrome", () => {
  it.each(IDS)("%s: text on its fill is 4.5:1, its muted text too, and the edge is not the fill", async (id) => {
    const chrome = (await loadPack(id))!.chrome!;
    expect(contrastOf(chrome.ink, chrome.fill)).toBeGreaterThanOrEqual(4.5);
    expect(contrastOf(mix(chrome.ink, chrome.fill), chrome.fill)).toBeGreaterThanOrEqual(4.5);
    expect(chrome.edge).not.toBe(chrome.fill);
  });

  it("is the loader's: a pack that loads has it, and an island without one keeps its own colours", async () => {
    expect((await loadPack("paper"))!.chrome).toMatchObject({ fill: expect.stringMatching(/^#/), ink: expect.stringMatching(/^#/) });
    expect(islandSkin({ ...ISLAND_DEFAULTS, tint: "black" }, undefined, undefined).background).toBe("#000000");
  });

  it("Paper's island pill is its light surface with dark text, not black", async () => {
    const chrome = (await loadPack("paper"))!.chrome!;
    const skin = islandSkin({ ...ISLAND_DEFAULTS, tint: "black" }, undefined, chrome);
    expect(skin.background).toBe(chrome.fill);
    expect(skin.background).not.toBe("#000000");
    expect(skin.border).toBe(`1px solid ${chrome.edge}`);
    expect(contrastOf(skin.color, skin.background)).toBeGreaterThanOrEqual(4.5);
  });

  it("the page header wears the pack's text where that holds on the pack's page, and the theme's where it does not (a light card on a dark page)", async () => {
    const paper = (await loadPack("paper"))!;
    const page = paper.chrome!.page as Record<string, string>;
    expect(page.color).toBe(paper.chrome!.ink);
    expect(page["--muted-foreground"]).toBe(paper.chrome!.panel.vars["--muted-foreground" as keyof CSSProperties]);
    const bg = resolveT1(paper.look, "light").bg;
    expect(contrastOf(paper.chrome!.ink, bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastOf(paper.chrome!.muted, bg)).toBeGreaterThanOrEqual(4.5);
    expect((await loadPack("field-kit"))!.chrome!.page).toBeUndefined();
  });

  it("a page colour written as rgb() and a text colour with an alpha still give the page header its text (M1)", async () => {
    const paper = (await loadPack("paper"))!;
    const look = structuredClone(paper.look) as unknown as { modes: { supported: string[] }; t1: Record<string, Record<string, { value: string }>> };
    const t1 = look.t1[look.modes.supported[0]];
    const [r, g, b] = [1, 3, 5].map((k) => parseInt(t1.bg.value.slice(k, k + 2), 16));
    t1.bg.value = `rgb(${r}, ${g}, ${b})`;
    t1.fg.value = "rgba(0, 0, 0, 0.9)";
    t1.muted.value = "rgba(0, 0, 0, 0.8)";
    const chrome = chromeOf(look as never);
    expect(chrome.ink).toMatch(/^#[\da-f]{6}$/);
    expect(chrome.page).toBeDefined();
    expect((chrome.page as Record<string, string>).color).toMatch(/^#[\da-f]{6}$/);
  });

  it("a light pack's overlay plates its bands in the card's colour, on which its text holds; a dark pack's has none", async () => {
    const paper = (await loadPack("paper"))!.chrome!;
    expect(paper.panel.overlay?.vars).toBe(paper.panel.vars);
    expect(overlayCss("paper")).toContain('.wp-panel[data-look="paper"][data-panel-layout="overlay"] .wp-band{background:hsl(var(--card))');
    expect(overlayCss("paper")).toContain(".wp-panel-scrim{background:hsl(var(--card)/.5)}");
    for (const text of [paper.ink, paper.muted, paper.accent]) expect(contrastOf(text, paper.fill)).toBeGreaterThanOrEqual(4.5);
    expect((await loadPack("swiss-mono"))!.chrome!.panel.overlay).toBeUndefined();
  });

  it("only the black tint takes it: a tint someone chose, and Classic's black, stay as they were", async () => {
    const chrome = (await loadPack("paper"))!.chrome!;
    expect(islandSkin({ ...ISLAND_DEFAULTS, tint: "black" })).toMatchObject({ background: "#000000", color: "#ffffff" });
    // the colours stay; the pack's font is every tint's (decision 1, below)
    for (const tint of ["theme", "skin"] as const) expect(islandSkin({ ...ISLAND_DEFAULTS, tint }, undefined, chrome)).toEqual({ ...islandSkin({ ...ISLAND_DEFAULTS, tint }), fontFamily: chrome.font });
    expect(islandSkin({ ...ISLAND_DEFAULTS, tint: "custom", bgColor: "#123456", fgColor: "#ffffff" }, undefined, chrome).background).toBe("#123456");
    expect(islandSkin({ ...ISLAND_DEFAULTS, tint: "black", border: "accent" }, undefined, chrome).border).toBe("1px solid hsl(var(--primary))");
  });
});

describe("a pack's text as drawn (L98 L-8)", () => {
  const withInk = async (fg: string) => {
    const paper = (await loadPack("paper"))!;
    const look = structuredClone(paper.look);
    look.t1.light!.fg = { value: fg };
    return chromeOf(look);
  };
  it("an rgb() fg reaches the panel's tokens, so a light pack's panel text is not left to the theme's white", async () => {
    const hex = (await loadPack("paper"))!.chrome!;
    const rgb = await withInk("rgb(31, 27, 46)");
    expect(rgb.ink).toBe(hex.ink.toLowerCase());
    expect(rgb.panel.vars["--card-foreground" as keyof CSSProperties]).toBe(hex.panel.vars["--card-foreground" as keyof CSSProperties]);
    expect(rgb.page).toBeDefined();
  });
  it("an oklch() accent reaches the chrome as its clamped hex, the value the contrast checks read", async () => {
    const paper = (await loadPack("paper"))!;
    const look = structuredClone(paper.look);
    look.t1.light!.accent = { value: "oklch(0.62796 0.25768 29.234)" };
    expect(chromeOf(look).accent).toBe("#ff0000");
  });
  it("an fg with an alpha is laid over the card, and the page header over the page", async () => {
    const chrome = await withInk("#1F1B2EE6");
    expect(chrome.ink).toMatch(/^#[0-9a-f]{6}$/);
    expect(chrome.ink).not.toBe("#1F1B2E");
    expect(contrastOf(chrome.ink, chrome.fill)).toBeGreaterThanOrEqual(4.5);
    expect(chrome.panel.vars["--card-foreground" as keyof CSSProperties]).toBeDefined();
  });
});

// The alert and island `slab` layouts (look.json `layouts`): the card tinted with the Look's info, warn or crit, its title in that tone only where it holds.
describe("the slab tones", () => {
  it("hold the title at 4.5:1 on the tinted card on every sample pack", async () => {
    for (const id of IDS) {
      const pack = await loadPack(id);
      for (const [severity, t] of Object.entries(pack!.chrome!.tones)) {
        expect(t.fill, `${id} ${severity}`).toMatch(/^#[0-9a-f]{6}$/i);
        expect(contrastOf(t.title, t.fill) ?? 0, `${id} ${severity}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("fall back to the pack's text where the tone is too faint on the card", async () => {
    const look = structuredClone((await loadPack("paper"))!.look);
    const t1 = look.t1[look.modes.supported[0]]!;
    t1.warn = { value: "#FFF6CC" };
    const chrome = chromeOf(look);
    expect(chrome.tones.warning.tone).toBe("#FFF6CC");
    expect(chrome.tones.warning.title).toBe(chrome.ink);
  });
});

// Owner call 2026-11-28 (chrome follows the worn theme): the chrome's accent and tones are the screen's (a variant's, the user's) over
// the Look's, read before the Look's aliases, so Cyberspec's info (its accent) is Ice's cyan under Ice, not the base crimson.
describe("the chrome as a screen wears it", () => {
  /** The Look's own T1 entry in its first mode, as written (an alias or a literal). */
  const written = (look: { modes: { supported: string[] }; t1: Record<string, Record<string, { value: string }> | undefined> }, name: string) =>
    (look.t1[look.modes.supported[0]] ?? Object.values(look.t1)[0])![name].value;

  it("takes each variant's accent, warn and crit on every sample pack, its info too where the Look aliases info to its accent", async () => {
    let followed = 0;
    for (const id of IDS) {
      const pack = (await loadPack(id))!;
      const base = pack.chrome!;
      for (const v of resolveVariants(pack.look)) {
        const { accent, warn, crit } = v.values;
        const chrome = base.at({ accent, warn, crit });
        const at = `${id}/${v.id}`;
        if (accent) expect(chrome.accent.toLowerCase(), at).toBe(accent.toLowerCase());
        if (warn) expect(chrome.tones.warning.tone.toLowerCase(), at).toBe(warn.toLowerCase());
        if (crit) expect(chrome.tones.critical.tone.toLowerCase(), at).toBe(crit.toLowerCase());
        const info = written(pack.look as never, "info");
        if (accent && info === "{accent}") {
          expect(chrome.tones.info.tone.toLowerCase(), at).toBe(accent.toLowerCase());
          followed++;
        } else if (!info.startsWith("{")) expect(chrome.tones.info.tone, at).toBe(base.tones.info.tone);
        // what the Look draws besides stays the Look's
        expect([chrome.fill, chrome.ink, chrome.edge, chrome.font], at).toEqual([base.fill, base.ink, base.edge, base.font]);
        for (const [severity, t] of Object.entries(chrome.tones)) expect(contrastOf(t.title, t.fill) ?? 0, `${at} ${severity}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    // Cyberspec's six variants at least
    expect(followed).toBeGreaterThanOrEqual(6);
  });

  it("Cyberspec Ice's info slab is Ice's cyan, not the base crimson", async () => {
    const chrome = (await loadPack("cyberspec"))!.chrome!;
    expect(chrome.tones.info.tone.toLowerCase()).toBe("#ff3b45");
    const ice = chrome.at({ accent: "#41D9F8" });
    expect(ice.tones.info.tone.toLowerCase()).toBe("#41d9f8");
    expect(ice.tones.info.fill).not.toBe(chrome.tones.info.fill);
    expect(ice.accent.toLowerCase()).toBe("#41d9f8");
  });

  it("takes a user's accent the same way, and keeps the Look's for a colour it cannot read", async () => {
    const chrome = (await loadPack("cyberspec"))!.chrome!;
    const violet = chrome.at({ accent: "#ac8ff8" });
    expect(violet.accent).toBe("#ac8ff8");
    expect(violet.tones.info.tone.toLowerCase()).toBe("#ac8ff8");
    expect(chrome.at({ accent: "var(--nope)" }).accent).toBe(chrome.accent);
    expect(chrome.at({ accent: "not a colour", warn: "" }).tones).toEqual(chrome.tones);
  });

  it("is the same chrome when the screen sets nothing of its own, or what it was made with", async () => {
    const chrome = (await loadPack("paper"))!.chrome!;
    expect(chrome.at({})).toBe(chrome);
    expect(chrome.at({ accent: undefined, warn: "" })).toBe(chrome);
    const ice = chrome.at({ accent: "#41D9F8" });
    expect(ice.at({ accent: "#41D9F8" })).toBe(ice);
    expect(ice.at({}).accent).toBe(chrome.accent);
  });

  it("draws the warning banner in the screen's warn", async () => {
    const chrome = (await loadPack("cyberspec"))!.chrome!.at({ warn: "#E3E3E3" });
    expect(chrome.banner()!.tone.toLowerCase()).toBe("#e3e3e3");
  });
});

// Owner call 2026-11-28 (chrome follows the worn theme, 3): a toast, an overlay and the island's notice under a pack take their
// severity's tone (the screen's) as the warning banner takes the warn, on a lighter tint, with the same check and the app's colour else.
describe("an alert card's tone", () => {
  it("holds the text and the muted text at 4.5:1 where it is drawn, on every sample pack and each of its variants, and a warning always is", async () => {
    let drawn = 0;
    let all = 0;
    for (const id of IDS) {
      const pack = (await loadPack(id))!;
      for (const values of [{}, ...resolveVariants(pack.look).map((v) => v.values)]) {
        const chrome = pack.chrome!.at({ accent: values.accent, warn: values.warn, crit: values.crit });
        for (const severity of ["info", "warning", "critical"] as const) {
          const tone = chrome.card(severity);
          const at = `${id} ${values.accent ?? "the Look's"} ${severity}`;
          all++;
          if (severity === "warning") expect(tone, at).toBeDefined();
          if (!tone) continue;
          drawn++;
          expect(tone.tone.toLowerCase(), at).toBe(chrome.tones[severity].tone.toLowerCase());
          expect(tone.fill).toMatch(/^#[0-9a-f]{6}$/i);
          expect(contrastOf(tone.title, tone.fill) ?? 0, at).toBeGreaterThanOrEqual(4.5);
          expect(contrastOf(mix(tone.title, tone.fill), tone.fill) ?? 0, at).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
    expect(drawn).toBe(all);
  });

  it("is the severity's tone on a lighter tint than the banner's, and the screen's where it sets one", async () => {
    const chrome = (await loadPack("paper"))!.chrome!;
    const [toast, banner] = [chrome.card("warning")!, chrome.banner()!];
    expect(toast.tone).toBe(banner.tone);
    expect(toast.fill).not.toBe(banner.fill);
    expect(toast).toEqual(bannerTone(chrome, undefined, 0.08));
    const cyberspec = (await loadPack("cyberspec"))!.chrome!;
    expect(cyberspec.at({ accent: "#41D9F8" }).card("info")!.tone.toLowerCase()).toBe("#41d9f8");
    expect(cyberspec.at({ crit: "#DDDDDD" }).card("critical")!.tone.toLowerCase()).toBe("#dddddd");
  });

  it("falls back (unset: the app's colour) where the tone cannot be read or the text does not hold on it", async () => {
    const chrome = (await loadPack("cyberspec"))!.chrome!;
    expect(bannerTone(chrome, "var(--nope)", 0.08)).toBeUndefined();
    expect(bannerTone({ ...chrome, fill: "#777777", ink: "#ffffff" }, "#ffffff", 0.08)).toBeUndefined();
  });
});

// Owner call 2026-11-28 (1): the alerts, the island and the toasts are set in the worn pack's font; an island font the user picked wins.
describe("the pack's font", () => {
  it("is the Look's body font over the system stack, its display font over that", async () => {
    const cyberspec = (await loadPack("cyberspec"))!.chrome!;
    expect(cyberspec.font).toBe("pack-cyberspec, system-ui, sans-serif");
    expect(cyberspec.display).toBe("pack-cyberspec-mono, pack-cyberspec, system-ui, sans-serif");
    // a Look with no display font of its own shows its body font
    expect((await loadPack("black-and-gold"))!.chrome!.display).toBe((await loadPack("black-and-gold"))!.chrome!.font);
  });

  it("sets the island in the pack's font unless the island has a font of its own; without a pack the pill keeps the page's", async () => {
    const chrome = (await loadPack("term"))!.chrome!;
    for (const tint of ["black", "theme", "skin", "custom"] as const) expect(islandSkin({ ...ISLAND_DEFAULTS, tint }, undefined, chrome).fontFamily).toBe(chrome.font);
    const own = islandSkin({ ...ISLAND_DEFAULTS, font: "serif" }, undefined, chrome).fontFamily;
    expect(own).toBe(islandSkin({ ...ISLAND_DEFAULTS, font: "serif" }).fontFamily);
    expect(own).not.toBe(chrome.font);
    expect(own).toMatch(/Georgia/);
    expect(islandSkin({ ...ISLAND_DEFAULTS }).fontFamily).toBeUndefined();
  });
});

// Owner call 2026-11-28 (2): the warning banner takes the Look's warn tone where the pack's text holds on it, else the app's amber.
describe("the warning banner's tone", () => {
  /** index.css mixes the muted alert text 78 % ink over the fill (the banner sets the fill to its tint). */
  const muted = (ink: string, fill: string) => {
    const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const [a, b] = [rgb(ink), rgb(fill)];
    return `#${a.map((v, i) => Math.round(v * 0.78 + b[i] * 0.22).toString(16).padStart(2, "0")).join("")}`;
  };

  it("holds the text and the muted text at 4.5:1 on every sample pack and each of its variants", async () => {
    for (const id of IDS) {
      const pack = (await loadPack(id))!;
      const warns = [undefined, ...resolveVariants(pack.look).map((v) => v.values.warn)];
      for (const warn of warns) {
        const tone = bannerTone(pack.chrome!, warn);
        expect(tone, `${id} ${warn ?? "the Look's warn"}`).toBeDefined();
        expect(tone!.fill).toMatch(/^#[0-9a-f]{6}$/i);
        expect(contrastOf(tone!.title, tone!.fill) ?? 0, `${id} ${warn}`).toBeGreaterThanOrEqual(4.5);
        expect(contrastOf(muted(tone!.title, tone!.fill), tone!.fill) ?? 0, `${id} ${warn}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("is the Look's warn, or the screen's variant's, and the loader's chrome draws it", async () => {
    const chrome = (await loadPack("cyberspec"))!.chrome!;
    expect(bannerTone(chrome)!.tone.toLowerCase()).toBe(chrome.tones.warning.tone.toLowerCase());
    expect(bannerTone(chrome, "#E3E3E3")!.tone.toLowerCase()).toBe("#e3e3e3");
    expect(chrome.banner("#E3E3E3")).toEqual(bannerTone(chrome, "#E3E3E3"));
  });

  it("falls back (unset: the app's amber on the pack's card) where the warn cannot be read or the text does not hold on it", async () => {
    const chrome = (await loadPack("cyberspec"))!.chrome!;
    expect(bannerTone(chrome, "var(--nope)")).toBeUndefined();
    expect(bannerTone(chrome, "not a colour")).toBeUndefined();
    // a white warn tints a near-black card so far that its light text no longer holds
    expect(bannerTone({ ...chrome, fill: "#777777", ink: "#ffffff" }, "#ffffff")).toBeUndefined();
  });
});
