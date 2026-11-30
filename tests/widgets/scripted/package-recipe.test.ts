// A recipe package (Phase 6): a widget package whose view is a recipe.json, checked with the recipe rules and drawn by the renderer.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadPackageRecipe, recipeIdOf } from "@/widgets/scripted/package-recipe";
import { widgetManifest, type PackageInfo } from "@/widgets/scripted/packages";

const ID = "plugin.alice.cpu-card";
const RECIPE = readFileSync("tests/fixtures/recipes/cpu-card/recipe.json");
const manifest = { title: "CPU card", size: { default: [3, 2], min: [1, 1] }, view: { recipe: "recipe.json" } };
const info = (over: Partial<PackageInfo> = {}): PackageInfo => ({ id: ID, kind: "widget", origin: "import", manifest, files: ["widget.json", "recipe.json"], ...over }) as PackageInfo;

function serve(files: Record<string, Uint8Array>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const path = decodeURIComponent(url.slice(`/api/packages/${ID}/`.length));
      return files[path] ? new Response(new Uint8Array(files[path])) : new Response("", { status: 404 });
    }),
  );
}

describe("a recipe package", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is checked under an id of its own and drawn from its recipe", async () => {
    expect(recipeIdOf(ID)).toBe("recipe:alice-cpu-card");
    serve({ "recipe.json": RECIPE });
    const i = info();
    const loaded = await loadPackageRecipe(i, widgetManifest(i)!);
    expect(loaded.issues.filter((x) => x.severity === "error")).toEqual([]);
    expect(loaded.recipe?.id).toBe("recipe:alice-cpu-card");
  });

  it("is refused when its recipe breaks the rules", async () => {
    const bad = JSON.parse(RECIPE.toString());
    bad.root = { type: "nonsense" };
    serve({ "recipe.json": new TextEncoder().encode(JSON.stringify(bad)) });
    const i = info();
    const loaded = await loadPackageRecipe(i, widgetManifest(i)!);
    expect(loaded.recipe).toBeUndefined();
    expect(loaded.issues.some((x) => x.severity === "error")).toBe(true);
  });

  it("says so when its recipe is missing", async () => {
    serve({});
    const i = info();
    expect((await loadPackageRecipe(i, widgetManifest(i)!)).issues[0].message).toMatch(/can't be read/);
  });
});
