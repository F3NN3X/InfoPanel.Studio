// Theme packages (Phase 3): a theme in the package store (`GET /api/packages`, `/api/packages/<id>/<file>`), read, validated as a user
// pack and worn under its package id. A fake `fetch` serves themes/example the way packages.rs does.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isLookId } from "@/looks/ids";
import { packageScripts } from "@/looks/pack-script/package-scripts";
import { packIssues, sharedPack } from "@/looks/pack-load";
import { scopePackCss } from "@/looks/pack-css";
import { innerIdOf, isPackageThemeId, packageThemes, readPackageTheme, refusedPackageThemes, registerPackageThemes } from "@/looks/package-themes";
import { userLookIds } from "@/looks/sample-cards";
import { userPackIssues } from "@/looks/user-packs";
import { refreshPackages, type PackageInfo } from "@/widgets/scripted/packages";

const ID = "theme.example.midnight";
const DIR = join(__dirname, "../../themes/example");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [relative(DIR, join(dir, n)).split(sep).join("/")]));
}
const FILES = walk(DIR).sort();
const MANIFEST = JSON.parse(readFileSync(join(DIR, "theme.json"), "utf8"));

function info(over: Partial<PackageInfo> = {}): PackageInfo {
  return {
    id: ID,
    kind: "theme",
    title: MANIFEST.title,
    version: MANIFEST.version,
    origin: "import",
    manifestSha256: "a".repeat(64),
    grants: ["permission:fonts", "permission:stage"],
    trust: { state: "verified", signer: "themely", reason: null },
    manifest: MANIFEST,
    files: FILES,
    ...over,
  };
}

/** packages.rs, as far as these routes go: the list, and each file by its path, typed by its extension. */
function serve(list: PackageInfo[], files: Record<string, Uint8Array> = {}) {
  const types: Record<string, string> = { json: "application/json", css: "text/css", js: "text/javascript", woff2: "font/woff2", txt: "text/plain" };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url === "/api/packages") return new Response(JSON.stringify(list), { status: 200 });
      const prefix = `/api/packages/${encodeURIComponent(ID)}/`;
      if (!url.startsWith(prefix)) return new Response("", { status: 404 });
      const path = url.slice(prefix.length).split("/").map(decodeURIComponent).join("/");
      const bytes = files[path] ?? (FILES.includes(path) ? readFileSync(join(DIR, path)) : undefined);
      if (!bytes) return new Response("", { status: 404 });
      return new Response(new Uint8Array(bytes), { status: 200, headers: { "Content-Type": types[path.split(".").pop() ?? ""] ?? "application/octet-stream" } });
    }),
  );
}

describe("theme package ids", () => {
  it("are package ids, and their Look and pack are validated under a plain one", () => {
    expect(isPackageThemeId(ID)).toBe(true);
    expect(isPackageThemeId("night-glow")).toBe(false);
    expect(isPackageThemeId("theme.a")).toBe(false);
    expect(innerIdOf(ID)).toBe("example-midnight");
    expect(userLookIds({ style: { lookId: ID }, other: { lookId: "paper-plus" } })).toEqual([ID, "paper-plus"]);
  });
});

describe("a theme package", () => {
  beforeEach(async () => {
    serve([info()]);
    await refreshPackages();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("passes the user pack rules as the example ships", async () => {
    const src = await readPackageTheme(info());
    expect(src).toBeDefined();
    expect(userPackIssues(src!, "route").filter((i) => i.severity === "error")).toEqual([]);
  });

  it("is worn under its package id, its CSS and fonts served from the package store", async () => {
    expect(await registerPackageThemes()).toEqual([ID]);
    expect(isLookId(ID)).toBe(true);
    const pack = await sharedPack(ID);
    expect(pack?.id).toBe(ID);
    expect(pack?.look.id).toBe(ID);
    expect(pack?.base).toBe(`/api/packages/${ID}/assets/`);
    expect(packIssues(pack!)).toEqual([]);
    expect(packageThemes().map((t) => [t.id, t.title, t.origin])).toEqual([[ID, "Midnight (example)", "import"]]);
    const css = scopePackCss(ID, 'x { background: url("assets/a.png"); }', { user: true, base: `/api/packages/${ID}/` });
    expect(css).toContain(`/api/packages/${ID}/assets/a.png`);
    expect(css).toContain(`[data-look="${ID}"]`);
  });

  it("is the copy the store serves now, when another with the same files takes its place", async () => {
    await registerPackageThemes();
    serve([info({ origin: "unpacked" })]);
    await refreshPackages();
    await registerPackageThemes();
    expect(packageThemes().map((t) => [t.origin, t.manifestSha256])).toEqual([["unpacked", "a".repeat(64)]]);
  });

  it("is let go of once its trust is refused", async () => {
    await registerPackageThemes();
    serve([info({ trust: { state: "revoked", signer: "themely", reason: "pulled" }, manifestSha256: "b".repeat(64) })]);
    await refreshPackages();
    expect(await registerPackageThemes()).toEqual([]);
    expect(isLookId(ID)).toBe(false);
  });

  it("stays worn when the server answers with an error, and goes once it says the theme is gone", async () => {
    await registerPackageThemes();
    expect(isLookId(ID)).toBe(true);
    for (const answer of [() => new Response("internal error", { status: 500 }), () => Response.json({ error: "busy" })]) {
      vi.stubGlobal("fetch", vi.fn(async () => answer()));
      await refreshPackages();
      expect(await registerPackageThemes()).toEqual([ID]);
      expect(isLookId(ID)).toBe(true);
    }
    serve([]);
    await refreshPackages();
    expect(await registerPackageThemes()).toEqual([]);
    expect(isLookId(ID)).toBe(false);
  });

  it("stays worn while the server can't read it, and says so when it was never read", async () => {
    await registerPackageThemes();
    const unread = { id: ID, origin: "import", problems: ["widget.css: can't be read"], unreadable: true } as PackageInfo;
    serve([unread]);
    await refreshPackages();
    expect(await registerPackageThemes()).toEqual([ID]);
    expect(isLookId(ID)).toBe(true);
    serve([]);
    await refreshPackages();
    await registerPackageThemes();
    serve([unread]);
    await refreshPackages();
    expect(await registerPackageThemes()).toEqual([]);
    expect(refusedPackageThemes().map((r) => [r.id, r.problems])).toEqual([[ID, ["widget.css: can't be read"]]]);
  });

  it("is refused when its content breaks the pack rules", async () => {
    const bad = { "pack.css": new TextEncoder().encode('x { background: url("https://example.com/a.png"); }') };
    serve([info({ manifestSha256: "c".repeat(64), files: [...FILES, "pack.css"] })], bad);
    await refreshPackages();
    expect(await registerPackageThemes()).toEqual([]);
  });
});

describe("a theme package's script", () => {
  afterEach(() => vi.unstubAllGlobals());

  const scripted = (trust: PackageInfo["trust"], origin: PackageInfo["origin"] = "import") => {
    const pack = JSON.parse(readFileSync(join(DIR, "pack.json"), "utf8"));
    const fx = new TextEncoder().encode("export default {}\n");
    pack.script = { file: "fx.js" };
    pack.assets = [...pack.assets, { file: "fx.js", bytes: fx.length }];
    const files = { "pack.json": new TextEncoder().encode(JSON.stringify(pack)), "assets/fx.js": fx };
    const manifest = { ...MANIFEST, permissions: [...MANIFEST.permissions, "script"] };
    return { files, info: info({ trust, origin, manifest, files: [...FILES, "assets/fx.js"], manifestSha256: `${trust?.state}${origin}`.padEnd(64, "0") }) };
  };

  it("runs only when Themely reviewed or checked it, or it is the user's own folder", async () => {
    for (const [trust, origin, runs] of [
      [{ state: "verified", signer: "themely", reason: null }, "import", true],
      [{ state: "checked", signer: "themely", reason: null }, "import", true],
      [{ state: "unverified", signer: null, reason: null }, "unpacked", true],
      [{ state: "unverified", signer: null, reason: null }, "import", false],
      [{ state: "signed", signer: "alice", reason: null }, "import", false],
    ] as const) {
      const s = scripted(trust, origin);
      serve([s.info], s.files);
      await refreshPackages();
      await registerPackageThemes();
      expect(packageScripts.get(ID)?.runs, `${trust.state} ${origin}`).toBe(runs);
      expect(packageScripts.get(ID)?.url).toBe(`/api/packages/${ID}/assets/fx.js`);
    }
  });
});

// the worker's module graph outlives this file: leave no theme package registered (PACK_IDS is shared)
afterAll(async () => {
  serve([]);
  await refreshPackages();
  await registerPackageThemes();
  vi.unstubAllGlobals();
});

