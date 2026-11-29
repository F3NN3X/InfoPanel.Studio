// @vitest-environment happy-dom
// Theme's preview line (declutter D5c): "N widgets set their own look · Make it follow" with the tags toggled from the same
// line, the zoom as a small control in the preview's corner, and "Click a widget…" as a tip.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultConfig, type DashboardConfig, type MonitorProfile } from "@/lib/layout";
import type { ThemeAt } from "@/components/studio/theme-cards";
import { differencesOf } from "@/components/studio/theme-differences";
import { exceptionsOf } from "@/components/studio/theme-exceptions";
import { ThemePreview } from "@/components/studio/theme-preview";

// The page draws real widgets; the line under it is what is tested here.
vi.mock("@/components/studio/profile-page", () => ({ ProfilePage: () => null }));

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const AT: ThemeAt = { level: "screen", profileId: "desk" };

/** Screen "Desk" with `own` widgets that set their own accent, and one that follows. */
function setup(own: number): DashboardConfig {
  const c = defaultConfig();
  const base = { module: "CpuMonitor", colStart: 1, rowStart: 1, colSpan: 3, rowSpan: 2, visible: true };
  const desk: MonitorProfile = {
    ...c.profiles[0],
    id: "desk",
    name: "Desk",
    pages: [
      {
        id: "main",
        name: "Main",
        placements: [
          ...Array.from({ length: own }, (_, i) => ({ ...base, id: `own${i}`, settings: { accent: "#ff0000" }, follow: { colors: false } })),
          { ...base, id: "plain" },
        ],
      },
    ],
  };
  return { ...c, profiles: [desk] };
}

function mount(own: number, over: Partial<ComponentProps<typeof ThemePreview>> = {}) {
  const config = setup(own);
  const profile = config.profiles[0];
  return render(
    <ThemePreview
      config={config}
      at={AT}
      profile={profile}
      page={profile.pages[0]}
      onPage={() => {}}
      levelName="Desk"
      differences={differencesOf(exceptionsOf(config, AT))}
      lite={false}
      onLite={() => {}}
      onFollow={() => {}}
      onOpenInEdit={() => {}}
      {...over}
    />
  );
}

describe("the preview line", () => {
  it("counts the widgets that set their own look, and Make it follow hands them over", () => {
    const onFollow = vi.fn();
    mount(1, { onFollow });
    expect(screen.getByText("1 widget sets its own look")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Make it follow" }));
    expect(onFollow).toHaveBeenCalledTimes(1);
    expect(onFollow.mock.calls[0][0]).toHaveLength(1);
  });

  it("says 'widgets set their own look' for several, and shows no line when everything follows", () => {
    const { unmount } = mount(2);
    expect(screen.getByText("2 widgets set their own look")).toBeTruthy();
    unmount();
    mount(0);
    expect(screen.queryByText(/their own look|its own look/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Make it follow" })).toBeNull();
  });

  it("the tags are toggled from the same line", () => {
    mount(1);
    const toggle = screen.getByRole("button", { name: "hide tags" });
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "show tags" }).getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByText("1 widget sets its own look")).toBeTruthy();
  });

  it("'Click a widget to see what it changes' is a tip you can dismiss", () => {
    mount(0);
    expect(screen.getByTestId("context-tip").textContent).toContain("Click a widget to see what it changes.");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss tip" }));
    expect(screen.queryByTestId("context-tip")).toBeNull();
    expect(localStorage.getItem("studio.themeTipDismissed")).not.toBeNull();
  });
});

describe("the zoom corner", () => {
  it("holds out, the value (real size), in, and Fit in one small group", () => {
    mount(0);
    const zoom = screen.getByRole("group", { name: "Preview zoom" });
    expect(zoom.querySelectorAll("button")).toHaveLength(4);
    expect(screen.getByRole("button", { name: "Zoom out" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Fit" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /%$/ }).getAttribute("title")).toBe("The screen at its real size");
    // the header row keeps the pages and Full / Lite, not the zoom
    expect(screen.getByRole("group", { name: "Page to preview" }).closest("section")?.contains(zoom)).toBe(true);
    expect(screen.getByRole("group", { name: "Page to preview" }).parentElement?.contains(zoom)).toBe(false);
    expect(screen.getByRole("radiogroup", { name: "Show as" })).toBeTruthy();
  });
});
