// A theme or a Look picked for a screen reaches every page of it (theme-apply.ts `releasedPage`): a page a theme was picked on follows
// the screen again in the sections that pick wrote, while what the page set of its own stays. The owner's screen is the case: Anime
// was picked on Page 8, and every later pick at the screen (Desk look, another Look) left Page 8 in Anime.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lookPreset } from "@/components/studio/look-gallery-model";
import type { AppearancePreset } from "@/lib/appearance-presets";
import type { DashboardConfig } from "@/lib/layout";
import { resolveStyle } from "@/lib/style-resolve";
import { applyLookToLevel, applyThemeToLevel } from "@/lib/theme-apply";
import { DEFAULT_THEME } from "@/lib/theme";

const screen = JSON.parse(readFileSync("src/widgets/__fixtures__/screens/my-default.json", "utf8")).profile;
const PAGE8 = "page-mx430i2q-1253";
const config = (profile = screen): DashboardConfig => ({ profiles: [profile] }) as unknown as DashboardConfig;
const page8 = (c: DashboardConfig) => c.profiles[0].pages.find((pg) => pg.id === PAGE8)!;
const lookOn = (c: DashboardConfig, pageId = PAGE8) => {
  const p = c.profiles[0];
  const pg = p.pages.find((x) => x.id === pageId)!;
  return resolveStyle({ levels: { profile: p.widgetTheme, page: pg.widgetTheme } }).settings.lookId;
};
const at = { kind: "profile" as const, profileId: screen.id };
// a saved theme of widget style alone, no Look (the owner's Desk look)
const desk: AppearancePreset = { id: "look-desk", name: "Desk look", description: "", theme: DEFAULT_THEME, radius: 0.5, style: { surface: "auto", stroke: 160, graph: "line" } };

describe("a pick at the screen reaches a page a theme was picked on", () => {
  it("is the owner's case: Page 8 wears Anime of its own before", () => {
    expect(page8(config()).widgetTheme).toMatchObject({ values: { lookId: "theme.f3nn3x.anime" }, follow: { skin: false } });
    expect(lookOn(config())).toBe("theme.f3nn3x.anime");
  });

  it("a Look picked for the screen draws on Page 8 too", () => {
    const next = applyLookToLevel(config(), lookPreset({ id: "cyberspec", name: "Cyberspec", description: "" }), at);
    expect(lookOn(next)).toBe("cyberspec");
    expect(page8(next).widgetTheme?.values?.lookId).toBeUndefined();
    expect(page8(next).widgetTheme?.follow?.skin).toBeUndefined();
    expect(page8(next).appliedTheme).toBeUndefined();
  });

  it("a theme with no Look picked for the screen takes Page 8 off Anime as well", () => {
    const next = applyThemeToLevel(config(), desk, at);
    expect(lookOn(next)).not.toBe("theme.f3nn3x.anime");
    expect(page8(next).widgetTheme).toBeUndefined();
  });

  it("keeps what the page set of its own after the pick, and its section custom", () => {
    const own = structuredClone(screen);
    const pg = own.pages.find((x: { id: string }) => x.id === PAGE8);
    pg.widgetTheme = { values: { lookId: "theme.f3nn3x.anime", accent: "#123456" }, follow: { skin: false, colors: false } };
    const next = applyLookToLevel(config(own), lookPreset({ id: "cyberspec", name: "Cyberspec", description: "" }), at);
    expect(page8(next).widgetTheme).toEqual({ values: { accent: "#123456" }, follow: { colors: false } });
    expect(lookOn(next)).toBe("cyberspec");
  });

  it("leaves a page whose theme is its own (no pick wrote it)", () => {
    const own = structuredClone(screen);
    const pg = own.pages.find((x: { id: string }) => x.id === PAGE8);
    delete pg.appliedTheme;
    const next = applyLookToLevel(config(own), lookPreset({ id: "cyberspec", name: "Cyberspec", description: "" }), at);
    expect(lookOn(next)).toBe("theme.f3nn3x.anime");
  });

  it("leaves a page alone when a pick is made on another page", () => {
    const main = screen.pages[0].id;
    const next = applyLookToLevel(config(), lookPreset({ id: "cyberspec", name: "Cyberspec", description: "" }), { kind: "page", profileId: screen.id, pageId: main });
    expect(lookOn(next)).toBe("theme.f3nn3x.anime");
    expect(lookOn(next, main)).toBe("cyberspec");
  });
});

describe("the toast names the pages a pick at the screen took back", () => {
  it("lists Page 8 for the owner's screen, and says so", async () => {
    const { pagesReleased } = await import("@/lib/theme-apply");
    const { lookToast } = await import("@/components/studio/theme-messages");
    expect(pagesReleased(config(), screen.id)).toEqual(["Page 8"]);
    expect(lookToast("Cyberspec", "screen", false, "MyDefault", ["Page 8"]).sub).toContain("Page 8 follows MyDefault again.");
    expect(lookToast("Cyberspec", "page", false, "MyDefault", ["Page 8"]).sub).not.toContain("follows");
  });
});
