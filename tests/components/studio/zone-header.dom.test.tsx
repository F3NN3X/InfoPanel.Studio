// @vitest-environment happy-dom
// The widget inspector's header and its Size & position section (declutter D3): the sub line reads size and cell, the ⋯ holds
// Hide, Duplicate, Change widget, Help and Delete, and C / R / W / H sit in a collapsed section that still edits them.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SizePositionSection } from "@/components/studio/size-position-section";
import { ZoneHeader } from "@/components/studio/zone-inspector-parts";

afterEach(cleanup);

function header() {
  const on = { onToggleVisible: vi.fn(), onDuplicate: vi.fn(), onRemove: vi.fn(), onHelp: vi.fn(), onChangeWidget: vi.fn() };
  render(
    <ZoneHeader
      icon={null}
      name="Weather"
      onName={vi.fn()}
      meta="Weather"
      kind="3 × 5 · column 1, row 3"
      visible
      onZoneCrumb={vi.fn()}
      onWidgetCrumb={vi.fn()}
      {...on}
    />,
  );
  return on;
}

describe("the widget header", () => {
  it("says the size and the cell, with no 'N changed' text", () => {
    header();
    expect(screen.getByTestId("inspector-kind").textContent).toBe("3 × 5 · column 1, row 3");
    expect(document.body.textContent).not.toMatch(/changed|defaults/);
  });

  it("keeps Hide and Duplicate in the ⋯ menu, not as icons, with Change widget, Help and Delete", async () => {
    const user = userEvent.setup();
    const on = header();
    expect(screen.queryByRole("button", { name: /^Hide/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Duplicate/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "More" }));
    const names = (await screen.findAllByRole("menuitem")).map((m) => m.textContent?.replace(/\s+/g, " ").trim());
    expect(names).toEqual([expect.stringMatching(/^Hide/), expect.stringMatching(/^Duplicate/), "Change widget…", expect.stringMatching(/^Help/), expect.stringMatching(/^Delete/)]);
    await user.click(screen.getByRole("menuitem", { name: /^Duplicate/ }));
    expect(on.onDuplicate).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "More" }));
    await user.click(await screen.findByRole("menuitem", { name: /^Hide/ }));
    expect(on.onToggleVisible).toHaveBeenCalledTimes(1);
  });
});

describe("Size & position", () => {
  it("is collapsed until opened, then edits C / R / W / H and warns past the largest size", () => {
    const onCells = vi.fn();
    render(<SizePositionSection cell={{ col: 1, row: 3, cols: 3, rows: 5 }} onCells={onCells} largest={{ cols: 2, rows: 4 }} />);
    expect(screen.queryByTestId("inspector-place")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Size & position/ }));
    expect(screen.getByTestId("inspector-place")).toBeTruthy();
    const w = screen.getByRole("textbox", { name: "W" });
    fireEvent.change(w, { target: { value: "4" } });
    fireEvent.blur(w);
    expect(onCells).toHaveBeenCalledWith({ cols: 4 });
    for (const name of ["COL", "ROW", "H"]) expect(screen.getByRole("textbox", { name })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toMatch(/Past the largest size.*2×4/);
  });
});
