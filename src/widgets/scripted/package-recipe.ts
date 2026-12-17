// A recipe package (Phase 6: recipes as packages): a widget package whose `view.recipe` names a recipe.json, the declarative tier, drawn
// by the recipe renderer instead of a script. The package store checked the envelope and the trust (sidegrid-package); the recipe's content
// is checked here with the recipe rules (`checkPackage`, validate.ts), under the legacy manifest those rules expect, made from the
// recipe itself: its id becomes `recipe:<publisher>-<name>` so no package can take a stored recipe's id, its files are hashed as they
// are now. Its pictures are served from the package store.
import { fetchInTime } from "@/lib/latest-read";
import type { Recipe } from "../recipe/types";
import { checkPackage, sha256, type RecipeIssue } from "../recipe/validate";
import { packageBase, type PackageInfo, type WidgetManifest } from "./packages";

const encodePath = (path: string): string => path.split("/").map(encodeURIComponent).join("/");

/** The recipe id a package's recipe is checked under: `recipe:<publisher>-<name>`, at most 48 characters after the colon. */
export const recipeIdOf = (pkg: string): string => `recipe:${pkg.split(".").slice(1).join("-").slice(0, 48).replace(/-+$/, "")}`;

export interface PackageRecipe {
  recipe?: Recipe;
  issues: RecipeIssue[];
  /** The recipe's pictures (`images/<name>`) by their recipe path, as package store URLs. */
  images: Record<string, string>;
  /** The server couldn't give one of its files now, which is no word on the recipe. */
  unread?: true;
}

/** Reads, checks and returns a recipe package's recipe (none, with its issues, when the rules refuse it). */
export async function loadPackageRecipe(info: PackageInfo, m: WidgetManifest): Promise<PackageRecipe> {
  const path = m.view.recipe;
  if (!path) return { issues: [], images: {} };
  const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : "";
  let unread = false;
  const read = async (file: string): Promise<Uint8Array | undefined> => {
    try {
      const res = await fetchInTime(packageBase(info.id) + encodePath(file), { cache: "no-cache" });
      if (res.status >= 500) unread = true;
      return res.ok ? new Uint8Array(await res.arrayBuffer()) : undefined;
    } catch {
      unread = true;
      return undefined;
    }
  };
  const raw = await read(path);
  const fail = (message: string): PackageRecipe => ({ issues: [{ rule: "package", severity: "error", file: path, message }], images: {} });
  if (unread) return { issues: [], images: {}, unread };
  if (!raw) return fail(`${path} can't be read`);
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw)) as Record<string, unknown>;
  } catch {
    return fail(`${path} is not JSON`);
  }
  if (!parsed || typeof parsed !== "object") return fail(`${path} is not a recipe`);
  const id = recipeIdOf(info.id);
  const recipeBytes = new TextEncoder().encode(JSON.stringify({ ...parsed, id }));
  const pictures = (info.files ?? []).filter((f) => f.startsWith(`${dir}images/`)).slice(0, 16);
  const pictureBytes = await Promise.all(pictures.map(read));
  if (unread) return { issues: [], images: {}, unread };
  const files: { path: string; bytes: Uint8Array }[] = [{ path: "recipe.json", bytes: recipeBytes }];
  const images: Record<string, string> = {};
  pictures.forEach((p, k) => {
    const bytes = pictureBytes[k];
    if (!bytes) return;
    const at = p.slice(dir.length);
    files.push({ path: at, bytes });
    images[at] = packageBase(info.id) + encodePath(p);
  });
  const listed = await Promise.all(files.map(async (f) => ({ path: f.path, bytes: f.bytes.length, sha256: await sha256(f.bytes) })));
  const manifest = { format: 1, kind: "recipe", id, version: String(parsed.version ?? ""), author: String(parsed.author ?? ""), files: listed };
  const checked = await checkPackage({ files: [{ path: "manifest.json", bytes: new TextEncoder().encode(JSON.stringify(manifest)) }, ...files] });
  return { recipe: checked.recipe, issues: checked.issues, images };
}
