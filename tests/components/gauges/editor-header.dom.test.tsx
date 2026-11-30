// @vitest-environment happy-dom
// The gauge editor's bar: one primary (Save to library), no second way back, and Export, Import, Save as new and Discard in the menu.
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { EditorHeader } from "@/components/gauges/editor-header";
import type { GaugeEdit } from "@/components/gauges/use-gauge-edit";

const edit = { name: "CPU ring", rename: vi.fn(), dirty: false, draft: false, writeThrough: false, origin: null, entry: null, saveTo: null } as unknown as GaugeEdit;
const bar = (more: Partial<Parameters<typeof EditorHeader>[0]> = {}) =>
  render(<EditorHeader edit={edit} gauge={null} saving={false} history={null} onBack={vi.fn()} onSave={vi.fn()} {...more} />);

describe("EditorHeader", () => {
  it("has the back arrow and no Gauges crumb or Export button on the bar", () => {
    bar({ onExport: vi.fn() });
    expect(screen.getByRole("button", { name: "Back to Gauges" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Gauges", exact: true })).toBeNull();
    expect(screen.queryByRole("button", { name: "Export" })).toBeNull();
    expect(screen.getByRole("button", { name: "Save to library" })).toBeTruthy();
  });

  it("exports from the menu, which lists the other gauge actions too", async () => {
    const onExport = vi.fn();
    const user = userEvent.setup();
    bar({ onExport, onImport: vi.fn(), onSaveAsNew: vi.fn(), onDiscardDraft: vi.fn() });
    await user.click(screen.getByRole("button", { name: "More gauge actions" }));
    expect((await screen.findAllByRole("menuitem")).map((i) => i.textContent?.trim())).toEqual(["Save as new", "Import a gauge", "Export", "Discard draft"]);
    await user.click(screen.getByRole("menuitem", { name: "Export" }));
    expect(onExport).toHaveBeenCalledTimes(1);
  });

  it("keeps Export in the menu, disabled, for an image sequence", async () => {
    const user = userEvent.setup();
    bar();
    await user.click(screen.getByRole("button", { name: "More gauge actions" }));
    expect((await screen.findByRole("menuitem", { name: "Export" })).getAttribute("aria-disabled")).toBe("true");
  });
});
