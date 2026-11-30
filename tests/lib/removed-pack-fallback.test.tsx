// @vitest-environment happy-dom
// The 13 built-in theme packs no longer ship: they are theme packages (`theme.f3nn3x.<name>`, F3NN3X/infopanel-themes). A
// config saved while one was worn still names it (`lookId: "field-kit"`, its card `look-field-kit`, a v16 snapshot of
// `builtin:look-term`). It must read with no error and draw Classic, keeping the id as stored, as for any Look id this build
// does not know: a user pack of that name, if one is installed, is what it finds.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lookName } from "@/components/studio/look-gallery-model";
import { CONFIG_VERSION, defaultConfig, readConfig, readImportedConfig, type DashboardConfig, type StoredConfig } from "@/lib/layout";
import { V17_SAMPLE_LOOK_IDS } from "@/lib/look-migrate";
import { appearanceOf, resolveWith } from "@/lib/style-resolve";
import { lookIdOf } from "@/lib/theme-model";
import { lookOf } from "@/lib/theme-skins";
import { isLookId, loadLook } from "@/looks";
import { DEFAULT_MATERIAL, MATERIALS } from "@/looks/materials";
import { PACK_IDS, usePack } from "@/looks/pack";
import { sharedPack } from "@/looks/pack-load";
import { resolveSurface, skinOfLook } from "@/widgets/core/theme";

// The server has no user pack of these names: every read of /api/packs is a 404, as a server with none answers.
// (the DOM setup unstubs the globals after each test, so the stub goes in before each)
const asked: string[] = [];
beforeEach(() => {
  vi.stubGlobal("fetch", async (url: string | URL) => {
    asked.push(String(url));
    return new Response("", { status: 404 });
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** A page that wears Field Kit, as a kiosk page whose screen names it. */
function Page() {
  return <main data-testid="page" data-pack={usePack("field-kit")?.id ?? ""} />;
}

/** A current config whose screen, page and widget wear a removed pack, with the pack's card stored as well. */
function wearing(id: string): StoredConfig {
  const base = defaultConfig();
  const p = base.profiles[0];
  const values = { lookId: id, surface: `look-${id}`, accent: "#123456" };
  const placement = { id: "z1", module: "CpuMonitor", colStart: 1, rowStart: 1, colSpan: 2, rowSpan: 2, visible: true, settings: { lookId: id } };
  const page = { ...p.pages[0], widgetTheme: { values: { lookId: id }, follow: { skin: false } }, placements: [placement] };
  return JSON.parse(JSON.stringify({ ...base, profiles: [{ ...p, widgetTheme: { values }, appliedTheme: { id: `builtin:look-${id}`, name: id, values }, pages: [page] }] }));
}

/** The Look the screen's page shows, and what its widget resolves to. */
function drawn(c: DashboardConfig) {
  const p = c.profiles[0];
  const pg = p.pages[0];
  const levels = appearanceOf(c, { ...p, pageId: pg.id, pageTheme: pg.widgetTheme });
  const settings = resolveWith(levels, pg.placements[0].settings, pg.placements[0].follow) ?? {};
  return { look: lookIdOf(levels), settings };
}

describe("a Look id of a removed built-in pack", () => {
  it.each(V17_SAMPLE_LOOK_IDS)("%s is no Look of this build: Classic, by name too, with no Look data or pack", async (id) => {
    expect(isLookId(id)).toBe(false);
    expect(lookOf(id)).toBe("classic");
    expect(lookName(id)).toBe("Classic");
    expect(await loadLook(id)).toBeUndefined();
    expect(PACK_IDS.has(id)).toBe(false);
    expect(await sharedPack(id)).toBeUndefined();
    expect(skinOfLook(id)).toBeUndefined();
  });

  it("its card draws the default card", () => {
    for (const id of V17_SAMPLE_LOOK_IDS) expect(resolveSurface(`look-${id}`, undefined), id).toBe(MATERIALS[DEFAULT_MATERIAL]);
  });

  it("a page that wears it draws no pack, before and after the effect runs", async () => {
    render(<Page />);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByTestId("page").dataset.pack).toBe("");
  });
});

describe("a config saved wearing a removed pack", () => {
  it.each(["field-kit", "cyberspec", "term"])("%s: reads with no error, keeps the id at every level and draws Classic", async (id) => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const before = asked.length;
    const c = await readConfig(wearing(id));
    const p = c.profiles[0];
    expect([p.widgetTheme?.values?.lookId, p.pages[0].widgetTheme?.values?.lookId, p.pages[0].placements[0].settings?.lookId]).toEqual([id, id, id]);
    const { look, settings } = drawn(c);
    expect(look).toBe("classic");
    expect(skinOfLook(settings.lookId)).toBeUndefined();
    // the stored card is one this build does not hold: the default card
    expect(resolveSurface(String(settings.surface), undefined)).toBe(MATERIALS[DEFAULT_MATERIAL]);
    // it asked the server for a user pack of that name (a copy of the old pack may be one), found none and registered nothing
    expect(asked.slice(before).some((u) => u.includes(`/api/packs/${id}/`))).toBe(true);
    expect(PACK_IDS.has(id)).toBe(false);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it("an imported file (a screen or config from elsewhere) reads the same", async () => {
    const c = await readImportedConfig(wearing("holo"));
    expect(c.profiles[0].widgetTheme?.values?.lookId).toBe("holo");
    expect(drawn(c).look).toBe("classic");
  });

  it("a v16 config that applied the old Term sample theme upgrades, names its Look, drops its card and draws Classic", async () => {
    const v16 = {
      version: 16,
      activeProfile: "auto",
      profiles: [
        {
          id: "s", name: "S", width: 1920, height: 550, cols: 12, rows: 4,
          widgetTheme: { values: { surface: "look-term", accent: "#8BE37A" } },
          appliedTheme: { id: "builtin:look-term", name: "Term", values: { surface: "look-term", accent: "#8BE37A" } },
          pages: [{ id: "a", name: "A", placements: [{ id: "z", module: "CpuMonitor", colStart: 1, rowStart: 1, colSpan: 2, rowSpan: 2, visible: true }] }],
        },
      ],
    } as unknown as StoredConfig;
    for (const read of [readConfig, readImportedConfig]) {
      const c = await read(JSON.parse(JSON.stringify(v16)));
      expect(c.version).toBe(CONFIG_VERSION);
      const p = c.profiles[0];
      // v17 named the Look the screen applied; v18 left its own card to the Look, which this build does not have
      expect(p.widgetTheme?.values).toEqual({ lookId: "term", accent: "#8BE37A" });
      expect(p.appliedTheme?.values).toEqual({ lookId: "term", accent: "#8BE37A" });
      const { look, settings } = drawn(c);
      expect(look).toBe("classic");
      expect(settings.surface).toBeUndefined();
      expect(settings.accent).toBe("#8BE37A");
    }
  });
});
