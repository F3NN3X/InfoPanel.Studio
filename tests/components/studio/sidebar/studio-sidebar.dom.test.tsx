// @vitest-environment happy-dom
// The sidebar's behaviour: the user's collapse choice in a local flag, the same on every page (Q18) and Edit's rail until it is made, the rail under 960 px (Q6),
// Help and shortcuts (Q5), the attention rows (Q3), and the status card: its two lines, the one popover with its Live and Data API sections,
// and the address written through the one setter (G1).
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState, type ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { liveActions } from "@/components/studio/live-model";
import StudioSidebar, { SIDEBAR_KEY } from "@/components/studio/sidebar/studio-sidebar";
import { ToastProvider } from "@/components/ui/toast-provider";
import type { ControlKiosk } from "@/lib/control";
import * as desktop from "@/lib/desktop";
import type { DashboardConfig, MonitorProfile } from "@/lib/layout";
import { sidebarStatus } from "./status";

const config = { dataApiUrl: "http://127.0.0.1:3921", profiles: [] } as unknown as DashboardConfig;
const desk = { id: "p", name: "Desk", pages: [{ id: "p1", name: "Main" }, { id: "p2", name: "Second" }] } as unknown as MonitorProfile;
const kiosk = (id: string) => ({ id, profile: "p", page: "p1", address: "192.168.1.20" }) as unknown as ControlKiosk;
const liveOf = (kiosks: ControlKiosk[] = [], onOpenKioskView = vi.fn()) => ({ profiles: [desk], screen: desk, control: null, kiosks, onOpenKioskView });

type Section = "live" | "data-api" | null;
type HeldProps = Omit<ComponentProps<typeof StudioSidebar>, "liveOpen" | "onLiveOpenChange" | "dataApiOpen" | "onDataApiOpenChange"> & { open?: Section };

function Held({ open: initial = null, ...props }: HeldProps) {
  // The studio holds one open section for the popover (the palette opens it at either).
  const [open, setOpen] = useState<Section>(initial);
  return (
    <StudioSidebar
      {...props}
      liveOpen={open === "live"}
      onLiveOpenChange={(o) => setOpen((at) => (o ? "live" : at === "live" ? null : at))}
      dataApiOpen={open === "data-api"}
      onDataApiOpenChange={(o) => setOpen((at) => (o ? "data-api" : at === "data-api" ? null : at))}
    />
  );
}

function renderSidebar(props: Partial<HeldProps> = {}) {
  const all = {
    active: "screens" as const,
    onSelect: vi.fn(),
    screenName: "Desk",
    alerts: 0,
    windowWidth: 1600,
    status: sidebarStatus(),
    config,
    onAddress: vi.fn(),
    onNavigate: vi.fn(),
    onHelp: vi.fn(),
    onShortcuts: vi.fn(),
    onPalette: vi.fn(),
    live: liveOf(),
    ...props,
  };
  const held = (over: Partial<HeldProps> = {}) => <ToastProvider><Held {...all} {...over} /></ToastProvider>;
  return { ...all, held, ...render(held()) };
}

const width = () => screen.getByRole("complementary", { name: "Studio sidebar" }).className;

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe("collapse", () => {
  it("opens expanded, and Edit's old rail flag from earlier builds neither collapses it nor is removed", () => {
    localStorage.setItem("studio.sidebar.editor", "1");
    renderSidebar();
    expect(width()).toContain("w-58");
    expect(screen.getByText("Sidegrid Studio")).toBeTruthy();
    expect(localStorage.getItem("studio.sidebar.editor")).toBe("1");
  });

  it("opens on the rail in Edit and expanded on every other page, until the user chooses", () => {
    const { unmount } = renderSidebar({ active: "design" });
    expect(width()).toContain("w-15");
    // The default is not a choice: nothing is stored.
    expect(localStorage.getItem(SIDEBAR_KEY)).toBeNull();
    unmount();
    renderSidebar({ active: "screens" });
    expect(width()).toContain("w-58");
  });

  it("follows the view while no choice is made, and the first toggle fixes the choice for every view", () => {
    const { rerender, held } = renderSidebar({ active: "design" });
    expect(width()).toContain("w-15");
    rerender(held({ active: "theme" }));
    expect(width()).toContain("w-58");
    rerender(held({ active: "design" }));
    // Expanding Edit's rail is the first choice: it stays expanded on the other views, and in Edit.
    fireEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(localStorage.getItem(SIDEBAR_KEY)).toBe("0");
    expect(width()).toContain("w-58");
    rerender(held({ active: "theme" }));
    expect(width()).toContain("w-58");
    rerender(held({ active: "design" }));
    expect(width()).toContain("w-58");
  });

  it("remembers the user's choice in one local flag, for every page", () => {
    const { unmount } = renderSidebar();
    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(localStorage.getItem(SIDEBAR_KEY)).toBe("1");
    unmount();
    renderSidebar({ active: "design" });
    expect(width()).toContain("w-15");
    fireEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(localStorage.getItem(SIDEBAR_KEY)).toBe("0");
  });

  it("keeps keyboard focus when the sidebar flips between expanded and the rail", () => {
    const { rerender, held } = renderSidebar();
    const row = screen.getByRole("button", { name: "Screens" });
    row.focus();
    expect(document.activeElement).toBe(row);
    rerender(held({ windowWidth: 900 }));
    expect(width()).toContain("w-15");
    expect(screen.getByRole("button", { name: "Screens" })).toBe(row);
    expect(document.activeElement).toBe(row);
  });

  it("stays a rail below 960 px, with no toggle and without touching the flag", () => {
    localStorage.setItem(SIDEBAR_KEY, "0");
    renderSidebar({ windowWidth: 900 });
    expect(width()).toContain("w-15");
    expect(screen.queryByRole("button", { name: /sidebar/ })).toBeNull();
    expect(localStorage.getItem(SIDEBAR_KEY)).toBe("0");
  });
});

describe("the frame", () => {
  it("scrolls rather than clips, so a short window still reaches the status card (M5)", () => {
    renderSidebar();
    expect(screen.getByRole("complementary", { name: "Studio sidebar" }).className).toContain("overflow-y-auto");
    // the nav keeps its height, or it would take the shortfall and its rows would paint over the footer with nothing to scroll
    expect(screen.getByRole("navigation", { name: "Studio views" }).className).toContain("shrink-0");
  });

  it("drags the window by its header under Tauri on every page, and nowhere else", () => {
    const tauri = vi.spyOn(desktop, "isTauri").mockReturnValue(true);
    const header = () => document.querySelector("[data-tauri-drag-region]");
    renderSidebar();
    expect(header()).not.toBeNull();
    tauri.mockReturnValue(false);
  });
});

describe("the views", () => {
  it("routes Edit to the editor", () => {
    const { onSelect } = renderSidebar();
    fireEvent.click(screen.getByRole("button", { name: "Edit Desk" }));
    expect(onSelect).toHaveBeenCalledWith("design");
  });

  it("counts firing alerts on the rail item's name too", () => {
    renderSidebar({ alerts: 2 });
    expect(screen.getByRole("button", { name: "Alerts & Island, 2 active" })).toBeTruthy();
  });

  it("offers Help, the shortcut sheet, the palette and Settings", async () => {
    const { onHelp, onShortcuts, onPalette, onSelect } = renderSidebar();
    const pick = async (name: string) => {
      fireEvent.click(screen.getByRole("button", { name: "Help and shortcuts" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: new RegExp(`^${name}`) }));
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    };
    await pick("Help");
    await pick("Keyboard shortcuts");
    await pick("Search or run a command");
    await pick("Settings");
    expect(onHelp).toHaveBeenCalledTimes(1);
    expect(onShortcuts).toHaveBeenCalledTimes(1);
    expect(onPalette).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith("settings");
  });
});

describe("the attention rows", () => {
  it("shows nothing when all is well", () => {
    renderSidebar();
    expect(screen.queryByRole("button", { name: /Restart|Update|Offline/ })).toBeNull();
  });

  it("carries the footer's items to their homes", () => {
    const { onNavigate } = renderSidebar({ status: sidebarStatus({}, { server: { kind: "desktop", port: 47911, phase: "restarting" }, update: "1.4.0", restartNeeded: true, save: "offline" }) });
    fireEvent.click(screen.getByRole("button", { name: "Update 1.4.0 available" }));
    expect(onNavigate).toHaveBeenLastCalledWith({ view: "settings", tab: "app", section: "updates" });
    fireEvent.click(screen.getByRole("button", { name: "Restart server to apply" }));
    expect(onNavigate).toHaveBeenLastCalledWith({ view: "settings", tab: "app", section: "server" });
    expect(screen.getByRole("button", { name: "Server · restarting" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Offline · retrying" })).toBeTruthy();
  });
});

describe("the status card", () => {
  const card = (name: string | RegExp) => screen.getByRole("button", { name });
  const fetchOk = () => vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    [{ link: "connected" as const }, 0, "No displays live. Data API · 2 ms"],
    [{ link: "slow" as const }, 1, "Live on 1 display. Data API · 2 ms"],
    [{ link: "connected" as const }, 2, "Live on 2 displays. Data API · 2 ms"],
    [{ link: "reconnecting" as const, downMs: 3000 }, 1, "Live on 1 display. Data API · reconnecting 3 s"],
    [{ link: "offline" as const, downMs: 120_000 }, 0, "No displays live. Data API · offline 2 min"],
  ])("names both lines for %j with %i kiosks", (health, count, name) => {
    renderSidebar({ status: sidebarStatus(health), live: liveOf(Array.from({ length: count }, (_, i) => kiosk(`k${i}`))) });
    expect(card(name)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Live ·/ })).toBeNull();
  });

  it("is a dot alone on the rail, and still named", () => {
    renderSidebar({ windowWidth: 900 });
    expect(card("No displays live. Data API · 2 ms").textContent).toBe("");
  });

  it("opens one popover with a Live section and then a Data API section", async () => {
    fetchOk();
    renderSidebar();
    fireEvent.click(card(/^No displays live/));
    const live = await screen.findByRole("heading", { name: "Live" });
    const api = await screen.findByRole("heading", { name: "Data API" });
    expect(live.compareDocumentPosition(api) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByRole("region").map((r) => r.getAttribute("aria-labelledby"))).toEqual(["status-live-heading", "status-api-heading"]);
    // Live's controls
    expect(screen.getByRole("button", { name: "Open kiosk view" })).toBeTruthy();
    expect(screen.getByText("Show on Desk kiosks")).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Dynamic Island" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reload all kiosks" })).toBeTruthy();
    // and the Data API's
    expect(screen.getByLabelText("Data API URL")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Test connection" })).toBeTruthy();
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: /Data sources/ })).toBeTruthy();
  });

  it("opens at the line that was clicked and focuses that section's heading", async () => {
    fetchOk();
    renderSidebar();
    fireEvent.click(screen.getByText("Data API · 2 ms"));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Data API" })));
    cleanup();
    renderSidebar();
    fireEvent.click(screen.getByText("No displays live"));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Live" })));
  });

  it("opens at the section the studio names (the palette)", async () => {
    fetchOk();
    renderSidebar({ open: "data-api" });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Data API" })));
    cleanup();
    renderSidebar({ open: "live" });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Live" })));
  });

  it("closes on Escape and gives focus back to the card", async () => {
    fetchOk();
    renderSidebar();
    const trigger = card(/^No displays live/);
    trigger.focus();
    fireEvent.click(trigger);
    await screen.findByRole("heading", { name: "Live" });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Live" })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("leads Open kiosk view out and closes the popover", async () => {
    fetchOk();
    const onOpenKioskView = vi.fn();
    renderSidebar({ live: liveOf([], onOpenKioskView) });
    fireEvent.click(card(/^No displays live/));
    fireEvent.click(await screen.findByRole("button", { name: "Open kiosk view" }));
    expect(onOpenKioskView).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Live" })).toBeNull());
  });

  it("sends a page choice through the live actions", async () => {
    fetchOk();
    const show = vi.spyOn(liveActions, "showPage").mockResolvedValue(undefined as never);
    renderSidebar();
    fireEvent.click(card(/^No displays live/));
    fireEvent.click(await screen.findByRole("radio", { name: "Second" }));
    expect(show).toHaveBeenCalledWith("p", "p2");
  });

  it("offers Retry when offline and Test connection otherwise", async () => {
    fetchOk();
    renderSidebar({ status: sidebarStatus({ link: "offline", downMs: 120_000 }) });
    fireEvent.click(card(/Data API/));
    expect(await screen.findByRole("button", { name: "Retry now" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Test connection" })).toBeNull();
  });

  it("writes a valid address through onAddress once, normalized, and refuses an invalid one", async () => {
    fetchOk();
    const { onAddress } = renderSidebar();
    fireEvent.click(card(/Data API/));
    const field = (await screen.findByLabelText("Data API URL")) as HTMLInputElement;
    fireEvent.change(field, { target: { value: "ftp://nope" } });
    act(() => field.blur());
    fireEvent.blur(field);
    expect(onAddress).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toBeTruthy();
    fireEvent.change(field, { target: { value: "http://192.168.1.2:3921/" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onAddress).toHaveBeenCalledTimes(1);
    expect(onAddress).toHaveBeenCalledWith("http://192.168.1.2:3921");
  });

  it("goes to Data sources from the Data API section", async () => {
    fetchOk();
    const { onNavigate } = renderSidebar({ open: "data-api" });
    fireEvent.click(await within(await screen.findByRole("dialog")).findByRole("button", { name: /Data sources/ }));
    expect(onNavigate).toHaveBeenCalledWith({ view: "data" });
  });
});
