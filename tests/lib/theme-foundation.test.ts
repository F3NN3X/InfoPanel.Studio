// The theming foundation (docs/theming.md): a card is one unit, `theme` and `auto` are the active Look's card, the Look sets the
// screen's colour tokens, and the order of precedence app → screen → page → widget → explicit override. Checked on the owner's own
// screen (src/widgets/__fixtures__/screens/my-default.json, Anime worn at the screen and on Page 8) and on each row of the order.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolveStyle } from "@/lib/style-resolve";
import { hexToHsl, resolveTheme } from "@/lib/theme";
import type { ThemeLevels } from "@/lib/theme-model";
import type { ModuleSettings } from "@/modules/types";
import { forgetSamplePacks, samplePackSource, wearSamplePacks } from "../fixtures/packs/sample";

const ANIME = "theme.f3nn3x.anime";
const screen = JSON.parse(readFileSync("src/widgets/__fixtures__/screens/my-default.json", "utf8")).profile;

let layers: Record<string, ModuleSettings>;
beforeAll(async () => {
  const { register } = await import("@/looks/user-packs");
  const { registerUserLooks } = await import("@/looks/ids");
  // Anime as the theme package the screen names, the two sample packs as a light and a dark Look
  if (!register(ANIME, (await samplePackSource("f3nn3x-anime")()).default)) throw new Error("anime was not registered");
  registerUserLooks([ANIME]);
  await wearSamplePacks(["paper", "cyberspec"]);
  layers = (await import("@/looks/sample-cards")).lookLayers;
});
// the Node files share a worker's modules: take the packs off again, or a later file sees them registered (pack-wiring's "no Look
// of the app is a pack" failed on the packs this file wore)
afterAll(async () => {
  forgetSamplePacks(["paper", "cyberspec"]);
  (await import("@/looks/user-packs")).forgetUserPack(ANIME);
});

const resolve = (levels: ThemeLevels, own?: ModuleSettings, follow?: Parameters<typeof resolveStyle>[0]["follow"]) => resolveStyle({ levels, own, follow }).settings;

describe("the owner's screen under Anime (MyDefault)", () => {
  it("draws every following widget on every page in Anime's card with Anime's ink, as Page 8 already was", () => {
    for (const page of screen.pages) {
      for (const z of page.placements) {
        const r = resolve({ profile: screen.widgetTheme, page: page.widgetTheme }, z.settings, z.follow);
        expect(String(r.surface), `${page.name} ${z.module}`).toMatch(/^look-theme\.f3nn3x\.anime/);
        expect(r.textColor, `${page.name} ${z.module}`).toBe(layers[ANIME].textColor);
      }
    }
  });

  it("gives the screen Anime's colour tokens: its stored zinc ones are the last theme's, not its own", () => {
    const { tokens } = resolveTheme(screen);
    expect(tokens.card).toBe(hexToHsl("#fff7fa"));
    expect(tokens.foreground).toBe(hexToHsl("#1e2240"));
    expect(tokens.background).toBe(hexToHsl("#fde7ee"));
    // Page 8 wears Anime of its own: the same colours
    expect(resolveTheme(screen, screen.pages[7]).tokens.card).toBe(hexToHsl("#fff7fa"));
  });

  it("keeps colours the screen changed since the theme wrote them", () => {
    const edited = { ...screen, theme: { ...screen.theme, card: "10 20% 30%" } };
    expect(resolveTheme(edited).tokens.card).toBe("10 20% 30%");
  });
});

describe("the order of precedence (lowest first: app, screen Look, screen, page Look, page, widget Look, widget)", () => {
  const paper = { values: { lookId: "paper" } };

  it("a screen Look gives its card and its ink", () => {
    const r = resolve({ profile: paper });
    expect(r.surface).toBe("look-paper");
    expect(r.textColor).toBe(layers.paper.textColor);
  });

  it("`theme` and `auto` at the screen are the screen Look's card; under Classic `theme` stays the token card", () => {
    for (const surface of ["theme", "auto"]) {
      const r = resolve({ profile: { values: { lookId: "paper", surface } } });
      expect(r.surface, surface).toBe("look-paper");
      expect(r.textColor, surface).toBe(layers.paper.textColor);
    }
    expect(resolve({ profile: { values: { surface: "theme" } } }).surface).toBe("theme");
  });

  it("a card the screen picks of its own over its Look takes the card's ink, not the Look's (the accent stays the Look's)", () => {
    const r = resolve({ profile: { values: { lookId: "paper", surface: "glass" } } });
    expect(r.surface).toBe("glass");
    expect(r.textColor).toBeUndefined();
    expect(r.mutedColor).toBeUndefined();
    expect(r.accent).toBe(layers.paper.accent);
  });

  it("text colours the screen sets of its own beat its Look's", () => {
    expect(resolve({ profile: { values: { lookId: "paper", textColor: "#101010" } } }).textColor).toBe("#101010");
  });

  it("a page Look beats the screen's Look and the screen's own values", () => {
    const r = resolve({ profile: { values: { lookId: "paper", surface: "glass" } }, page: { values: { lookId: "cyberspec" }, follow: { skin: false } } });
    expect(r.surface).toBe("look-cyberspec");
    expect(r.textColor).toBe(layers.cyberspec.textColor);
  });

  it("a page's own values beat its Look", () => {
    const r = resolve({ profile: paper, page: { values: { lookId: "cyberspec", textColor: "#fafafa" }, follow: { skin: false, colors: false } } });
    expect(r.textColor).toBe("#fafafa");
  });

  it("a screen that locks its Look keeps it on a page that names another", () => {
    const r = resolve({ profile: { ...paper, locks: { skin: true } }, page: { values: { lookId: "cyberspec" }, follow: { skin: false } } });
    expect(r.surface).toBe("look-paper");
  });

  it("a widget's own card beats the Looks, and is inked by its tone", () => {
    const r = resolve({ profile: paper }, { surface: "matte-dark" }, { surface: false });
    expect(r.surface).toBe("matte-dark");
    expect(r.textColor).toBeUndefined();
  });

  it("a widget's own text colour beats everything above it, and a widget that follows keeps none of its own", () => {
    expect(resolve({ profile: paper }, { textColor: "#222222" }, { colors: false }).textColor).toBe("#222222");
    expect(resolve({ profile: paper }, { textColor: "#222222" }).textColor).toBe(layers.paper.textColor);
  });

  it("a screen lock beats a widget's own value", () => {
    const r = resolve({ profile: { ...paper, locks: { surface: true } } }, { surface: "matte-dark" }, { surface: false });
    expect(r.surface).toBe("look-paper");
  });

  it("a variant's card (one of the Look's own materials) keeps the Look's ink", () => {
    const r = resolve({ profile: { values: { lookId: "paper", surface: "look-paper--night" } } });
    expect(r.textColor).toBe(layers.paper.textColor);
  });
});
