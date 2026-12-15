// @vitest-environment happy-dom
// What the Library says after a removal: a file that stayed, and why, is never passed over.
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { RemoveResult } from "@/components/library/remove-item";
import { useLibraryRemoval, type RemovalArgs } from "@/components/library/use-library-removal";
import type { MyLibrary } from "@/components/library/use-my-library";
import type { LibraryItem } from "@/lib/library";

const item = (name: string) => ({ id: `lib_${name}`, kind: "image", name, files: [], meta: {}, copies: [] }) as unknown as LibraryItem;

/** The hook over a Library that answers each removal with the next of `answers`. */
function mount(...answers: (RemoveResult | Error)[]) {
  const remove = vi.fn(async (..._args: Parameters<MyLibrary["remove"]>) => {
    const next = answers.shift()!;
    if (next instanceof Error) throw next;
    return next;
  });
  const toast = vi.fn<RemovalArgs["toast"]>(() => 0);
  const args = { lib: { remove }, toast, setConfig: vi.fn(), configRef: { current: {} }, items: [], used: new Set(), selectedId: null, setSelectedId: vi.fn(), picked: [], setPicked: vi.fn() };
  const { result } = renderHook(() => useLibraryRemoval(args as unknown as RemovalArgs));
  return { remove, toast, result };
}

describe("removing from the Library", () => {
  it("offers to delete an image anyway when only something outside the screens names its file", async () => {
    const { remove, toast, result } = mount({ deleted: 0, kept: 0, refused: "elsewhere" }, { deleted: 1, kept: 0 });
    await act(async () => result.current.remove(item("Sky")));
    expect(remove.mock.calls[0][2]).toBe(false);
    const [message, options] = toast.mock.calls[0];
    expect(message).toMatch(/^Kept Sky: its file is still named outside your screens/);
    expect(options?.action?.label).toBe("Delete anyway");
    await act(async () => options?.action?.onClick());
    expect(remove.mock.calls[1][2]).toBe(true);
    expect(toast).toHaveBeenLastCalledWith("Removed Sky and its file");
  });

  it("offers no such thing for a file a screen uses", async () => {
    const { toast, result } = mount({ deleted: 0, kept: 0, refused: "used" });
    await act(async () => result.current.remove(item("Sky")));
    expect(toast.mock.calls).toEqual([["Kept Sky: a screen uses its file. Take it off the screen first"]]);
  });

  it("adds up what stayed over several, with the first reason", async () => {
    const { toast, result } = mount(
      { deleted: 1, kept: 0 },
      { deleted: 0, kept: 0, refused: "elsewhere" },
      { deleted: 2, kept: 0, inUse: 3 },
      new Error("the backup can't be read"),
      new Error("another reason")
    );
    await act(() => result.current.removeMany(["a", "b", "c", "d", "e"].map(item)));
    expect(toast).toHaveBeenCalledWith("Removed 2 items; 1 kept: its file is in use elsewhere; 3 files stay, as they are still in use; 2 could not be removed: the backup can't be read");
  });
});
