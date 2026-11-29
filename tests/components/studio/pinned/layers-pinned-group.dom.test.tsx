// @vitest-environment happy-dom
// Layers' Pinned group (declutter D3): the screen's pinned items, a row enters Pinned mode on that item, the eye hides the
// layer on this page, and the Island's agent prompt is a display-only row the eye leaves alone.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PinnedGroup, type PinnedGroupHost } from "@/components/studio/pinned/layers-pinned-group";
import type { MonitorProfile } from "@/lib/layout";
import { addPinnedItem, newPinnedItem, PIN_KINDS } from "@/lib/pinned-edit";

afterEach(cleanup);

const kind = (id: string) => PIN_KINDS.find((k) => k.id === id)!;
const rail = { ...newPinnedItem(kind("rail")), id: "pin-rail" };
const now = { ...newPinnedItem(kind("now-playing")), id: "pin-now" };
const page = { id: "a", name: "Main", placements: [] };
const base = { id: "s", name: "S", width: 1024, height: 600, cols: 4, rows: 3, pages: [page] } as unknown as MonitorProfile;
const profile = [rail, now].reduce(addPinnedItem, base);

function mount(over: Partial<PinnedGroupHost> = {}) {
  const host: PinnedGroupHost = { profile, page, onOpen: vi.fn(), onHide: vi.fn(), onAdd: vi.fn(), ...over };
  render(<PinnedGroup host={host} />);
  return host;
}

describe("Layers' Pinned group", () => {
  it("lists the pinned items and a row opens Pinned mode on that item", () => {
    const host = mount();
    const rows = screen.getAllByTestId("layers-pinned-row");
    expect(rows).toHaveLength(2);
    fireEvent.click(rows[1]);
    expect(host.onOpen).toHaveBeenCalledWith("pin-now");
  });

  it("the group's eye hides the pinned layer on this page, and shows it again", () => {
    const host = mount();
    fireEvent.click(screen.getByRole("button", { name: "Hide the pinned layer on Main" }));
    expect(host.onHide).toHaveBeenCalledWith(true);
    cleanup();
    const again = mount({ page: { ...page, hidePinned: true } });
    fireEvent.click(screen.getByRole("button", { name: "Show the pinned layer on Main" }));
    expect(again.onHide).toHaveBeenCalledWith(false);
  });

  it("shows the Agent prompt row only while the Island and its agent notices are on, display-only", () => {
    mount();
    expect(screen.queryByTestId("layers-pinned-agent")).toBeNull();
    cleanup();
    const island = { ...profile, island: { enabled: true, notices: { agents: true } } } as unknown as MonitorProfile;
    const host = mount({ profile: island, page: { ...page, hidePinned: true } });
    const row = screen.getByTestId("layers-pinned-agent");
    expect(row.textContent).toContain("Set in Alerts & Island");
    expect(row.querySelector("button")).toBeNull();
    fireEvent.click(row);
    expect(host.onOpen).not.toHaveBeenCalled();
  });

  it("Pin a widget lists the kinds and adds the one chosen", async () => {
    const host = mount();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Pin a widget" }));
    await user.click(await screen.findByRole("menuitem", { name: "Page rail" }));
    expect(host.onAdd).toHaveBeenCalledWith(expect.objectContaining({ id: "rail" }));
  });
});
