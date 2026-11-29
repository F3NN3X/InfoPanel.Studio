// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ProfileCard } from "@/components/studio/screens/profile-card";
import { screenActions } from "@/components/studio/screens/screen-menu";

const labels = () => screen.getAllByRole("menuitem").map((m) => m.textContent);

const props = (over: Partial<Parameters<typeof screenActions>[0]> = {}) => ({
  onOpen: vi.fn(),
  onSettings: vi.fn(),
  canDelete: true,
  canMoveEarlier: true,
  canMoveLater: true,
  onRename: vi.fn(),
  onDuplicate: vi.fn(),
  onAlwaysOpen: vi.fn(),
  onMove: vi.fn(),
  onCopyLink: vi.fn(),
  onExport: vi.fn(),
  onDelete: vi.fn(),
  showOn: [],
  touchPanels: [],
  ...over,
});

const touchRow = (run = vi.fn()) => ({ id: "tp", label: "Left bar (touch)", icon: (() => null) as never, run });
const card = (actions: ReturnType<typeof screenActions>) => (
  <ul>
    <ProfileCard name="Desk" meta="x" aspect={1.7} thumb={null} onClick={vi.fn()} label="Open Desk" actions={actions} actionsLabel="Screen actions" />
  </ul>
);

describe("the screen menu's groups", () => {
  it("has four groups, with the rarer items under More and Use on touch panel one level deeper", () => {
    const actions = screenActions(props({ touchPanels: [touchRow()] }));
    expect(actions.map((a) => a.label)).toEqual(["Open", "Show on display", "Rename", "Duplicate", "Export", "Screen settings…", "More", "Delete"]);
    expect(actions.filter((a) => a.startsGroup).map((a) => a.label)).toEqual(["Rename", "Screen settings…"]);
    const more = actions.find((a) => a.id === "more")!;
    expect(more.submenu!.map((a) => a.label)).toEqual(["Use on touch panel", "Always open this one", "Move earlier", "Move later", "Copy kiosk link"]);
    expect(more.submenu![0].submenu!.map((a) => a.label)).toEqual(["Left bar (touch)"]);
  });

  it("leaves Use on touch panel out of More when there are no touch panels", () => {
    const more = screenActions(props()).find((a) => a.id === "more")!;
    expect(more.submenu!.map((a) => a.label)).toEqual(["Always open this one", "Move earlier", "Move later", "Copy kiosk link"]);
  });

  it("draws a separator between the groups in the ⋯ menu and the right-click menu", async () => {
    render(card(screenActions(props())));
    fireEvent.contextMenu(screen.getByRole("listitem"), { clientX: 20, clientY: 20 });
    expect(screen.getAllByRole("separator")).toHaveLength(3);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Screen actions" }));
    });
    expect(await screen.findAllByRole("separator")).toHaveLength(3);
  });

  it("opens More with the keyboard, goes a level deeper with Right, closes it with Left and everything with Escape", async () => {
    const user = userEvent.setup();
    render(card(screenActions(props({ touchPanels: [touchRow()] }))));
    const trigger = screen.getByRole("button", { name: "Screen actions" });
    trigger.focus();
    await user.keyboard("{ArrowDown}");
    const more = await screen.findByRole("menuitem", { name: "More" });
    more.focus();
    await user.keyboard("{ArrowRight}");
    const touch = await screen.findByRole("menuitem", { name: "Use on touch panel" });
    await waitFor(() => expect(document.activeElement).toBe(touch));
    await user.keyboard("{ArrowRight}");
    expect(await screen.findByRole("menuitem", { name: "Left bar (touch)" })).toBeTruthy();
    await user.keyboard("{ArrowLeft}");
    await waitFor(() => expect(screen.queryByRole("menuitem", { name: "Left bar (touch)" })).toBeNull());
    expect(screen.getByRole("menuitem", { name: "Use on touch panel" })).toBeTruthy();
    // Escape closes a level at a time, from the innermost flyout out.
    for (let level = 0; level < 3 && screen.queryAllByRole("menu").length > 0; level++) {
      fireEvent.keyDown(screen.getAllByRole("menuitem")[0], { key: "Escape" });
      await act(async () => {});
    }
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("runs an item two levels down and closes the menu", () => {
    const run = vi.fn();
    render(card(screenActions(props({ touchPanels: [touchRow(run)] }))));
    fireEvent.contextMenu(screen.getByRole("listitem"), { clientX: 20, clientY: 20 });
    fireEvent.click(screen.getByRole("menuitem", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Use on touch panel" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Left bar (touch)" }));
    expect(run).toHaveBeenCalledTimes(1);
    expect(screen.queryAllByRole("menuitem")).toHaveLength(0);
  });
});

describe("a screen card's menus", () => {
  it("the right-click menu and the ⋯ menu list the same actions, and a pick runs it without selecting the card", async () => {
    const onDuplicate = vi.fn();
    const onClick = vi.fn();
    const actions = screenActions({
      onOpen: vi.fn(),
      onSettings: vi.fn(),
      canDelete: false,
      canMoveEarlier: false,
      canMoveLater: true,
      onRename: vi.fn(),
      onDuplicate,
      onAlwaysOpen: vi.fn(),
      onMove: vi.fn(),
      onCopyLink: vi.fn(),
      onExport: vi.fn(),
      onDelete: vi.fn(),
      showOn: [],
      touchPanels: [],
    });
    render(
      <ul>
        <ProfileCard name="Desk" meta="1024×600" aspect={1.7} thumb={null} onClick={onClick} label="Select Desk" actions={actions} actionsLabel="Screen actions" />
      </ul>,
    );

    fireEvent.contextMenu(screen.getByRole("listitem"), { clientX: 20, clientY: 20 });
    const fromRightClick = labels();
    expect(fromRightClick).toEqual(actions.map((a) => a.label));
    expect(screen.getByRole("menuitem", { name: "Delete" }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByRole("menuitem", { name: "Duplicate" }));
    expect(onDuplicate).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
    expect(screen.queryAllByRole("menuitem")).toHaveLength(0);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Screen actions" }));
    });
    expect(await screen.findAllByRole("menuitem")).toHaveLength(actions.length);
    expect(labels()).toEqual(fromRightClick);
  });
});
