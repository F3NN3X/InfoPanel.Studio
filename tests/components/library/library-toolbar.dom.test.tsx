// @vitest-environment happy-dom
// The Library's toolbar: Clean up and Filter as popovers, Select as an icon (the multi-select bar only while ticked), a
// card's "type · size" line without a Not used badge, and the detail's ⋯ menu.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Copy } from "lucide-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LibraryCard } from "@/components/library/library-cards";
import { LibraryDetail } from "@/components/library/library-detail";
import { LibraryToolbar, type LibraryToolbarProps } from "@/components/library/library-toolbar";
import type { LibraryItem } from "@/lib/library";
import { buildIndex } from "@/lib/my-library/model";

afterEach(cleanup);

const model = { duplicates: 2, unused: 5, large: 1, largeBytes: 3_000_000, older: 2, removable: 4 };

function props(over: Partial<LibraryToolbarProps> = {}): LibraryToolbarProps {
  return {
    mode: "items",
    title: "All yours",
    count: 12,
    hint: "Everything you added or saved.",
    view: "grid",
    onView: vi.fn(),
    filter: { tags: ["Wide", "Dark"], tag: null, onTag: vi.fn(), usedBy: "", onUsedBy: vi.fn(), screens: [{ id: "s1", name: "Desk" }] },
    cleanup: { model, open: true, onOpenChange: vi.fn(), onPick: vi.fn(), onUpdateOlder: vi.fn(), onRemoveUnused: vi.fn() },
    showFiles: false,
    onToggleFiles: vi.fn(),
    profileName: "Desk",
    sort: "recent",
    onSort: vi.fn(),
    selectMode: false,
    onSelectMode: vi.fn(),
    picked: 0,
    onPickAll: vi.fn(),
    onClearPicked: vi.fn(),
    onDeletePicked: vi.fn(),
    ...over,
  };
}

const click = async (el: HTMLElement) =>
  act(async () => {
    fireEvent.click(el);
  });

describe("Clean up", () => {
  it("counts duplicates, unused and large files on the chip, and opens each row's node", async () => {
    const p = props();
    render(<LibraryToolbar {...p} />);
    expect(screen.getByRole("button", { name: "Clean up · 8" })).toBeTruthy();
    await click(await screen.findByRole("button", { name: /^Not used/ }));
    expect(p.cleanup.onPick).toHaveBeenCalledWith("unused");
    await click(await screen.findByRole("button", { name: /^Large files/ }));
    expect(p.cleanup.onPick).toHaveBeenCalledWith("large");
    await click(await screen.findByRole("button", { name: /^Duplicates/ }));
    expect(p.cleanup.onPick).toHaveBeenCalledWith("duplicates");
  });

  it("updates older versions and removes unused files from the popover", async () => {
    const p = props();
    render(<LibraryToolbar {...p} />);
    await click(await screen.findByRole("button", { name: "Update all" }));
    expect(p.cleanup.onUpdateOlder).toHaveBeenCalled();
    await click(await screen.findByRole("button", { name: /^Remove these files/ }));
    expect(p.cleanup.onRemoveUnused).toHaveBeenCalled();
  });

  it("disables the rows that have nothing to do", async () => {
    render(<LibraryToolbar {...props({ cleanup: { ...props().cleanup, model: { ...model, unused: 0, older: 0, removable: 0 } } })} />);
    expect((await screen.findByRole("button", { name: /^Not used/ })).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "Update all" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: /^Remove these files/ }).hasAttribute("disabled")).toBe(true);
  });
});

describe("Filter", () => {
  it("holds the tags and Used by, and counts what is on", async () => {
    const p = props({ cleanup: { ...props().cleanup, open: false } });
    const { rerender } = render(<LibraryToolbar {...p} />);
    await click(screen.getByRole("button", { name: "Filter" }));
    await click(await screen.findByRole("button", { name: "Wide" }));
    expect(p.filter.onTag).toHaveBeenCalledWith("Wide");
    fireEvent.change(screen.getByRole("combobox", { name: "Used by" }), { target: { value: "s1" } });
    expect(p.filter.onUsedBy).toHaveBeenCalledWith("s1");
    rerender(<LibraryToolbar {...p} filter={{ ...p.filter, tag: "Wide", usedBy: "s1" }} />);
    expect(screen.getByRole("button", { name: "Filter · 2" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Wide" }).getAttribute("aria-pressed")).toBe("true");
  });
});

describe("Select and the toolbar's shape", () => {
  const closed = { ...props().cleanup, open: false };

  it("turns Select mode on with the icon, and shows the multi-select bar only while cards are ticked", () => {
    const p = props({ cleanup: closed });
    const { rerender } = render(<LibraryToolbar {...p} />);
    expect(screen.queryByText(/selected$/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    expect(p.onSelectMode).toHaveBeenCalledWith(true);
    rerender(<LibraryToolbar {...p} picked={3} />);
    expect(screen.getByText("3 selected")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete…" }));
    expect(p.onDeletePicked).toHaveBeenCalled();
  });

  it("keeps Canvas files beside Filter, and shows the node's hint as one line", () => {
    const p = props({ cleanup: closed });
    render(<LibraryToolbar {...p} />);
    expect(screen.getByText("Everything you added or saved.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Canvas files/ }));
    expect(p.onToggleFiles).toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "All yours" })).toBeTruthy();
  });

  it("leaves the grid's controls off Shelves", () => {
    render(<LibraryToolbar {...props({ cleanup: closed, view: "shelves" })} />);
    expect(screen.queryByRole("button", { name: "Filter" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Select" })).toBeNull();
    expect(screen.getByRole("button", { name: /^Clean up/ })).toBeTruthy();
  });

  it("keeps the Not used node's Remove these files… in its header", () => {
    const onRun = vi.fn();
    render(<LibraryToolbar {...props({ cleanup: closed, action: { label: "Remove these files…", onRun } })} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove these files…" }));
    expect(onRun).toHaveBeenCalled();
  });
});

const item: LibraryItem = {
  id: "i1",
  kind: "image",
  name: "Aurora.png",
  createdAt: "2026-10-01T00:00:00Z",
  updatedAt: "2026-10-01T00:00:00Z",
  files: [],
  meta: { type: "png", width: 1920, height: 550, size: 2048 },
  copies: [],
};

describe("a card", () => {
  it("says type and size under the name, and wears no Not used badge", () => {
    render(<LibraryCard item={item} index={buildIndex([item])} selected={false} onSelect={vi.fn()} onOpen={vi.fn()} />);
    expect(screen.getByText("PNG · 2.0 KB")).toBeTruthy();
    expect(screen.queryByText("Not used")).toBeNull();
  });
});

describe("the detail", () => {
  const detail = (over: Partial<Parameters<typeof LibraryDetail>[0]> = {}) => (
    <LibraryDetail
      item={item}
      index={buildIndex([item])}
      primary={{ label: "Set as background", icon: Copy, run: vi.fn() }}
      secondary={[{ label: "Duplicate", icon: Copy, run: vi.fn() }]}
      onRename={vi.fn()}
      onRemove={vi.fn()}
      onMerge={vi.fn()}
      onVideo={vi.fn()}
      copyLabel={() => ""}
      onJump={vi.fn()}
      {...over}
    />
  );

  it("reads format, dimensions and size, and says Not used on a file nothing uses", () => {
    render(detail());
    expect(screen.getByText("PNG · 1920 × 550 · 2.0 KB")).toBeTruthy();
    expect(screen.getByText("Not used by any screen")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Set as background" })).toBeTruthy();
  });

  it("holds Duplicate and Remove from library in the ⋯ menu", async () => {
    const onRemove = vi.fn();
    const run = vi.fn();
    render(detail({ onRemove, secondary: [{ label: "Duplicate", icon: Copy, run }] }));
    expect(screen.queryByRole("button", { name: "Remove from library" })).toBeNull();
    await click(screen.getByRole("button", { name: "More actions" }));
    const menu = await screen.findByRole("menu");
    await click(within(menu).getByRole("menuitem", { name: "Duplicate" }));
    expect(run).toHaveBeenCalled();
    await click(screen.getByRole("button", { name: "More actions" }));
    await click(await screen.findByRole("menuitem", { name: "Remove from library" }));
    expect(onRemove).toHaveBeenCalled();
  });
});
