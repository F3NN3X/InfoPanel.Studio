// User widgets on the server (`/api/widgets`, src-tauri/crates/sidegrid-server/src/widgets.rs): DATA_DIR/widgets/<key>/, one folder
// per package, `<key>` the id with its namespace's colon as a dot (`recipe:cpu-card` is `recipe.cpu-card`, safe in a route and a
// folder name). Read here, checked by the validator every time (the bytes on disk are never trusted), and cached per id. The
// kiosk reaches this only through the recipe chunk; the studio through the Add panel's list and the import. A loaded recipe gives
// its module what its placements read (`reads.ts`), its options as Content tab rows and its sizes as Edit's floor (`settings.ts`).
import { fetchInTime, latestRead, pendingIds } from "@/lib/latest-read";
import { recipeReads } from "./reads";
import { isCodeId, isRecipeId, learnReads, notifyModules, recipeModule } from "./resolve";
import { learnName, learnSettings, learnSize } from "./settings";
import type { Manifest, PackageFile, Recipe } from "./types";
import { checkPackage, jsonOf, type RecipeIssue } from "./validate";

const ROUTE = "/api/widgets";
/** The header a write needs (the packs' `X-Dashboard-Pack`). */
const WRITE = { "Content-Type": "application/json", "X-Dashboard-Widget": "1" };

/** A package's folder and route name: its id with the namespace's colon as a dot. */
export const keyOf = (id: string): string => id.replace(":", ".");

/** Where a package came from, as the server recorded it: saved from the studio's builder, or imported from a file. */
export type WidgetOrigin = "studio" | "import";

/** What `GET /api/widgets` says of a package. `trust` is the server's check of its signature, now: `unsigned` (a recipe without
 * one), `owner`, `themely`, `user:<name>`, or `refused:<reason>` (its files are not served). `off`: a code widget turned off on the
 * Widgets page (its files are not served either). */
export interface UserWidgetInfo {
  id: string;
  kind: string;
  name: string;
  version: string;
  size: number;
  origin: WidgetOrigin;
  trust: string;
  off?: boolean;
  /** It can't be read right now: it is there by its id, and neither gone nor refused, whatever `trust` says. */
  unreadable?: boolean;
}

/** A loaded recipe: drawn when `recipe` is set; `off` when the server has user widgets switched off; `unread` when it couldn't give the
 * recipe just now, which says nothing of it (`watchRecipe` asks again). */
export interface LoadedRecipe {
  recipe?: Recipe;
  issues: RecipeIssue[];
  off?: boolean;
  unread?: boolean;
}

/** What `GET /api/widgets` says: the packages, recipes and code widgets; whether the server has them switched off (`USER_WIDGETS=off`: the
 * list is empty then); and the ids whose copies wait for the user (a change to them was cut short, Marketplace's Installed section). */
export interface UserWidgetList {
  list: UserWidgetInfo[];
  off: boolean;
  pending: string[];
}

async function fetchList(signal: AbortSignal): Promise<UserWidgetList> {
  const res = await fetchInTime(ROUTE, { cache: "no-store", signal });
  const off = res.headers.get("X-User-Widgets") === "off";
  // no such route (a server without widgets) or switched off: there are none. Any other error says nothing about what is stored.
  if (off || res.status === 404) return { list: [], off, pending: [] };
  if (!res.ok) throw new Error(`widgets: HTTP ${res.status}`);
  const raw = (await res.json()) as unknown;
  if (!Array.isArray(raw)) throw new Error("widgets: not a list");
  const list = raw.flatMap((w): UserWidgetInfo[] => (w && (isRecipeId(w.id) || isCodeId(w.id)) ? [{ id: w.id, kind: isCodeId(w.id) ? "code" : "recipe", name: typeof w.name === "string" ? w.name : w.id, version: String(w.version ?? ""), size: Number(w.size) || 0, origin: w.origin === "studio" ? "studio" : "import", trust: typeof w.trust === "string" ? w.trust : "unsigned", ...(w.off === true ? { off: true } : {}), ...(w.unreadable === true ? { unreadable: true } : {}) }] : []));
  return { list, off, pending: pendingIds(res) };
}

const listed = latestRead<UserWidgetList>(fetchList, { list: [], off: false, pending: [] }, (now) => now, ({ list }) => list.some((w) => w.unreadable));

/** Whether the last read of the list failed, its changes, and the hold that has a failed one asked for again (`latestRead`). */
export const userWidgetsUnread = listed.unread;
export const subscribeUserWidgets = listed.subscribe;
export const needUserWidgets = listed.needed;

/** Asks the server for its list now. `unread`: it couldn't be read, so this is the last one that could (empty when none has been). */
export async function listUserWidgets(): Promise<UserWidgetList & { unread: boolean }> {
  const now = await listed.refresh();
  return { ...now, unread: listed.unread() };
}

/** What a removal or a replacement goes by: whether the server still holds the package as `shown`, asked now and not from the page's list. */
export async function storedStill(shown: UserWidgetInfo): Promise<"same" | "changed" | "gone" | "unread"> {
  const { list, pending, unread } = await listUserWidgets();
  if (unread) return "unread";
  const now = list.find((w) => w.id === shown.id);
  // kept copies of it are something else than what was shown, and a removal takes them too
  if (!now) return pending.includes(shown.id) ? "changed" : "gone";
  return JSON.stringify(now) === JSON.stringify(shown) ? "same" : "changed";
}

/** A file's bytes. `unread`: no word from the server on it (an error of its own, no network), so it may well be there; a 404 or a 403 is one. */
const fileOf = async (id: string, path: string): Promise<{ bytes?: Uint8Array; off?: boolean; unread?: boolean }> => {
  try {
    const res = await fetchInTime(`${ROUTE}/${keyOf(id)}/${path}`, { cache: "no-cache" });
    return { bytes: res.ok ? new Uint8Array(await res.arrayBuffer()) : undefined, off: res.headers.get("X-User-Widgets") === "off", unread: res.status >= 500 };
  } catch {
    return { unread: true };
  }
};

/** A package's files as the route serves them: the manifest, then each file it lists (the route has no folder listing). `unread`: one of them couldn't be read now. */
export async function readPackage(id: string): Promise<{ files: PackageFile[]; off: boolean; unread: boolean }> {
  const manifest = await fileOf(id, "manifest.json");
  if (!manifest.bytes) return { files: [], off: !!manifest.off, unread: !!manifest.unread };
  const listed = ((jsonOf([{ path: "m", bytes: manifest.bytes }], "m") as Partial<Manifest> | undefined)?.files ?? []).flatMap((f) => (typeof f?.path === "string" ? [f.path] : []));
  const rest = await Promise.all(listed.slice(0, 32).map(async (path) => ({ path, ...(await fileOf(id, path)) })));
  return { files: [{ path: "manifest.json", bytes: manifest.bytes }, ...rest.flatMap((f) => (f.bytes ? [{ path: f.path, bytes: f.bytes }] : []))], off: false, unread: rest.some((f) => f.unread) };
}

/** How often a package's files are asked for when one can't be read though the list can. */
const FILE_TRIES = 3;

/** `readPackage`, again when a file couldn't be read and the server's list, asked then, knows of no reason: the store came back in between. */
async function readWhole(id: string): ReturnType<typeof readPackage> {
  for (let tries = 1; ; tries++) {
    const read = await readPackage(id);
    if (!read.unread || tries === FILE_TRIES) return read;
    const { list } = await listed.poll();
    if (listed.unread() || list.find((w) => w.id === id)?.unreadable) return read;
  }
}

const cache = new Map<string, Promise<LoadedRecipe>>();

/** A recipe read from the server and validated (once per id until `forgetRecipe`; one that couldn't be read is asked for again by the next call). Never throws. */
export function loadRecipe(id: string): Promise<LoadedRecipe> {
  let hit = cache.get(id);
  if (!hit) {
    hit = (async (): Promise<LoadedRecipe> => {
      if (!isRecipeId(id)) return { issues: [{ rule: "id", severity: "error", file: "", message: `${id} is not a recipe id` }] };
      const { files, off, unread } = await readWhole(id);
      if (off) return { issues: [], off: true };
      if (unread) return { issues: [{ rule: "unread", severity: "error", file: "", message: `${id} can't be read right now` }], unread: true };
      if (!files.length) return { issues: [{ rule: "missing", severity: "error", file: "", message: `${id} is not on this server` }] };
      const checked = await checkPackage({ files });
      return checked.recipe?.id === id ? { recipe: checked.recipe, issues: checked.issues } : { issues: checked.issues.length ? checked.issues : [{ rule: "id", severity: "error", file: "recipe.json", message: `the package in ${keyOf(id)} is not ${id}` }] };
    })()
      .catch((e: Error): LoadedRecipe => ({ issues: [{ rule: "internal", severity: "error", file: "", message: e.message }] }))
      .then((loaded) => {
        if (loaded.unread && cache.get(id) === hit) cache.delete(id);
        if (!loaded.off) learnReads(id, loaded.recipe ? recipeReads(loaded.recipe) : () => []);
        const mod = recipeModule(id);
        if (mod) {
          learnSettings(mod, loaded.recipe);
          learnSize(mod, loaded.recipe);
          learnName(mod, loaded.recipe);
          notifyModules();
        }
        return loaded;
      });
    cache.set(id, hit);
  }
  return hit;
}

/**
 * Loads a recipe for a placement: `heard` gets it. While it couldn't be read, the server's list is asked for again, and after each good read
 * of it the recipe, until there is an answer. Returns the stop.
 */
export function watchRecipe(id: string, heard: (loaded: LoadedRecipe) => void): () => void {
  let live = true;
  let reading = false;
  let letGo: (() => void) | undefined;
  const read = async () => {
    reading = true;
    const loaded = await loadRecipe(id);
    reading = false;
    if (!live) return;
    if (loaded.unread) letGo ??= listed.needed(() => void (reading || read()));
    else {
      letGo?.();
      letGo = undefined;
    }
    heard(loaded);
  };
  void read();
  return () => {
    live = false;
    letGo?.();
  };
}

/** Drops a cached recipe and what its placements read (it was imported again or removed). */
export const forgetRecipe = (id: string): void => {
  cache.delete(id);
  learnReads(id);
  const mod = recipeModule(id);
  if (mod) {
    learnSettings(mod);
    learnSize(mod);
    learnName(mod);
  }
};

const base64 = (bytes: Uint8Array): string => {
  let s = "";
  for (let k = 0; k < bytes.length; k += 0x8000) s += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
  return btoa(s);
};

/** Stores a package the validator passed, then reads it back through the route and validates it again. Undefined when it is stored and loads; else why not.
 * `origin` is what the server records beside it (the builder's save is "studio"). */
export async function storePackage(files: readonly PackageFile[], origin: WidgetOrigin = "import"): Promise<string | undefined> {
  const checked = await checkPackage({ files });
  if (!checked.recipe) return checked.issues.find((i) => i.severity === "error")?.message ?? "the package has errors";
  const id = checked.recipe.id;
  const res = await fetch(ROUTE, { method: "POST", headers: WRITE, body: JSON.stringify({ files: files.map((f) => ({ path: f.path, data: base64(f.bytes) })), origin }) });
  if (!res.ok) return (await res.text()) || `the server refused the package (${res.status})`;
  forgetRecipe(id);
  const back = await loadRecipe(id);
  if (back.recipe) return undefined;
  if (back.unread) return "the package was stored, but it can't be read right now";
  await removeWidget(id);
  return "the package was stored but did not pass the check when it was read back, so it was taken off again";
}

/** Takes a package off the server (a 404 is one already gone). */
export async function removeWidget(id: string): Promise<boolean> {
  try {
    const res = await fetch(`${ROUTE}/${encodeURIComponent(keyOf(id))}`, { method: "DELETE", headers: WRITE });
    forgetRecipe(id);
    return res.ok || res.status === 404;
  } catch {
    return false;
  }
}
