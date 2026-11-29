// @vitest-environment happy-dom
// The All pages popover: pick a page, each page's menu, the pinned layer on thumbnails, the kiosks' state and Pause / Resume.
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import AllPages, { type AllPagesProps } from "@/components/studio/all-pages-popover";
import { kioskFacts } from "@/components/studio/page-strip-model";
import { PopoverParts } from "@/components/ui/popover";
import type { ControlState } from "@/lib/control";
import type { MonitorProfile } from "@/lib/layout";

const stored = {
  id: "p1",
  name: "Desk",
  width: 1920,
  height: 1080,
  cols: 12,
  rows: 8,
  fit: "fill",
  rotate: { enabled: true, seconds: 15 },
  pages: [
    { id: "a", name: "Main", placements: [] },
    { id: "b", name: "Extra", placements: [] },
    { id: "c", name: "Third", placements: [] },
  ],
} as unknown as MonitorProfile;
const control = (rotating: boolean) => ({ profiles: { p1: { page: "a", rotating } }, kiosks: [] }) as unknown as ControlState;

const open = (over: Partial<AllPagesProps> = {}) => {
  const props: AllPagesProps = {
    stored,
    current: "a",
    imported: false,
    onSelect: vi.fn(),
    onMove: vi.fn(),
    onRename: vi.fn(),
    onDuplicate: vi.fn(),
    onDelete: vi.fn(),
    onIcon: vi.fn(),
    onPageSettings: vi.fn(),
    thumbPinned: true,
    onThumbPinned: vi.fn(),
    warned: new Set(["b"]),
    facts: kioskFacts(stored, control(true)),
    onRotation: vi.fn(),
    onRotationSettings: vi.fn(),
    onClose: vi.fn(),
    ...over,
  };
  render(
    <PopoverParts.Root open>
      <AllPages {...props} />
    </PopoverParts.Root>
  );
  return props;
};

describe("All pages", () => {
  it("lists every page as a thumbnail, the page on the canvas current, and picks one", () => {
    const p = open();
    expect(screen.getByRole("button", { name: "Main" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("button", { name: "Extra" }).getAttribute("aria-current")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Third" }));
    expect(p.onSelect).toHaveBeenCalledWith("c");
  });

  it("carries the amber dot on a page a pinned widget covers", () => {
    open();
    expect(screen.getAllByRole("img", { name: /pinned in place covers a widget/ })).toHaveLength(1);
  });

  it("switches the pinned layer on thumbnails", () => {
    const p = open();
    const toggle = screen.getByRole("switch", { name: "Show the pinned layer on thumbnails" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    expect(p.onThumbPinned).toHaveBeenCalledWith(false);
  });

  it("says what the kiosks do and pauses the rotation for now", () => {
    const p = open();
    expect(screen.getByRole("status").textContent).toBe("Kiosks show Main · rotation every 15 s");
    fireEvent.click(screen.getByRole("button", { name: "Pause rotation" }));
    expect(p.onRotation).toHaveBeenCalledWith(false);
  });

  it("resumes a paused rotation", () => {
    const p = open({ facts: kioskFacts(stored, control(false)) });
    expect(screen.getByRole("status").textContent).toBe("Kiosks show Main · rotation paused");
    fireEvent.click(screen.getByRole("button", { name: "Resume rotation" }));
    expect(p.onRotation).toHaveBeenCalledWith(true);
  });

  it("cannot send to a kiosk while the server is unreachable, and says why", () => {
    open({ facts: kioskFacts(stored, null) });
    const button = screen.getByRole("button", { name: "Pause rotation" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.title).toBe("Not connected to the server");
    expect(screen.getByRole("status").textContent).toBe("No kiosk shows this screen");
  });

  it("closes itself and opens Screens for the saved rotation", () => {
    const p = open();
    fireEvent.click(screen.getByRole("button", { name: "Rotation settings" }));
    expect(p.onClose).toHaveBeenCalled();
    expect(p.onRotationSettings).toHaveBeenCalled();
  });

  it("has each page's menu: Rename, Icon, Duplicate, Delete, with Move at the ends left out", () => {
    const p = open();
    fireEvent.click(screen.getByRole("button", { name: "Actions for page Main" }));
    expect(screen.queryByRole("menuitem", { name: "Move left" })).toBeNull();
    expect(screen.getByRole("menuitem", { name: "Move right" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Duplicate" }));
    expect(p.onDuplicate).toHaveBeenCalledWith("a");
  });

  it("renames in place", () => {
    const p = open();
    fireEvent.click(screen.getByRole("button", { name: "Actions for page Extra" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    const input = screen.getByRole("textbox", { name: "Page name" });
    fireEvent.change(input, { target: { value: "Second" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(p.onRename).toHaveBeenCalledWith("b", "Second");
  });

  it("puts itself away before the delete confirm and the icon picker", () => {
    const p = open();
    fireEvent.click(screen.getByRole("button", { name: "Actions for page Extra" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(p.onClose).toHaveBeenCalled();
    expect(p.onDelete).toHaveBeenCalledWith("b");
    fireEvent.click(screen.getByRole("button", { name: "Actions for page Third" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Icon…" }));
    expect(p.onIcon).toHaveBeenCalledWith("c");
  });
});
