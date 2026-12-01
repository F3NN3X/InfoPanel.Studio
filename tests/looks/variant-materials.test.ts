// A variant that wears a card of its own (the Look's `surface` naming one of its materials), a material's own faint text and track,
// and pack CSS that paints the card itself: the theme packages' palettes (Glass's four skies, Cozy's light and dark cards).
import { describe, expect, it } from "vitest";
import { lookMaterialId, resolveVariant, type Look, withVariantCards } from "@/looks/look";
import { scopePackCss } from "@/looks/pack-css";
import { stillVar } from "@/looks/pack-stills";
import { type PackSource, validatePack } from "@/looks/pack-validate";
import { sampleCards } from "@/looks/sample-cards";
import { cardOf, forgetUserPack, register, userPackOf } from "@/looks/user-packs";
import { readPackDir } from "../../tools/validate-pack.mjs";

// biome-ignore lint/suspicious/noExplicitAny: the fixtures edit parsed JSON of any shape.
type Json = any;
const BASE: PackSource = readPackDir("tests/fixtures/packs/sample/field-kit", /\.tsx?$/);

/** Field Kit (a cream card, dark ink) with a night card beside it and a palette for each. */
function palettes(edit: (look: Json) => void = () => {}): PackSource {
  const look = structuredClone(BASE.look) as Json;
  look.t2.materials.night = { kind: "solid", tone: "dark", export: "#16181D", background: "#16181D" };
  look.variants = [
    { id: "day", name: "Day", values: { surface: "look-field-kit", accent: "#8A5C00", textColor: "#1A1C21", mutedColor: "#5E5A52" } },
    { id: "night", name: "Night", values: { surface: "night", accent: "#F2C230", textColor: "#EFE8D8", mutedColor: "#A9A395", ok: "#6FD68C", warn: "#F2C230", crit: "#FF8A6A" } },
  ];
  edit(look);
  return { ...BASE, look };
}
const contrast = (src: PackSource) => validatePack(src).filter((i) => i.severity === "error" && (i.rule === "contrast" || i.rule === "tone"));

describe("a variant's own card", () => {
  it("is worn as look-<id>--<name> in a pack; the default material stays look-<id>, an app material stays as written", () => {
    const look = palettes().look as Look;
    expect(lookMaterialId(look, "night")).toBe("look-field-kit--night");
    expect(lookMaterialId(look, "look-field-kit")).toBe("look-field-kit");
    const worn = withVariantCards({ ...look, variants: [...look.variants!, { id: "g", name: "G", values: { surface: "glass" } }] }, "theme.me.kit");
    expect(worn.variants!.map((v) => resolveVariant(worn, v).values.surface)).toEqual(["look-theme.me.kit", "look-theme.me.kit--night", "glass"]);
    // a built-in Look's materials are the app's: resolving a variant leaves its surface as written
    expect(resolveVariant(look, look.variants![1]).values.surface).toBe("night");
  });

  it("registers every material of the Look, and lets them go with the pack", () => {
    const src = palettes();
    const pack = userPackOf(src, true, { id: "vm-test", base: "/x/" });
    expect(register("vm-test", pack)).toBe(true);
    expect(sampleCards["look-vm-test"]?.tone).toBe("light");
    expect(sampleCards["look-vm-test--night"]?.tone).toBe("dark");
    forgetUserPack("vm-test");
    expect(sampleCards["look-vm-test--night"]).toBeUndefined();
  });

  it("is read with that variant's colours alone, so one Look can hold a light and a dark palette", () => {
    expect(contrast(palettes())).toEqual([]);
  });

  it("still refuses a variant whose text can't be read on its own card", () => {
    const issues = contrast(palettes((look) => (look.variants[1].values.textColor = "#3A3A3A")));
    expect(issues.map((i) => i.message)).toEqual([expect.stringContaining("variant night textColor #3A3A3A")]);
  });

  it("reads the Look's own colours on its card where the variant sets none", () => {
    const issues = contrast(palettes((look) => delete look.variants[1].values.mutedColor));
    expect(issues.map((i) => i.message)).toEqual([expect.stringContaining("variant night mutedColor #5E5A52")]);
  });
});

describe("a material's own faint text and track", () => {
  const vivid = (m: Json) =>
    palettes((look) => {
      look.t2.materials.night = { kind: "gradient", tone: "dark", export: "#3A2BB8", background: "linear-gradient(#3A2BB8, #6E2AC4)", ...m };
      Object.assign(look.variants[1].values, { textColor: "#FFFFFF", mutedColor: "#E0DCF5", crit: "#FFC2B8" });
    });

  it("takes the place of the tone's on a card the tone's grey can't be read on", () => {
    expect(contrast(vivid({})).map((i) => i.message)).toEqual([expect.stringContaining("the shell's faint text #8a8a94")]);
    expect(contrast(vivid({ faint: "#E4E6FF", track: "#FFFFFF33" }))).toEqual([]);
  });

  it("is an opaque colour that is read on its card, and a track colour", () => {
    expect(contrast(vivid({ faint: "#E4E6FF80" })).map((i) => i.message)).toContainEqual(expect.stringContaining("faint #E4E6FF80: an opaque"));
    expect(contrast(vivid({ faint: "#5A4ED0" })).map((i) => i.message)).toContainEqual(expect.stringContaining("its own faint text"));
    expect(contrast(vivid({ faint: "#E4E6FF", track: "nope" })).map((i) => i.message)).toContainEqual(expect.stringContaining("track nope"));
  });

  it("reaches the card the material is worn as", () => {
    const look = vivid({ faint: "#E4E6FF", track: "#FFFFFF33" }).look as Look;
    expect(cardOf("vm", look, "night")?.text).toEqual({ faint: "#E4E6FF", track: "#FFFFFF33" });
    expect(cardOf("vm", look)?.text).toBeUndefined();
  });
});

describe("pack CSS on the card itself", () => {
  it("reaches the card that is the scope's root as well as a card inside it", () => {
    expect(scopePackCss("p", '[data-part="card"]::after { content: ""; height: 4px; background: #000000 } [data-part="chip"] { color: #111111 }')).toBe(
      '@layer look{@scope ([data-look="p"]){:scope[data-part="card"]::after, [data-part="card"]::after{content:"";height:4px;background:#000000;position:absolute;pointer-events:none;z-index:0;}[data-part="chip"]{color:#111111;}}}'
    );
  });
});

describe("pack images on the cards", () => {
  const enc = (s: string) => new TextEncoder().encode(s);
  const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${body}</svg>`;
  const MOVING = svg('<style>@keyframes spin { to { transform: rotate(360deg); } } .r { animation: spin 4s linear infinite; }</style><rect class="r" width="4" height="4" fill="#ffffff"/>');
  /** Palettes with images in the night card's paint and `files` added to the folder (listed in pack.json). */
  function withImages(background: string, files: Record<string, string>): PackSource {
    const src = palettes((look) => (look.t2.materials.night.background = background));
    const added = Object.entries(files).map(([name, text]) => ({ path: `assets/${name}`, size: enc(text).length, bytes: enc(text) }));
    const pack = structuredClone(src.pack) as Json;
    const all = [...src.files, ...added];
    pack.assets = all.filter((f) => f.path.startsWith("assets/")).map((f) => ({ file: f.path.slice(7), bytes: f.size }));
    return { ...src, pack, files: all };
  }
  const errors = (src: PackSource) => validatePack(src).filter((i) => i.severity === "error");

  it("lets a material's paint name the pack's own images, and refuses one that isn't in the pack or isn't an image", () => {
    expect(errors(withImages("url(assets/snow.svg) bottom/100% 9px no-repeat, #16181D", { "snow.svg": svg('<rect width="10" height="2" fill="#ffffff"/>') }))).toEqual([]);
    expect(errors(withImages("url(assets/gone.svg) bottom/100% 9px no-repeat, #16181D", {})).map((i) => i.rule)).toContain("asset-missing");
    expect(errors(withImages("url(https://example.com/x.svg) bottom/100% 9px no-repeat, #16181D", {})).length).toBeGreaterThan(0);
    expect(errors(withImages("url(assets/snow.svg) top/10px 10px, image-set(x) #16181D", { "snow.svg": svg("") })).map((i) => i.rule)).toContain("injection");
  });

  it("takes an animated SVG on a card, a few at most", () => {
    expect(errors(withImages("url(assets/a.svg) center/20px 20px repeat, #16181D", { "a.svg": MOVING }))).toEqual([]);
    const five = Object.fromEntries(["a", "b", "c", "d", "e"].map((n) => [`${n}.svg`, MOVING]));
    const many = withImages(`${Object.keys(five).map((n) => `url(assets/${n}) center/20px 20px repeat`).join(", ")}, #16181D`, five);
    expect(errors(many).map((i) => i.rule)).toContain("svg-animation");
  });

  it("serves the images from the pack's folder and reads an animated one through its still", () => {
    const src = withImages("url(assets/a.svg) center/20px 20px repeat, url(assets/snow.svg) bottom/100% 9px no-repeat, #16181D", { "a.svg": MOVING, "snow.svg": svg("") });
    const pack = userPackOf(src, true, { id: "theme.me.kit", base: "/api/packages/theme.me.kit/assets/" });
    const moving = "/api/packages/theme.me.kit/assets/a.svg";
    expect(Object.keys(pack.stills ?? {})).toEqual([moving]);
    expect(pack.stills?.[moving]).toMatch(/^data:image\/svg\+xml/);
    expect(decodeURIComponent(pack.stills?.[moving] ?? "")).not.toContain("animation");
    expect(register("theme.me.kit", pack, "/api/packages/theme.me.kit/")).toBe(true);
    const bg = String(sampleCards["look-theme.me.kit--night"]?.s.background);
    expect(bg).toContain(`var(${stillVar(moving)}, url("${moving}"))`);
    expect(bg).toContain('url("/api/packages/theme.me.kit/assets/snow.svg")');
    forgetUserPack("theme.me.kit");
  });

  it("swaps each animated image for its still in the pack's sheet while the page allows no motion", () => {
    const stills = { "/p/assets/a.svg": "data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E" };
    const css = scopePackCss("p", '[data-part="card"]::after { content: ""; height: 8px; background: url(assets/a.svg) center/8px 8px repeat, #00000000 }', { user: true, base: "/p/", stills });
    expect(css).toContain(`:root[data-pack-still]{${stillVar("/p/assets/a.svg")}:url("data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E");}`);
    expect(css).toContain(`var(${stillVar("/p/assets/a.svg")}, url(/p/assets/a.svg))`);
  });
});
