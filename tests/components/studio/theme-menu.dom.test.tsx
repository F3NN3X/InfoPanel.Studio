// @vitest-environment happy-dom
// Theme's ⋯ menu (declutter D5a): every action that left the header is an item of it, and the ones that ask for something
// (a name, the screens) open it in place of the menu.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeMenu, type ThemeMenuProps } from "@/components/studio/theme-menu";

afterEach(() => {
  cleanup();
  // an open menu holds the page inert; the next test starts clean
  document.body.style.pointerEvents = "";
});

const screens = [
  { id: "side", name: "Side", size: "800×480" },
  { id: "strip", name: "Strip", size: "1920×480" },
];

const props = (over: Partial<ThemeMenuProps> = {}): ThemeMenuProps => ({
  saveName: "My Classic",
  onSave: () => {},
  importOff: false,
  onImport: () => {},
  ...over,
});
const open = async () => {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Theme actions" }));
  return user;
};

describe("ThemeMenu", () => {
  it("lists the actions of a saved theme with changes, in the menu", async () => {
    render(
      <ThemeMenu
        {...props({
          update: { name: "Desk", text: "2 changes", onUpdate: () => {} },
          reset: { name: "Desk", text: "Put it back", onReset: () => {} },
          onRename: () => {},
          onDuplicate: () => {},
          onDelete: () => {},
          apply: { name: "Desk", screens, onApply: () => {} },
          lock: { on: false, screen: "Perf", onToggle: () => {} },
        })}
      />
    );
    await open();
    const names = screen.getAllByRole("menuitem").map((i) => i.textContent);
    expect(names).toEqual([
      "Import a pack",
      "Save as new theme",
      "Update Desk2 changes",
      "Reset to DeskPut it back",
      "Rename",
      "Duplicate",
      "Apply to other screens…",
      "Lock allForce every section on Perf",
      "Delete",
    ]);
  });

  it("offers no Update, Apply, Lock or Delete where there is nothing for them", async () => {
    render(<ThemeMenu {...props()} />);
    await open();
    const names = screen.getAllByRole("menuitem").map((i) => i.textContent ?? "");
    expect(names.some((n) => /^Update|^Apply|Lock|^Delete/.test(n))).toBe(false);
    expect(screen.getByRole("menuitem", { name: "Rename" }).getAttribute("aria-disabled")).toBe("true");
  });

  it("Import a pack is disabled while packs are off", async () => {
    render(<ThemeMenu {...props({ importOff: true })} />);
    await open();
    expect(screen.getByRole("menuitem", { name: "Import a pack" }).getAttribute("aria-disabled")).toBe("true");
  });

  it("Import a pack opens a submenu that imports a folder or a zip", async () => {
    const onImport = vi.fn();
    render(<ThemeMenu {...props({ onImport })} />);
    const user = await open();
    await user.click(screen.getByRole("menuitem", { name: "Import a pack" }));
    // the flyout sits inside the parent popup, which holds the page's pointer events while it is open
    fireEvent.click(await screen.findByRole("menuitem", { name: "Import a zip" }));
    expect(onImport).toHaveBeenCalledWith("zip");
  });

  it("Save as new theme asks for a name in place of the menu, and Enter saves it", async () => {
    const onSave = vi.fn();
    render(<ThemeMenu {...props({ onSave })} />);
    const user = await open();
    await user.click(screen.getByRole("menuitem", { name: "Save as new theme" }));
    const field = await screen.findByRole("textbox", { name: "Theme name" });
    expect((field as HTMLInputElement).value).toBe("My Classic");
    await user.type(field, "{Enter}");
    expect(onSave).toHaveBeenCalledWith("My Classic");
    expect(await screen.findByRole("button", { name: "Theme actions" })).toBeTruthy();
  });

  it("Apply to other screens… opens the screens popover; a tick and Apply send them", async () => {
    const onApply = vi.fn();
    render(<ThemeMenu {...props({ apply: { name: "Desk", screens, onApply } })} />);
    const user = await open();
    await user.click(screen.getByRole("menuitem", { name: "Apply to other screens…" }));
    await user.click(await screen.findByRole("checkbox", { name: /Strip/ }));
    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect(onApply).toHaveBeenCalledWith(["strip"]);
    await waitFor(() => expect(screen.getByRole("button", { name: "Theme actions" })).toBeTruthy());
  });

  it("Lock all and Delete run their action; Ctrl K's request opens Save as new theme", async () => {
    const onToggle = vi.fn();
    const onDelete = vi.fn();
    const { rerender } = render(<ThemeMenu {...props({ lock: { on: true, screen: "Perf", onToggle }, onDelete })} />);
    const user = await open();
    await user.click(screen.getByRole("menuitem", { name: /^Unlock all/ }));
    expect(onToggle).toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Theme actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(onDelete).toHaveBeenCalled();
    rerender(<ThemeMenu {...props({ request: { what: "save", seq: 1 } })} />);
    expect(await screen.findByRole("textbox", { name: "Theme name" })).toBeTruthy();
  });
});
