// @vitest-environment happy-dom
// The sidebar after the redesign's Phase 1: Screens and Edit (Q1), then the other views under their new
// names; the old InfoPanel view is a route alias that lands on Screens' InfoPanel filter, or opens a named profile in Edit.
import { act, render, renderHook, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/toast-provider";
import StudioSidebar from "@/components/studio/sidebar/studio-sidebar";
import { PhoneTabBar } from "@/components/studio/phone-tab-bar";
import { useStudioUi } from "@/components/studio/use-studio-ui";
import { studioHelpTarget } from "@/help/context";
import type { DashboardConfig, MonitorProfile, ProfileView } from "@/lib/layout";
import { sidebarStatus } from "./sidebar/status";

const profile = { id: "p1", name: "Desk", width: 800, height: 480, cols: 2, rows: 1, fit: "fill", pages: [{ id: "pg", name: "Page 1", placements: [] }], pageId: "pg", placements: [] } as unknown as ProfileView;
const config = { profiles: [profile] } as unknown as DashboardConfig;
const wrapper = ({ children }: { children: ReactNode }) => <ToastProvider>{children}</ToastProvider>;
const useUi = () => useStudioUi(config, profile, async () => true, 1600);

describe("the sidebar", () => {
  it("lists Screens and Edit, then the other views, with no InfoPanel item", () => {
    render(
      <StudioSidebar
        active="design"
        onSelect={vi.fn()}
        screenName="Desk"
        alerts={0}
        windowWidth={1600}
        status={sidebarStatus()}
        config={config}
        onAddress={vi.fn()}
        onNavigate={vi.fn()}
        liveOpen={false}
        onLiveOpenChange={vi.fn()}
        dataApiOpen={false}
        onDataApiOpenChange={vi.fn()}
        live={{ profiles: [], screen: profile as unknown as MonitorProfile, control: null, kiosks: [], onOpenKioskView: vi.fn() }}
        onHelp={vi.fn()}
        onShortcuts={vi.fn()}
        onPalette={vi.fn()}
      />,
    );
    const nav = within(screen.getByRole("navigation", { name: "Studio views" }));
    expect(nav.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Screens", "Edit Desk", "Theme", "Library", "Widgets", "Marketplace", "Alerts & Island", "Data sources"]);
  });

  it("has Edit on the phone's bar too", () => {
    render(<PhoneTabBar active="design" onSelect={vi.fn()} onHelp={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "InfoPanel" })).toBeNull();
  });
});

describe("the gauges route alias", () => {
  beforeEach(() => localStorage.clear());

  it("opens Widgets on its Gauges tab, from a link, the palette's target or setMode", () => {
    const { result } = renderHook(useUi, { wrapper });
    act(() => result.current.navigateTo({ view: "gauges" }));
    expect(result.current.mode).toBe("widgets");
    expect(result.current.widgetsTab).toBe("gauges");
    act(() => result.current.setMode("design"));
    act(() => result.current.navigateTo({ view: "widgets", tab: "widgets" }));
    expect(result.current.widgetsTab).toBe("widgets");
    act(() => result.current.setMode("gauges"));
    expect(result.current.mode).toBe("widgets");
    expect(result.current.widgetsTab).toBe("gauges");
  });

  it("shows the tab last used when Widgets is picked in the rail, and keeps it across a reload", () => {
    const first = renderHook(useUi, { wrapper });
    act(() => first.result.current.navigateTo({ view: "gauges" }));
    act(() => first.result.current.setMode("design"));
    act(() => first.result.current.onRail("widgets"));
    expect(first.result.current.mode).toBe("widgets");
    expect(first.result.current.widgetsTab).toBe("gauges");
    first.unmount();
    expect(renderHook(useUi, { wrapper }).result.current.widgetsTab).toBe("gauges");
  });

  it("carries an action for the page, a new request each time", () => {
    const { result } = renderHook(useUi, { wrapper });
    act(() => result.current.navigateTo({ view: "gauges", widgetsAction: "where" }));
    expect(result.current.widgetsRequest).toMatchObject({ action: "where", seq: 1 });
    act(() => result.current.navigateTo({ view: "gauges", widgetsAction: "where" }));
    expect(result.current.widgetsRequest?.seq).toBe(2);
    act(() => result.current.clearWidgetsRequest());
    expect(result.current.widgetsRequest).toBeUndefined();
  });

  it("opens Help's Gauges article for the view alias", () => {
    expect(studioHelpTarget({ dialog: null, view: "gauges", zone: null })).toEqual({ article: "gauges" });
  });
});

describe("the infopanel route alias", () => {
  it("opens Screens on the InfoPanel filter when no profile is named, from a link or the old rail item", () => {
    const { result } = renderHook(useUi, { wrapper });
    act(() => result.current.navigateTo({ view: "infopanel" }));
    expect(result.current.mode).toBe("screens");
    expect(result.current.screensFilter).toMatchObject({ filter: "infopanel", seq: 1 });
    act(() => result.current.setMode("design"));
    act(() => result.current.onRail("infopanel"));
    expect(result.current.mode).toBe("screens");
    expect(result.current.screensFilter?.seq).toBe(2);
    expect(result.current.editRequest).toBeUndefined();
  });

  it("opens Edit on a named profile", () => {
    const { result } = renderHook(useUi, { wrapper });
    act(() => result.current.navigateTo({ view: "infopanel", profileId: "p1" }));
    expect(result.current.mode).toBe("design");
    expect(result.current.editRequest).toMatchObject({ id: "p1", seq: 1 });
    expect(result.current.screensFilter).toBeUndefined();
  });

  it("keeps Help's InfoPanel editor article for Edit with a canvas open", () => {
    expect(studioHelpTarget({ dialog: null, view: "infopanel", zone: null })).toEqual({ article: "infopanel-editor" });
    expect(studioHelpTarget({ dialog: null, view: "design", zone: null })).toEqual({ article: "studio" });
  });
});

describe("the marketplace route", () => {
  beforeEach(() => localStorage.clear());

  it("opens the Marketplace from a link or the rail", () => {
    const { result } = renderHook(useUi, { wrapper });
    act(() => result.current.navigateTo({ view: "marketplace" }));
    expect(result.current.mode).toBe("marketplace");
    expect(result.current.showMarketplace).toBe(true);
    act(() => result.current.onRail("library"));
    expect(result.current.showMarketplace).toBe(false);
    act(() => result.current.onRail("marketplace"));
    expect(result.current.mode).toBe("marketplace");
  });
});
