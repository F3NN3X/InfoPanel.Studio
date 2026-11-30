// @vitest-environment happy-dom
// The Screen settings drawer after declutter 2: Rotation lives in Pages, Grid folds into Size and fit, Performance shows
// the frame-rate cap and Animations, and the rest sits under a closed Advanced that a jump to a row inside it opens.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ScreenDetail } from "@/components/studio/screen-detail";
import { ShownOn } from "@/components/studio/screens/shown-on";
import { focusNavTarget } from "@/components/studio/studio-nav";
import { ToastProvider } from "@/components/ui/toast-provider";
import type { DashboardConfig, MonitorProfile, ProfileView } from "@/lib/layout";
import { THEME_PRESETS } from "@/lib/theme";

afterEach(cleanup);

const stored = {
  id: "s1", name: "Desk", width: 1024, height: 600, cols: 4, rows: 3, fit: "fill",
  pages: [{ id: "pg", name: "Main", placements: [] }],
} as unknown as MonitorProfile;
const config = { version: 20, activeProfile: "s1", profiles: [stored], theme: THEME_PRESETS[0].tokens } as unknown as DashboardConfig;

function mount() {
  const onPerformance = vi.fn();
  render(
    <ToastProvider>
      <ScreenDetail
        config={config}
        profile={{ ...stored, pageId: "pg", placements: [] } as unknown as ProfileView}
        stored={stored}
        windowSize={{ width: 1920, height: 1080 }}
        updateProfile={vi.fn()}
        setConfig={vi.fn()}
        onRotate={vi.fn()}
        onPerformance={onPerformance}
        onMovePage={vi.fn()}
        onAddPage={vi.fn()}
        onOpenPage={vi.fn()}
        onOpenLive={vi.fn()}
        navigateTo={vi.fn()}
        kiosks={[]}
        displays={[]}
        autoProfileId="s1"
        onClose={vi.fn()}
      />
    </ToastProvider>,
  );
  return { onPerformance };
}

describe("ScreenDetail", () => {
  it("shows the frame-rate cap and Animations, and keeps the other performance rows and Programs closed under Advanced", () => {
    mount();
    expect(screen.getByText("Frame-rate cap")).toBeTruthy();
    expect(screen.queryByRole("switch", { name: "Ring glides" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Programs" })).toBeNull();
    const advanced = screen.getByRole("button", { name: "Advanced" });
    expect(advanced.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(advanced);
    expect(screen.getByRole("switch", { name: "Ring glides" })).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Pixel shift" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Programs" })).toBeTruthy();
  });

  it("has Rotate pages in Pages, no Rotation group, and Grid folded closed into Size and fit", () => {
    mount();
    expect(screen.queryByRole("heading", { name: "Rotation" })).toBeNull();
    const pages = document.querySelector('[data-nav-section="pages"]')!;
    expect(pages.contains(screen.getByRole("switch", { name: "Rotate pages" }))).toBe(true);
    const size = document.querySelector('[data-nav-section="size"]')!;
    const grid = screen.getByRole("button", { name: "Grid" });
    expect(size.contains(grid)).toBe(true);
    expect(grid.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("button", { name: "More columns" })).toBeNull();
  });

  it("opens the closed group that holds a jump target before it focuses it", async () => {
    mount();
    const root = document.body;
    expect(focusNavTarget(root, { view: "screens", section: "auto-switch" })).toBe(false);
    await waitFor(() => expect(focusNavTarget(root, { view: "screens", section: "auto-switch" })).toBe(true));
    expect(document.querySelector('[data-nav-section="auto-switch"]')!.contains(document.activeElement)).toBe(true);

    expect(focusNavTarget(root, { view: "screens", section: "grid" })).toBe(false);
    await waitFor(() => expect(screen.getByRole("button", { name: "More columns" })).toBeTruthy());
    expect(focusNavTarget(root, { view: "screens", section: "performance", control: "fps" })).toBe(true);
  });
});

describe("ShownOn", () => {
  it("puts the display name in a Copy kiosk link popover, and copies a link with it", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(
      <ToastProvider>
        <ShownOn screenId="s1" isDefault={false} isBestFit={false} kiosks={[]} onChangeDefault={vi.fn()} displays={[]} />
      </ToastProvider>,
    );
    expect(screen.queryByRole("textbox", { name: "Display name (optional)" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Copy kiosk link" }));
    fireEvent.change(await screen.findByRole("textbox", { name: "Display name (optional)" }), { target: { value: "hall" } });
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(String((writeText.mock.calls[0] as unknown[])[0])).toContain("display=hall");
  });
});
