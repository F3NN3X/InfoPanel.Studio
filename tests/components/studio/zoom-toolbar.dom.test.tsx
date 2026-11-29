// @vitest-environment happy-dom
// The canvas zoom bar: Zoom to selection is off until a widget is selected; the value fits, snap toggles, Live / Frozen has its menu.
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { liveFrozenLabel, ZoomToolbar } from "@/components/studio/zoom-toolbar";
import type { PreviewDataState } from "@/hooks/use-preview-data";
import type { ProfileView } from "@/lib/layout";

const profile = { id: "p1", name: "Desk", width: 800, height: 480, cols: 12, rows: 8 } as unknown as ProfileView;
const bar = { zoom: 1, fitting: true, showRulers: false, onToggleRulers: vi.fn(), onZoomStep: vi.fn(), onFit: vi.fn(), profile, onOpenProfile: vi.fn() };

describe("Zoom to selection", () => {
  it("is disabled with nothing selected", () => {
    const onZoomSelection = vi.fn();
    render(<ZoomToolbar {...bar} onZoomSelection={onZoomSelection} />);
    fireEvent.click(screen.getByRole("button", { name: "View options" }));
    const item = screen.getByRole("menuitem", { name: /Zoom to selection/ });
    expect(item.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(item);
    expect(onZoomSelection).not.toHaveBeenCalled();
  });

  it("zooms once a widget is selected", () => {
    const onZoomSelection = vi.fn();
    render(<ZoomToolbar {...bar} onZoomSelection={onZoomSelection} hasSelection />);
    fireEvent.click(screen.getByRole("button", { name: "View options" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Zoom to selection/ }));
    expect(onZoomSelection).toHaveBeenCalledTimes(1);
  });
});

const preview = (over: Partial<PreviewDataState> = {}): PreviewDataState => ({
  mode: "frozen",
  frozen: false,
  snapshot: { values: {}, takenAt: null, status: "idle" },
  refresh: vi.fn(),
  setSession: vi.fn(),
  session: null,
  ...over,
});

describe("the Live / Frozen button", () => {
  it("says Live data and offers to freeze for this session", () => {
    const p = preview();
    render(<ZoomToolbar {...bar} preview={p} />);
    const button = screen.getByRole("button", { name: /Live data/ });
    fireEvent.click(button);
    expect(screen.queryByRole("menuitem", { name: /Go live/ })).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: /Freeze for this session/ }));
    expect(p.setSession).toHaveBeenCalledWith("frozen");
  });

  it("says Frozen with the time of the snapshot, and Go live for this session is in its menu", () => {
    const takenAt = new Date(2026, 0, 1, 13, 46).getTime();
    const p = preview({ frozen: true, snapshot: { values: {}, takenAt, status: "ready" } });
    render(<ZoomToolbar {...bar} preview={p} />);
    expect(liveFrozenLabel(p)).toMatch(/^Frozen · \d/);
    fireEvent.click(screen.getByRole("button", { name: /^Frozen · \d/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Refresh the snapshot/ }));
    expect(p.refresh).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /^Frozen · \d/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Go live for this session/ }));
    expect(p.setSession).toHaveBeenCalledWith("live");
  });

  it("names a snapshot being taken and one that came back empty", () => {
    expect(liveFrozenLabel(preview({ frozen: true, snapshot: { values: {}, takenAt: null, status: "loading" } }))).toBe("Freezing…");
    expect(liveFrozenLabel(preview({ frozen: true, snapshot: { values: {}, takenAt: 1, status: "empty" } }))).toBe("Frozen · No data yet");
  });

  it("is absent where there is no Design preview data", () => {
    render(<ZoomToolbar {...bar} />);
    expect(screen.queryByRole("button", { name: /Live data|Frozen/ })).toBeNull();
  });
});

describe("the snap toggle", () => {
  it("shows the page's setting, says Alt places freely, and flips it", () => {
    const onToggle = vi.fn();
    const { rerender } = render(<ZoomToolbar {...bar} snap={{ on: true, onToggle }} />);
    const button = screen.getByRole("button", { name: "Snap to grid" });
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(button.getAttribute("title")).toMatch(/hold Alt to place freely/);
    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);
    rerender(<ZoomToolbar {...bar} snap={{ on: false, onToggle }} />);
    expect(screen.getByRole("button", { name: "Snap to grid" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("is absent where the page has no such setting", () => {
    render(<ZoomToolbar {...bar} />);
    expect(screen.queryByRole("button", { name: "Snap to grid" })).toBeNull();
  });
});

describe("the zoom value", () => {
  it("fits the page when clicked, pressed while the page stays fitted", () => {
    const onFit = vi.fn();
    const { rerender } = render(<ZoomToolbar {...bar} zoom={0.72} onFit={onFit} fitting />);
    const value = screen.getByRole("button", { name: /Fit to the canvas, zoom 72%/ });
    expect(value.textContent).toBe("72%");
    expect(value.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(value);
    expect(onFit).toHaveBeenCalledTimes(1);
    rerender(<ZoomToolbar {...bar} zoom={1} onFit={onFit} fitting={false} />);
    expect(screen.getByRole("button", { name: /Fit to the canvas/ }).getAttribute("aria-pressed")).toBe("false");
  });

  it("has no Add widget button (the Layers header and Ctrl K have it)", () => {
    render(<ZoomToolbar {...bar} />);
    expect(screen.queryByRole("button", { name: /Add widget/ })).toBeNull();
  });
});
