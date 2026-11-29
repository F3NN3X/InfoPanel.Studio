// @vitest-environment happy-dom
// The status bar keeps the save state (a phone's) and no editor hints; the breadcrumb's dropdown carries Screen settings….
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ScreenSwitcher } from "@/components/studio/screen-switcher";
import { StatusBar } from "@/components/studio/status-bar";
import type { MonitorProfile } from "@/lib/layout";

const bar = {
  dataApi: { state: "connected" as const, base: "http://localhost:3922" },
  server: { kind: "browser" as const, host: "localhost" },
  kiosks: 1,
  restartNeeded: false,
  save: "saved" as const,
  onNavigate: vi.fn(),
};

describe("the status bar", () => {
  it("says the save state, and nothing of the kiosks or the canvas's gestures (the page bar, All pages and the tips have those)", () => {
    render(<StatusBar {...bar} sidebar save="unsaved" />);
    expect(screen.getByRole("status").textContent).toBe("Unsaved changes");
    expect(screen.queryByText(/Kiosks show/)).toBeNull();
    expect(screen.queryByText(/Click to select/)).toBeNull();
    expect(screen.queryByTestId("snap-label")).toBeNull();
  });

  it("keeps the Data API and the server when no sidebar carries them", () => {
    render(<StatusBar {...bar} />);
    expect(screen.getByRole("button", { name: /Data API · connected/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Served by localhost/ })).toBeTruthy();
  });
});

describe("the breadcrumb dropdown", () => {
  const profile = { id: "p1", name: "Desk", width: 800, height: 480, pages: [{ id: "pg", name: "Page 1", placements: [] }] } as unknown as MonitorProfile;

  it("opens Screen settings…", () => {
    const onScreenSettings = vi.fn();
    render(<ScreenSwitcher profiles={[profile]} profile={profile} pageId="pg" onSelect={vi.fn()} onManage={vi.fn()} onScreenSettings={onScreenSettings} />);
    fireEvent.click(screen.getByTitle("Switch screen or page"));
    fireEvent.click(screen.getByRole("button", { name: "Screen settings…" }));
    expect(onScreenSettings).toHaveBeenCalledTimes(1);
  });
});
