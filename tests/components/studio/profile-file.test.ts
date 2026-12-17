import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { newStored } from "@/lib/infopanel/import/stored";
import { defaultConfig, newProfile, type DashboardConfig, type MonitorProfile } from "@/lib/layout";
import { restoreAssets } from "@/lib/profile-assets";
import { bundledScreenPayload, importedProfile, parseProfileFile, PROFILE_FILE_TYPE, profileFileText, screenPayload } from "@/components/studio/profile-file";

function profile(): MonitorProfile {
  const base = newProfile("Wide", 1920, 550);
  return {
    ...base,
    gap: 8,
    pages: [
      { id: "p1", name: "Main", placements: [{ id: "z1", module: "SystemOverview", colStart: 1, rowStart: 1, colSpan: 4, rowSpan: 2, visible: true }] },
      { id: "p2", name: "Two", placements: [] },
    ],
    rotate: { enabled: true, seconds: 20, pages: ["p2"] },
  };
}

const ok = async (text: string): Promise<MonitorProfile> => {
  const parsed = await parseProfileFile(text);
  if ("error" in parsed) throw new Error(parsed.error);
  return parsed.profile;
};
const error = async (text: string): Promise<string> => {
  const parsed = await parseProfileFile(text);
  if (!("error" in parsed)) throw new Error("accepted");
  return parsed.error;
};

describe("profile file", () => {
  it("keeps a screen's edges option through export and import, and drops a bad one", async () => {
    const touch = { ...profile(), edges: "touch" as const };
    expect((await ok(profileFileText(touch))).edges).toBe("touch");
    expect((await ok(profileFileText({ ...profile(), edges: "flush" } as never))).edges).toBeUndefined();
  });

  it("round-trips a profile through export and import", async () => {
    const source = profile();
    expect(await ok(profileFileText(source))).toEqual(source);
  });

  it("round-trips an InfoPanel screen with its canvas, and does not import the edit time", async () => {
    const canvas = newStored({ name: "Desk", width: 800, height: 480, now: new Date("2026-10-25T10:00:00Z") });
    const source = profile();
    source.updatedAt = "2026-10-25T10:00:00.000Z";
    source.pages[0].placements.push({ id: "c1", module: "infopanel", colStart: 1, rowStart: 3, colSpan: 4, rowSpan: 2, visible: true, canvas });
    const back = await ok(profileFileText(source));
    expect(back.pages[0].placements[1].canvas).toEqual(canvas);
    expect(back.updatedAt).toBeUndefined();
    expect(screenPayload({ ...defaultConfig(), profiles: [source] }, source)).toMatchObject({ name: "Wide.json" });
  });

  it("keeps the screen's page font through export and import, and drops an unknown one", async () => {
    const source = { ...profile(), font: "inter" as const };
    expect((await ok(profileFileText(source))).font).toBe("inter");
    expect((await ok(JSON.stringify({ ...profile(), font: "comic" }))).font).toBeUndefined();
  });

  it("carries the envelope that tells it from other JSON", async () => {
    const file = JSON.parse(profileFileText(profile()));
    expect(file).toMatchObject({ type: PROFILE_FILE_TYPE, version: 1 });
  });

  it("takes a bare profile as Copy profile JSON gives it", async () => {
    const source = profile();
    expect(await ok(JSON.stringify(source, null, 2))).toEqual(source);
  });

  it("takes a bare profile through the v17 step: an older build's skins and sample theme become Looks, a v17 one is unchanged", async () => {
    const term = { id: "builtin:look-term", name: "Term", values: { surface: "look-term" } };
    const older = { ...profile(), widgetTheme: { values: { surface: "look-term" } }, appliedTheme: term, pages: [{ id: "p1", name: "Main", widgetTheme: { values: { skin: "hud" }, follow: { skin: false } }, placements: [{ id: "z1", module: "SystemOverview", colStart: 1, rowStart: 1, colSpan: 4, rowSpan: 2, visible: true, settings: { skin: "auto" } }] }] };
    const upgraded = await ok(JSON.stringify(older));
    // config v18 leaves the Look's own card to the Look
    expect(upgraded.widgetTheme?.values).toEqual({ lookId: "term" });
    expect(upgraded.appliedTheme?.values).toEqual({ lookId: "term" });
    expect(upgraded.pages[0].widgetTheme?.values).toEqual({ lookId: "hud" });
    expect(upgraded.pages[0].placements[0].settings).toEqual({ lookId: "classic" });
    expect(await ok(JSON.stringify(upgraded))).toEqual(upgraded);
  });

  it("upgrades an old-version profile: legacy zones move onto a first page", async () => {
    const { pages: _pages, ...rest } = profile();
    const legacy = { ...rest, placements: [{ id: "z1", module: "SystemOverview", colStart: 1, rowStart: 1, colSpan: 4, rowSpan: 2, visible: true }] };
    const upgraded = await ok(JSON.stringify({ type: PROFILE_FILE_TYPE, version: 1, configVersion: 2, profile: legacy }));
    expect(upgraded.pages).toHaveLength(1);
    expect(upgraded.pages[0].placements.map((p) => p.id)).toEqual(["z1"]);
    expect(upgraded).not.toHaveProperty("placements");
  });

  it("says which version an older file was upgraded from, and nothing for a current or bare one", async () => {
    const { pages: _pages, ...rest } = profile();
    const legacy = { ...rest, placements: [] };
    const older = await parseProfileFile(JSON.stringify({ type: PROFILE_FILE_TYPE, version: 1, configVersion: 2, profile: legacy }));
    expect(older).toMatchObject({ upgradedFrom: 2 });
    expect(await parseProfileFile(profileFileText(profile()))).not.toHaveProperty("upgradedFrom");
    expect(await parseProfileFile(JSON.stringify(profile()))).not.toHaveProperty("upgradedFrom");
  });

  it("rejects files that are not a profile", async () => {
    expect(await error("not json")).toMatch(/JSON/);
    expect(await error("[]")).toMatch(/Not a profile/);
    expect(await error(JSON.stringify(defaultConfig()))).toMatch(/Not a profile/);
    expect(await error(JSON.stringify({ type: PROFILE_FILE_TYPE, version: 1, profile: null }))).toMatch(/Not a profile/);
  });

  it("rejects a profile that fails normalisation: no name or size", async () => {
    const { name: _name, ...nameless } = profile();
    expect(await error(JSON.stringify(nameless))).toMatch(/name and a size/);
    expect(await error(JSON.stringify({ ...profile(), width: "wide" }))).toMatch(/name and a size/);
    expect(await error(JSON.stringify({ ...profile(), height: 0 }))).toMatch(/name and a size/);
  });

  it("rejects a grid or size outside the studio's limits", async () => {
    for (const bad of [{ cols: NaN }, { cols: "abc" }, { cols: 1e9 }, { cols: 1 }, { rows: 0 }, { rows: 25 }, { width: 1e12 }, { height: 20001 }]) {
      expect(await error(JSON.stringify({ ...profile(), ...bad }))).toMatch(/grid|name and a size/);
    }
    expect((await ok(JSON.stringify({ ...profile(), cols: 24, rows: 24, width: 20000 }))).cols).toBe(24);
  });

  it("drops an unknown fit and keeps only the known fields", async () => {
    const parsed = await ok(JSON.stringify({ ...profile(), fit: "stretch", evil: "x".repeat(50), pages: [{ ...profile().pages[0], junk: 1 }] }));
    expect(parsed.fit).toBeUndefined();
    expect(parsed).not.toHaveProperty("evil");
    expect(parsed.pages[0]).not.toHaveProperty("junk");
    expect(parsed.pages[0].name).toBe("Main");
  });

  it("refuses a file over 5 MB", async () => {
    expect(await error(" ".repeat(5 * 1024 * 1024 + 1))).toMatch(/over 5 MB/);
  });

  it("drops canvas zones that hold only a ref and counts them", async () => {
    const source = profile();
    source.pages[0].placements.push({ ...source.pages[0].placements[0], id: "c1", module: "infopanel", canvasRef: "abc.json" });
    const parsed = await parseProfileFile(JSON.stringify(source));
    if ("error" in parsed) throw new Error(parsed.error);
    expect(parsed.skippedCanvases).toBe(1);
    expect(parsed.profile.pages[0].placements.map((p) => p.id)).toEqual(["z1"]);
  });

  it("keeps the applied theme, and a page's groups, snap and own theme (#239)", async () => {
    const source = profile();
    const applied = { id: "builtin:tpl-gaming", name: "Gaming", tokens: { primary: "0 0% 98%" }, radius: 0.5, values: { accent: "#22d3ee" }, zones: { z1: { was: {}, now: { accent: "#22d3ee" } } } };
    source.appliedTheme = applied;
    source.pages[0] = { ...source.pages[0], groups: [{ id: "g1", name: "Group" }], snapItems: false, appliedTheme: { id: "t", name: "T", values: {} } };
    source.pages[0].placements[0].groupId = "g1";
    const back = await ok(profileFileText(source));
    expect(back.appliedTheme).toEqual(applied);
    expect(back.pages[0].groups).toEqual([{ id: "g1", name: "Group" }]);
    expect(back.pages[0].snapItems).toBe(false);
    expect(back.pages[0].appliedTheme?.id).toBe("t");
  });

  it("says when a pre-v16 screen had no look of its own, so it comes in with the built-in look (#240)", async () => {
    const file = (extra: object) => JSON.stringify({ type: PROFILE_FILE_TYPE, version: 1, configVersion: 15, profile: { ...profile(), ...extra } });
    const shared = await parseProfileFile(file({}));
    expect("sharedLook" in shared && shared.sharedLook).toBe(true);
    const own = await parseProfileFile(file({ theme: { primary: "200 80% 50%" } }));
    expect("profile" in own && own.sharedLook).toBeFalsy();
    const current = await parseProfileFile(profileFileText(profile()));
    expect("profile" in current && current.sharedLook).toBeFalsy();
  });

  it("rejects a file from a newer version", async () => {
    expect(await error(JSON.stringify({ type: PROFILE_FILE_TYPE, version: 99, profile: profile() }))).toMatch(/newer/);
    expect(await error(JSON.stringify({ type: PROFILE_FILE_TYPE, version: 1, configVersion: 99, profile: profile() }))).toMatch(/newer.*update InfoPanel Studio to open it/);
  });
});

describe("importedProfile", () => {
  const config: DashboardConfig = { ...defaultConfig(), profiles: [{ ...profile(), id: "a" }] };

  it("gives fresh ids and a name no other profile has", () => {
    const imported = importedProfile(config, profile());
    expect(imported.id).not.toBe(profile().id);
    expect(imported.name).toBe("Wide 2");
    expect(imported.pages.map((p) => p.id)).not.toContain("p1");
    expect(imported.pages[0].placements[0].id).not.toBe("z1");
    expect(imported.rotate?.pages).toEqual([imported.pages[1].id]);
  });

  it("moves an applied theme's zone writes to the zones' new ids", () => {
    const source = { ...profile(), appliedTheme: { id: "t", name: "T", values: {}, zones: { z1: { was: {}, now: { accent: "#fff" } }, gone: { was: {}, now: {} } } } };
    const imported = importedProfile(config, source);
    expect(imported.appliedTheme?.zones).toEqual({ [imported.pages[0].placements[0].id]: { was: {}, now: { accent: "#fff" } } });
  });

  it("keeps a name that is free", () => {
    expect(importedProfile({ ...config, profiles: [] }, profile()).name).toBe("Wide");
  });
});

describe("screenPayload", () => {
  it("is the profile file, which is exactly what Copy JSON copies, and the door reads it back", () => {
    const wide = profile();
    const config: DashboardConfig = { ...defaultConfig(), profiles: [wide] };
    const payload = screenPayload(config, wide);
    if ("error" in payload) throw new Error(payload.error);
    expect(payload.name).toBe("Wide.json");
    expect(payload.text).toBe(profileFileText(wide));
    expect(JSON.parse(payload.text)).toMatchObject({ type: PROFILE_FILE_TYPE, profile: { name: "Wide" } });
    expect(ok(payload.text)).toEqual(ok(profileFileText(wide)));
  });

  it("has no payload for a screen with a canvas that is not loaded", () => {
    const base = profile();
    const withRef = { ...base, pages: [{ ...base.pages[0], placements: [{ id: "c", module: "infopanel-canvas", colStart: 1, rowStart: 1, colSpan: 1, rowSpan: 1, visible: true, canvasRef: "cnv_x" }] }, base.pages[1]] } as MonitorProfile;
    const payload = screenPayload({ ...defaultConfig(), profiles: [withRef] }, withRef);
    expect(payload).toEqual({ error: "Not exported: a canvas in this profile is not loaded" });
  });
});

describe("bundledScreenPayload (P5: the screen's images travel in its file)", () => {
  const PNG = `${"a".repeat(64)}.png`;
  const SVG = `${"b".repeat(64)}.svg`;
  const withImages = (): MonitorProfile => ({
    ...profile(),
    background: { type: "image", src: `/api/assets/${PNG}` },
    pinned: {
      items: [
        {
          id: "rail",
          edge: "left",
          mode: "room",
          thickness: 84,
          show: "all",
          visible: true,
          placement: { id: "r", module: "PageRail" },
          rail: [{ id: "logo", group: "top", target: { kind: "profile" }, name: "Logo", icon: { from: "image", asset: SVG }, plate: "contrast" }],
        },
      ],
    },
  } as MonitorProfile);
  const bytes: Record<string, Uint8Array> = { [PNG]: new Uint8Array([137, 80, 78, 71]), [SVG]: new TextEncoder().encode("<svg/>") };

  it("writes the images the screen names into its file, and the import reads them back with the profile", async () => {
    const wide = withImages();
    const out = await bundledScreenPayload({ ...defaultConfig(), profiles: [wide] }, wide, async (id) => bytes[id]);
    if ("error" in out) throw new Error(out.error);
    expect(out.left).toBe(0);
    const parsed = await parseProfileFile(out.payload.text);
    if ("error" in parsed) throw new Error(parsed.error);
    expect(parsed.assets?.map((a) => [a.id, a.type])).toEqual([
      [PNG, "image/png"],
      [SVG, "image/svg+xml"],
    ]);
    expect(parsed.profile.pinned?.items[0].rail?.[0]).toMatchObject({ icon: { from: "image", asset: SVG }, plate: "contrast" });
  });

  it("is the plain file for a screen with no images, and leaves out what would pass the 5 MB", async () => {
    const plain = profile();
    const out = await bundledScreenPayload({ ...defaultConfig(), profiles: [plain] }, plain, async () => undefined);
    expect(out).toEqual({ payload: screenPayload({ ...defaultConfig(), profiles: [plain] }, plain), left: 0, unread: 0, gone: 0 });
    const wide = withImages();
    const huge = await bundledScreenPayload({ ...defaultConfig(), profiles: [wide] }, wide, async (id) => (id === PNG ? new Uint8Array(4 * 1024 * 1024) : bytes[id]));
    if ("error" in huge) throw new Error(huge.error);
    expect(huge.left).toBe(1);
    expect(huge.payload.text.length).toBeLessThan(5 * 1024 * 1024);
    expect((await parseProfileFile(huge.payload.text)) as { assets: unknown[] }).toMatchObject({ assets: [{ id: SVG }] });
  });

  it("stays within what the import takes, however many images share the room", async () => {
    // one background per page, all the same size, so that they just fit or just don't: each entry's own text counts too
    for (const count of [1, 32, 64, 200]) {
      const ids = Array.from({ length: count }, (_, k) => `${k.toString(16).padStart(64, "0")}.webp`);
      const base = profile();
      const many = { ...base, pages: ids.map((id, k) => ({ ...base.pages[0], id: `p${k}`, placements: [], background: { type: "image", src: `/api/assets/${id}` } })) } as MonitorProfile;
      const config = { ...defaultConfig(), profiles: [many] };
      const bare = screenPayload(config, many);
      if ("error" in bare) throw new Error(bare.error);
      const room = 5 * 1024 * 1024 - bare.text.length;
      for (const entry of [100, 120, 140, 160]) {
        const size = Math.floor((room / count - entry) / 4) * 3;
        const out = await bundledScreenPayload(config, many, async () => new Uint8Array(size));
        if ("error" in out) throw new Error(out.error);
        expect(out.payload.text.length, `${count} images of ${size} bytes`).toBeLessThanOrEqual(5 * 1024 * 1024);
        expect(out.left, "at most one gives way").toBeLessThanOrEqual(1);
      }
    }
  });

  const LIMIT = 5 * 1024 * 1024;
  const idOf = (b: Uint8Array, ext: string) => `${createHash("sha256").update(b).digest("hex")}.${ext}`;
  /** A screen with a page per image, its logo on that page's Status Bar. */
  const logos = (ids: readonly string[], name = "Logos"): MonitorProfile => {
    const base = profile();
    return {
      ...base,
      // the id newProfile gives has a counter in it, so its length varies
      id: "logos",
      name,
      rotate: undefined,
      pages: ids.map((id, k) => ({ id: `p${k}`, name: `Page ${k}`, placements: [{ id: `s${k}`, module: "StatusBar", colStart: 1, rowStart: 1, colSpan: 8, rowSpan: 1, visible: true, settings: { logoImage: `/api/assets/${id}` } }] })),
    } as MonitorProfile;
  };
  const exported = async (p: MonitorProfile, read: (id: string) => Promise<Uint8Array | undefined>) => {
    const out = await bundledScreenPayload({ ...defaultConfig(), profiles: [p] }, p, read);
    if ("error" in out) throw new Error(out.error);
    return out;
  };

  it.each([
    ["one character under the limit", -1, 0],
    ["exactly at the limit", 0, 0],
    ["one character over the limit", 1, 1],
  ])("counts the text to the character, in a screen with accents, quotes and line breaks in its name: %s", async (_at, over, left) => {
    // two images: the larger gives way when they don't both fit
    const files = [new Uint8Array(2_000_000).fill(1), new Uint8Array(1_500_001).fill(2)];
    const ids = [idOf(files[0], "webp"), idOf(files[1], "png")];
    const assets = ids.map((id, k) => ({ id, type: k ? "image/png" : "image/webp", data: "A".repeat(Math.ceil(files[k].length / 3) * 4) }));
    const named = (pad: number) => logos(ids, `Büro "Süd" \\ 书房 🖥\n\u0007${"x".repeat(pad)}`);
    const screen = named(LIMIT + over - profileFileText(named(0), assets).length);
    const out = await exported(screen, async (id) => files[ids.indexOf(id)]);
    expect(out).toMatchObject({ left, unread: 0, gone: 0 });
    if (!left) expect(out.payload.text.length).toBe(LIMIT + over);
    const parsed = await parseProfileFile(out.payload.text);
    if ("error" in parsed) throw new Error(parsed.error);
    expect(parsed.profile.name).toBe(screen.name);
    expect(parsed.assets?.map((a) => a.id)).toEqual(left ? [ids[1]] : ids);
  });

  it("keeps the first named of images the same size, and has room for none when the screen fills the file", async () => {
    const same = [1, 2, 3].map((n) => new Uint8Array(1_900_000).fill(n));
    const ids = same.map((b) => idOf(b, "png"));
    const out = await exported(logos(ids), async (id) => same[ids.indexOf(id)]);
    expect(out.left).toBe(1);
    const parsed = await parseProfileFile(out.payload.text);
    expect(parsed).toMatchObject({ assets: [{ id: ids[0] }, { id: ids[1] }] });

    const full = logos(ids, "x".repeat(LIMIT - profileFileText(logos(ids, "")).length));
    const bare = await exported(full, async (id) => same[ids.indexOf(id)]);
    expect(bare).toMatchObject({ left: 3, unread: 0, gone: 0 });
    expect(bare.payload.text).toBe(profileFileText(full));
    expect(await parseProfileFile(bare.payload.text)).toHaveProperty("profile");
  });

  it("gives every page its own logo back after the import, its bytes unchanged, whatever id the server gives it", async () => {
    const exts = ["png", "jpg", "svg", "gif", "webp"];
    // page 5 shows page 0's logo again, which travels once
    const files = exts.map((ext, k) => ({ ext, bytes: new TextEncoder().encode(`${ext} ${k} ${"é".repeat(1000 * (5 - k))}`) }));
    const ids = files.map((f) => idOf(f.bytes, f.ext));
    const out = await exported(logos([...ids, ids[0]]), async (id) => files[ids.indexOf(id)].bytes);
    const parsed = await parseProfileFile(out.payload.text);
    if ("error" in parsed) throw new Error(parsed.error);
    expect(parsed.assets?.map((a) => a.id)).toEqual(ids);
    // a server that stores each under a new id, as it does an SVG it sanitised
    const stored = new Map<string, Uint8Array>();
    const restored = await restoreAssets(parsed.profile, parsed.assets ?? [], async (bytes, type) => {
      const id = `${createHash("sha256").update("here").update(bytes).digest("hex")}.${exts.find((e) => type.includes(e === "jpg" ? "jpeg" : e))}`;
      stored.set(id, bytes);
      return { id, url: `/api/assets/${id}`, type, size: bytes.length };
    });
    expect(restored.failed).toBe(0);
    const shown = restored.profile.pages.map((pg) => stored.get(String(pg.placements[0].settings?.logoImage).split("/").pop()!));
    expect(shown).toEqual([...files, files[0]].map((f) => f.bytes));
  });

  it("is refused with a reason when the screen alone is over the import's limit", async () => {
    const big = { ...profile(), name: "x".repeat(5 * 1024 * 1024) } as MonitorProfile;
    const config = { ...defaultConfig(), profiles: [big] };
    const error = "Not exported: the screen is over 5 MB, more than an import takes. Use Back up everything instead";
    expect(screenPayload(config, big)).toEqual({ error });
    expect(await bundledScreenPayload(config, big, async () => undefined)).toEqual({ error });
  });
});
