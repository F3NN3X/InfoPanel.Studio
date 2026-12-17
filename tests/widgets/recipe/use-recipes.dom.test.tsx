// @vitest-environment happy-dom
// The Add panel's rows follow the store: a widget installed from the Marketplace (or a folder under test) shows without a reload.
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

let rows: { id: string }[] = [{ id: "plugin.a.one" }];
let unread = false;
const listListeners = new Set<() => void>();
vi.mock("@/components/studio/recipe-item", () => ({
  recipeItems: async () => rows,
  rowsUnread: () => unread,
  watchRows: (fn: () => void) => {
    listListeners.add(fn);
    return () => listListeners.delete(fn);
  },
}));

const { reloadRecipes, useRecipeItems } = await import("@/widgets/recipe/use-recipes");

describe("useRecipeItems", () => {
  it("reads the rows again when the store changes, and when a list they come from does", async () => {
    const { result } = renderHook(() => useRecipeItems());
    const ids = () => result.current.rows.map((r) => (r as { id: string }).id);
    await waitFor(() => expect(ids()).toEqual(["plugin.a.one"]));
    rows = [{ id: "plugin.a.one" }, { id: "plugin.b.two" }];
    act(() => reloadRecipes());
    await waitFor(() => expect(ids()).toHaveLength(2));
    rows = [{ id: "plugin.b.two" }];
    await waitFor(() => expect(listListeners.size).toBe(1));
    act(() => [...listListeners].forEach((l) => l()));
    await waitFor(() => expect(ids()).toEqual(["plugin.b.two"]));
    expect(result.current.unread).toBe(false);
    unread = true;
    act(() => [...listListeners].forEach((l) => l()));
    await waitFor(() => expect(result.current.unread).toBe(true));
  });
});
