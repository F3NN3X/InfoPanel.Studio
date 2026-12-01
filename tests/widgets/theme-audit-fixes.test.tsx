// What the theme audit (tools/qa/theme-audit.mjs, Dec 2026) found widgets drawing that was not the worn Look's, each fixed at its cause:
// a series a pack Look leaves unset drew the widget's own Tailwind colour, the blocks meter and the braille graph a fixed hue ramp, the
// kit's info chip a fixed cyan, a gauge's text the system face, and status text, dots and badges the dark literals on any card.
import { describe, expect, it } from "vitest";
import { WARNING_COLOR } from "@/components/alerts/alert-model";
import { gaugeSvg } from "@/lib/infopanel/gauges/vector-svg";
import { normalizeGauge } from "@/lib/infopanel/gauges/vector";
import { STARTERS } from "@/lib/infopanel/gauges/presets";
import { packMarks, t3Tokens } from "@/widgets/core/t3-tokens";
import { blockColor } from "@/widgets/core/primitives";
import { STATE, STATUS_INK, seriesColour } from "@/widgets/core/theme";
import { toneColor } from "@/widgets/shared/layout-kit";
import { readFileSync } from "node:fs";

describe("a series a pack Look leaves unset", () => {
  it("draws the card's contract series under a pack, the widget's own under Classic and the skins", () => {
    const pack = packMarks({ t3: {}, packId: "theme.f3nn3x.paper" });
    expect(seriesColour(pack, 2, "#a78bfa")).toBe("var(--w-s2)");
    // Classic's T3 with no pack: as before (v8 parity)
    expect(seriesColour(packMarks({ t3: { "series-1": "" } }), 2, "#a78bfa")).toBe("#a78bfa");
    expect(t3Tokens({ "series-1": "" })).toEqual({});
    // a series the pack sets is its own either way
    expect(seriesColour(packMarks({ t3: { "series-1": "#ff0000" } }), 1, "#a78bfa")).toBe("var(--w-s1)");
  });
});

describe("the kit's ramps and chips wear the card's colours", () => {
  it("the blocks meter runs the card's OK, warning and critical, bottom to top", () => {
    expect(blockColor(0, 5)).toBe("color-mix(in oklab, var(--w-ok), var(--w-warn) 0%)");
    expect(blockColor(2, 5)).toBe("color-mix(in oklab, var(--w-ok), var(--w-warn) 100%)");
    expect(blockColor(4, 5)).toBe("color-mix(in oklab, var(--w-warn), var(--w-crit) 100%)");
    for (let i = 0; i < 14; i++) expect(blockColor(i, 14)).not.toMatch(/oklch\(\d/);
  });

  it("the info chip is the accent under a pack Look, the kit's signal cyan under Classic", () => {
    expect(toneColor("info", true)).toBe("var(--wp-slab-info, var(--w-accent))");
    expect(toneColor("info")).toBe("var(--wp-slab-info, #5EF6FF)");
  });

  it("status text, dots and badges read the card's status colours, the literal set under them", () => {
    expect(STATUS_INK).toEqual({ ok: `var(--w-ok, ${STATE.ok})`, warn: `var(--w-warn, ${STATE.warn})`, crit: `var(--w-crit, ${STATE.crit})` });
  });
});

describe("a gauge's text with no font of its own", () => {
  const gauge = normalizeGauge(STARTERS.find((s) => s.name === "Theme ring with value")!.gauge);
  it("takes the card's face under a pack Look, the system's under Classic and when baked for InfoPanel", () => {
    expect(gaugeSvg(gauge, 0.5, { mode: "live", font: "inherit" })).toContain("font-family:inherit");
    expect(gaugeSvg(gauge, 0.5, { mode: "live" })).toContain("font-family:system-ui");
    expect(gaugeSvg(gauge, 0.5)).toContain("font-family:system-ui");
  });
});

describe("a warning alert", () => {
  it("draws the widgets' warn amber as critical draws their crit red, darker on a light page", () => {
    expect(WARNING_COLOR).toBe("var(--alert-warning)");
    const css = readFileSync("src/index.css", "utf8");
    expect(css).toMatch(new RegExp(`:root \\{[^}]*--alert-warning: ${STATE.warn};`));
    expect(css).toMatch(/:root\[data-mode=light\] \{[^}]*--alert-warning: #a15c07;/);
  });
});

describe("a light card's status inks", () => {
  it("are darkened only as far as they must be to read on that card", async () => {
    const { readableInks } = await import("@/looks/contract");
    const { contrastOf, STATUS_LIGHT } = await import("@/looks/status");
    // Field Kit's cream card: the light set's warning was 4.25:1 there
    const out = readableInks({ "--w-warn": STATUS_LIGHT.warn, "--w-ok": STATUS_LIGHT.ok, "--w-crit": "var(--x)" }, "#EFE8D8");
    expect(contrastOf(out["--w-warn"], "#EFE8D8")!).toBeGreaterThanOrEqual(4.5);
    expect(out["--w-crit"]).toBeUndefined();
    // on white the set reads on the card; its warning on its own chip (the Paper Look's notices held it at 3.9:1) is darkened to read there
    const { CHIP_TINT } = await import("@/looks/contract");
    const { overHex } = await import("@/looks/status");
    const white = readableInks({ "--w-warn": STATUS_LIGHT.warn }, "#ffffff")["--w-warn"];
    expect(contrastOf(white, overHex("#ffffff", white, CHIP_TINT)!)!).toBeGreaterThanOrEqual(4.5);
    // a card the check cannot read: nothing changes
    expect(readableInks({ "--w-warn": STATUS_LIGHT.warn }, "hsl(var(--card))")).toEqual({});
  });
});

describe("a card's status inks on the OSD panel it paints", () => {
  it("read there too: lighter on a dark card, darker on a light one, and as written where they already read", async () => {
    const { readableInks, OSD_TINT } = await import("@/looks/contract");
    const { contrastOf, oklabMix, STATUS, STATUS_LIGHT } = await import("@/looks/status");
    // CSS's own mix: halfway from black to white in OKLab is L 0.5, sRGB #636363
    expect(oklabMix("#000000", "#ffffff", 0.5)).toBe("#636363");
    // macOS's raised card: the crit red held 3.6:1 on its OSD panel
    const mac = { "--w-fg": "#f4f4f5", "--w-crit": STATUS.crit, "--w-ok": STATUS.ok };
    const out = readableInks(mac, "#2d2d32");
    const panel = oklabMix("#2d2d32", "#f4f4f5", OSD_TINT)!;
    expect(contrastOf(out["--w-crit"], panel)!).toBeGreaterThanOrEqual(4.5);
    expect(contrastOf(out["--w-crit"], "#2d2d32")!).toBeGreaterThan(contrastOf(STATUS.crit, "#2d2d32")!);
    // Cozy's cream: the light set's red was 4.4:1 on the panel
    const cozy = readableInks({ "--w-fg": "#2b2118", "--w-crit": STATUS_LIGHT.crit }, "#efe7da");
    expect(contrastOf(cozy["--w-crit"], oklabMix("#efe7da", "#2b2118", OSD_TINT)!)!).toBeGreaterThanOrEqual(4.5);
    // Classic's zinc card: the dark set reads on it and on its panel, so nothing changes
    expect(readableInks({ "--w-fg": "#f4f4f5", "--w-crit": STATUS.crit, "--w-ok": STATUS.ok, "--w-warn": STATUS.warn }, "#09090b")).toEqual({});
  });
});

describe("ink over art (ON_ART)", () => {
  it("takes the card's accent lifted to read on the dark art, and the dark status set", async () => {
    const { ON_ART } = await import("@/looks/contract");
    const { STATUS } = await import("@/looks/status");
    expect(ON_ART).toMatchObject({ "--w-accent": "var(--w-accent-art)", "--w-ok": STATUS.ok, "--w-warn": STATUS.warn, "--w-crit": STATUS.crit });
    // set on the card, where its own accent is (a part's --w-accent cannot name itself)
    expect(readFileSync("src/index.css", "utf8")).toMatch(/\[data-part="card"\] \{\s*--w-accent-art: oklch\(from var\(--w-accent\) max\(l, 0\.72\) c h\);/);
  });
});

describe("a light card's series", () => {
  it("turn the accent's hue no lighter than L 0.48, where every hue reads as text; a dark card's keep the accent's lightness", async () => {
    const { contractVars } = await import("@/looks/contract");
    const light = contractVars("light", "#EFE8D8", "#2F6B3F") as Record<string, string>;
    expect(light["--w-s1"]).toBe("var(--w-accent)");
    expect(light["--w-s3"]).toBe("oklch(from var(--w-accent) min(l, 0.48) c calc(h + 120))");
    expect((contractVars("dark", "#09090b", "#34d399") as Record<string, string>)["--w-s3"]).toBe("oklch(from var(--w-accent) l c calc(h + 120))");
  });
});

describe("a Steam friend's state", () => {
  it("is drawn in Steam's colours, marked as data, and an idle one toward the card's muted ink so its text still reads", async () => {
    const { STEAM_COLOURS, idleOf, FRIEND_COLORS } = await import("@/widgets/shared/friends-data");
    expect(STEAM_COLOURS).toEqual({ "data-theme-data": "Steam's status colours" });
    expect(idleOf(FRIEND_COLORS.ingame)).toBe("color-mix(in oklab, #90ba3c 55%, var(--w-muted))");
    expect(idleOf(FRIEND_COLORS.ingame)).not.toContain("transparent");
  });
});

describe("the kit's info tone under a skin", () => {
  it("is the accent under any Look but Classic (the skins have no cyan)", async () => {
    const { ownLook } = await import("@/widgets/shared/layout-kit");
    expect(ownLook({ skin: "ink" })).toBe(true);
    expect(ownLook({ skin: "default", packLook: true })).toBe(true);
    expect(ownLook({ skin: "default" })).toBe(false);
    expect(ownLook({})).toBe(false);
  });
});

describe("a heat cell's ink", () => {
  it("is read off its own opaque fill, at full alpha: white on a dark fill, near black on a light one", async () => {
    const { cellInk } = await import("@/widgets/core-heatmap/CoreHeatmap");
    expect(cellInk("red")).toBe("oklch(from red round(nearest, clamp(0, (0.565 - l) * 1000, 1), 1) 0 0 / 1)");
  });
});
