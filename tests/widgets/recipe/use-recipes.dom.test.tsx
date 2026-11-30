// @vitest-environment happy-dom
// The Add panel's rows follow the store: a widget installed from the Marketplace (or a folder under test) shows without a reload.
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

let rows: { id: string }[] = [{ id: "plugin.a.one" }];
vi.mock("@/components/studio/recipe-item", () => ({ recipeItems: async () => rows }));
const packageListeners = new Set<() => void>();
vi.mock("@/widgets/scripted/packages", () => ({
  subscribePackages: (fn: () => void) => {
    packageListeners.add(fn);
    return () => packageListeners.delete(fn);
  },
}));

const { reloadRecipes, useRecipeItems } = await import("@/widgets/recipe/use-recipes");

describe("useRecipeItems", () => {
  it("reads the rows again when the store changes, and when the package list does", async () => {
    const { result } = renderHook(() => useRecipeItems());
    await waitFor(() => expect(result.current.map((r) => (r as { id: string }).id)).toEqual(["plugin.a.one"]));
    rows = [{ id: "plugin.a.one" }, { id: "plugin.b.two" }];
    act(() => reloadRecipes());
    await waitFor(() => expect(result.current).toHaveLength(2));
    rows = [{ id: "plugin.b.two" }];
    await waitFor(() => expect(packageListeners.size).toBe(1));
    act(() => [...packageListeners].forEach((l) => l()));
    await waitFor(() => expect(result.current.map((r) => (r as { id: string }).id)).toEqual(["plugin.b.two"]));
  });
});
