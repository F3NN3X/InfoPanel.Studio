// Theme packages (Phase 3, docs/package-format.md, theme.json): themes installed in the package store (from a file, from Themely, or
// a folder under test), worn like any other theme. The server checked the envelope, the archive and the trust with ips-package; the
// content is checked here as a user pack's is (`validatePack` in `user` mode, on every read), then built and registered under the
// package's id, `theme.<publisher>.<name>`, which a screen's `lookId` names.
//
// The Look and pack inside carry their own plain ids in their files; the loader validates them under one derived from the package
// (`<publisher>-<name>`), so no theme package can take a built-in theme's id, then wears them under the package id. A theme without
// a `pack` is a plain Look: it gets the smallest pack that holds it (no CSS, stage, fonts or script).
//
// A package whose trust is refused (changed since signed, pulled by Themely), or that no longer passes, is not registered, and a
// screen that names it draws Classic until it does. A folder under test is read again every couple of seconds while it is worn, so a
// saved edit shows without a reload.
import { packageBase, packages, refreshPackages, subscribePackages, watchUnpacked, type PackageInfo } from "@/widgets/scripted/packages";
import { registerUserLooks } from "./ids";
import { packageScripts } from "./pack-script/package-scripts";
import { FILE_COUNT_MAX, type PackFile, type PackIssue, type PackSource } from "./pack-validate";
import { cssText, forgetUserPack, register, userPackIssues, userPackOf } from "./user-packs";

/** A theme package's id (`is_package_id`, packages.rs, for the theme kind). */
export const PACKAGE_THEME_ID = /^theme\.[a-z0-9][a-z0-9-]{0,31}\.[a-z0-9][a-z0-9-]{0,47}$/;
export const isPackageThemeId = (id: unknown): id is string => typeof id === "string" && PACKAGE_THEME_ID.test(id);

/** The plain id the Look and pack are validated under: `<publisher>-<name>`, at most 48 characters. */
export const innerIdOf = (id: string): string => id.slice("theme.".length).replace(".", "-").slice(0, 48).replace(/-+$/, "");

const dirOf = (path: string): string => (path.includes("/") ? `${path.slice(0, path.lastIndexOf("/") + 1)}` : "");
const encodePath = (path: string): string => path.split("/").map(encodeURIComponent).join("/");
const json = (bytes: Uint8Array | undefined): unknown => {
  try {
    return bytes && JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return undefined;
  }
};
const bytesOf = (v: unknown): Uint8Array => new TextEncoder().encode(`${JSON.stringify(v, null, 2)}\n`);

/** What a theme package registered as: its key (id and signed manifest), its trust and where its files are. */
export interface PackageTheme {
  id: string;
  title: string;
  version?: string;
  origin: PackageInfo["origin"];
  manifestSha256?: string;
  trust: NonNullable<PackageInfo["trust"]>;
  /** The validator's warnings on this read (an error keeps it out). */
  warnings: PackIssue[];
}

/** The package's folder (the pack's, else the Look's) as a URL in the package store. */
function folderOf(info: PackageInfo): { dir: string; root: string } {
  const m = info.manifest as { look?: unknown; pack?: unknown } | undefined;
  const at = typeof m?.pack === "string" ? m.pack : typeof m?.look === "string" ? m.look : "look.json";
  const dir = dirOf(at);
  return { dir, root: `${packageBase(info.id)}${encodePath(dir)}` };
}

/** A theme package's files as a pack's: the Look and pack under their plain names, icons.json, pack.css, the licence and the assets pack.json lists (its script stays in the store, read by the overlay). */
export async function readPackageTheme(info: PackageInfo): Promise<PackSource | undefined> {
  const m = info.manifest as { look?: unknown; pack?: unknown; title?: unknown; version?: unknown; description?: unknown } | undefined;
  if (info.kind !== "theme" || typeof m?.look !== "string") return undefined;
  const { dir } = folderOf(info);
  const has = new Set(info.files ?? []);
  const read = async (path: string): Promise<Uint8Array | undefined> => {
    if (!has.has(path)) return undefined;
    try {
      const res = await fetch(packageBase(info.id) + encodePath(path), { cache: "no-cache" });
      return res.ok ? new Uint8Array(await res.arrayBuffer()) : undefined;
    } catch {
      return undefined;
    }
  };
  const packPath = typeof m.pack === "string" ? m.pack : undefined;
  const [lookBytes, packBytes, icons, css, licence] = await Promise.all([read(m.look), packPath ? read(packPath) : undefined, read(`${dir}icons.json`), read(`${dir}pack.css`), read(`${dir}OFL.txt`)]);
  const inner = innerIdOf(info.id);
  const look = json(lookBytes) as Record<string, unknown> | undefined;
  if (!look || typeof look !== "object") return undefined;
  const lookOut = { ...look, id: inner };
  const modes = (look.modes as { supported?: unknown } | undefined)?.supported;
  // a theme without a pack is a plain Look: the smallest pack that holds it
  const packIn = packPath ? (json(packBytes) as Record<string, unknown> | undefined) : undefined;
  if (packPath && (!packIn || typeof packIn !== "object")) return undefined;
  const version = String(info.version ?? m.version ?? "1.0.0").split(/[-+]/)[0];
  const packOut = packIn
    ? { ...packIn, id: inner }
    : { id: inner, name: String(m.title ?? info.title ?? info.id).slice(0, 60), version, tags: [], description: String(m.description ?? "").slice(0, 200), modes: Array.isArray(modes) ? modes : ["dark"], fonts: [], stage: { layers: [] }, burnIn: "static-safe" };
  const script = (packOut as { script?: { file?: unknown } }).script?.file;
  // what sits under assets/: the files pack.json lists, and its fonts' files (never its script, which the overlay reads)
  const named = [
    ...((packOut as { assets?: { file?: unknown }[] }).assets ?? []).map((a) => a?.file),
    ...((packOut as { fonts?: { file?: unknown }[] }).fonts ?? []).map((f) => f?.file),
  ];
  const listed = [...new Set(named.filter((f): f is string => typeof f === "string" && f !== script))].slice(0, FILE_COUNT_MAX);
  const assets = await Promise.all(listed.map((f) => read(`${dir}assets/${f}`)));
  const file = (path: string, bytes: Uint8Array | undefined): PackFile[] => (bytes ? [{ path, size: bytes.length, bytes }] : []);
  const files: PackFile[] = [
    ...file("pack.json", bytesOf(packOut)),
    ...file("look.json", bytesOf(lookOut)),
    ...file("icons.json", icons),
    ...file("OFL.txt", licence),
    ...listed.flatMap((f, k) => file(`assets/${f}`, assets[k])),
    ...file("pack.css", css),
  ];
  return { pack: packOut, look: lookOut, icons: json(icons), css: cssText(css), files };
}

/**
 * A theme package the store holds that is not worn, and why: the server's problems with it, or the validator's errors, or files that
 * could not be read. The Theme page names them, so a theme never just goes missing.
 */
export interface RefusedTheme {
  id: string;
  title: string;
  /** The server's problems (text), or the validator's errors (issues: `describeIssue` words them). */
  problems: string[];
  issues: PackIssue[];
}
const refused = new Map<string, RefusedTheme>();
const titleOf = (info: PackageInfo) => String((info.manifest as { title?: unknown })?.title ?? info.title ?? info.id);

/** Whether the server lists this package as one it can't read right now: not gone and not refused, so what is worn of it stays. */
const unreadable = (info: PackageInfo): boolean => "unreadable" in info && info.unreadable === true;

/** The theme packages registered now, by id, with the signed manifest each was read at. */
const registered = new Map<string, PackageTheme>();
let stopWatch: (() => void) | undefined;
let listening = false;

/** Whether this package's script may run (package-scripts.ts): reviewed or checked by Themely, or the user's own folder. */
const scriptRuns = (info: PackageInfo) => info.origin === "unpacked" || info.trust?.state === "verified" || info.trust?.state === "checked";

function forget(id: string): void {
  registered.delete(id);
  packageScripts.delete(id);
  forgetUserPack(id);
}

/** Reads, checks and registers one theme package; its warnings, or undefined when it is refused. */
async function registerOne(info: PackageInfo): Promise<PackageTheme | undefined> {
  const no = (problems: string[], issues: PackIssue[] = []) => void refused.set(info.id, { id: info.id, title: titleOf(info), problems, issues });
  const src = await readPackageTheme(info);
  if (!src) return no(["its files could not be read from the package store"]);
  const issues = userPackIssues(src, "route");
  if (issues.some((i) => i.severity === "error")) return no([], issues.filter((i) => i.severity === "error"));
  const { dir, root } = folderOf(info);
  const pack = userPackOf(src, false, { id: info.id, base: `${root}assets/` });
  if (!register(info.id, pack, root)) return no(["its card could not be registered (its id or its default material)"]);
  refused.delete(info.id);
  const scriptFile = pack.script?.file;
  if (scriptFile) packageScripts.set(info.id, { url: `${packageBase(info.id)}${encodePath(`${dir}assets/${scriptFile}`)}`, runs: scriptRuns(info) });
  return {
    id: info.id,
    title: titleOf(info),
    version: info.version,
    origin: info.origin,
    manifestSha256: info.manifestSha256,
    trust: info.trust!,
    warnings: issues.filter((i) => i.severity === "warn"),
  };
}

/**
 * Registers the theme packages `only` names (every one in the store without it), each read again when its signed manifest or its origin changed
 * since: its id becomes a Look id, worn like a built-in theme. A package that is refused now is let go of. Returns the ids registered.
 */
export async function registerPackageThemes(only?: readonly string[]): Promise<string[]> {
  const list = await packages().catch((): PackageInfo[] => []);
  const wanted = list.filter((p) => (p.kind === "theme" || unreadable(p)) && isPackageThemeId(p.id) && (!only || only.includes(p.id)));
  const loaded: string[] = [];
  for (const info of wanted) {
    const known = registered.get(info.id);
    if (known && unreadable(info)) {
      loaded.push(info.id);
      continue;
    }
    const blocked = !!info.problems?.length || !info.trust || info.trust.state === "modified" || info.trust.state === "revoked";
    if (blocked) {
      if (known) forget(info.id);
      const why = info.problems?.length ? info.problems.map(String) : [!info.trust ? "the server gave no word on its signature" : `its signature is ${info.trust.state}${info.trust.reason ? `: ${info.trust.reason}` : ""}`];
      refused.set(info.id, { id: info.id, title: titleOf(info), problems: why, issues: [] });
      continue;
    }
    if (known && known.manifestSha256 === info.manifestSha256 && known.origin === info.origin) {
      loaded.push(info.id);
      continue;
    }
    if (known) forget(info.id);
    const theme = await registerOne(info).catch((e: unknown) => void refused.set(info.id, { id: info.id, title: titleOf(info), problems: [`it could not be loaded: ${String(e).slice(0, 200)}`], issues: [] }));
    if (!theme) continue;
    registered.set(info.id, theme);
    loaded.push(info.id);
  }
  // a registered package the store no longer has (removed, a folder no longer tested) goes, unless the caller asked for others only
  if (!only) for (const id of [...registered.keys()]) if (!list.some((p) => p.id === id)) forget(id);
  if (!only) for (const id of [...refused.keys()]) if (!list.some((p) => p.id === id)) refused.delete(id);
  registerUserLooks(loaded);
  follow();
  return loaded;
}

/** While a folder under test is registered, the store is read every couple of seconds; every change reads the themes again. */
function follow(): void {
  if (!listening) {
    listening = true;
    subscribePackages(() => void registerPackageThemes([...registered.keys()]));
  }
  const testing = [...registered.values()].some((t) => t.origin === "unpacked");
  if (testing && !stopWatch) stopWatch = watchUnpacked();
  if (!testing && stopWatch) {
    stopWatch();
    stopWatch = undefined;
  }
}

/** The theme packages the store holds and the app does not wear, with why (`RefusedTheme`), for the Theme page. */
export const refusedPackageThemes = (): RefusedTheme[] => [...refused.values()];

/** The theme packages registered now, for the Theme page. */
export const packageThemes = (): PackageTheme[] => [...registered.values()];

/** Reads the store again, then the themes (after an install or removal). */
export async function reloadPackageThemes(): Promise<string[]> {
  await refreshPackages();
  return registerPackageThemes();
}
