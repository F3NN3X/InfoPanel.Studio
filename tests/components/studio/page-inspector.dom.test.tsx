// @vitest-environment happy-dom
// The page inspector after declutter D3: the screen's size is read-only with a link to Screen settings, one Look card holds
// the theme, the count of sections the page sets itself, Edit in Theme and Reset page (one undo step that makes the page follow
// the screen again, its values staying stored), and Duplicate / Delete page are in the header's ⋯.
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PageInspector, customSections, resetPageLook } from "@/components/studio/page-inspector";
import { useConfigHistory } from "@/hooks/use-config-history";
import type { DashboardConfig, MonitorProfile } from "@/lib/layout";
import { THEME_PRESETS } from "@/lib/theme";

afterEach(cleanup);

const own = { follow: { skin: false, palette: false, type: false }, values: { accent: "#f00" } };
const profile = {
  id: "s1", name: "Desk", width: 1024, height: 600, cols: 4, rows: 3, fit: "fill",
  pages: [
    { id: "pg", name: "Main", placements: [], widgetTheme: own },
    { id: "two", name: "Two", placements: [] },
  ],
} as unknown as MonitorProfile;
const config = { version: 20, activeProfile: "s1", profiles: [profile], theme: THEME_PRESETS[0].tokens } as unknown as DashboardConfig;

function mount(over: Partial<{ page: MonitorProfile["pages"][number]; profile: MonitorProfile }> = {}) {
  const on = { onDuplicate: vi.fn(), onDelete: vi.fn(), navigateTo: vi.fn(), setConfig: vi.fn() };
  const p = over.profile ?? profile;
  render(
    <PageInspector
      profile={p}
      page={over.page ?? p.pages[0]}
      inherit={{ config, setConfig: on.setConfig, navigateTo: on.navigateTo }}
      onRename={vi.fn()}
      onIcon={vi.fn()}
      onDuplicate={on.onDuplicate}
      onDelete={on.onDelete}
      onShowOnKiosks={vi.fn()}
      onSnapItems={vi.fn()}
      onGrid={vi.fn()}
      onGap={vi.fn()}
    />,
  );
  return on;
}

describe("PageInspector", () => {
  it("shows the screen's size read-only with a link to Screen settings; Columns × rows and Gap stay editable", () => {
    const on = mount();
    expect(screen.getByTestId("page-size").textContent).toBe("1024 × 600");
    expect(screen.queryByRole("combobox", { name: "Size" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Screen settings/ }));
    expect(on.navigateTo).toHaveBeenCalledWith({ view: "screens", profileId: "s1" });
    expect(screen.getByRole("textbox", { name: "Columns" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Gap" })).toBeTruthy();
  });

  it("is one Look card: the count of sections set on this page, and Edit in Theme opens Theme at page scope", () => {
    const on = mount();
    expect(screen.getByTestId("page-look-count").textContent).toBe("3 sections set on this page");
    fireEvent.click(screen.getByRole("button", { name: "Edit in Theme ↗" }));
    expect(on.navigateTo).toHaveBeenCalledWith({ view: "theme", themeScope: { kind: "page", pageId: "pg" }, profileId: "s1" });
    cleanup();
    mount({ page: profile.pages[1] });
    expect(screen.getByTestId("page-look-count").textContent).toBe("Follows Desk completely");
    expect(screen.getByRole("button", { name: "Reset page" }).hasAttribute("disabled")).toBe(true);
  });

  it("counts a single section in the singular", () => {
    mount({ page: { ...profile.pages[0], widgetTheme: { follow: { type: false } } } as MonitorProfile["pages"][number] });
    expect(screen.getByTestId("page-look-count").textContent).toBe("1 section set on this page");
  });

  it("Reset page is one config change and one undo step: the page follows the screen again, its values stay stored", () => {
    const on = mount();
    fireEvent.click(screen.getByRole("button", { name: "Reset page" }));
    expect(on.setConfig).toHaveBeenCalledTimes(1);

    const { result } = renderHook(() => {
      const [cfg, setCfg] = useState(config);
      return { cfg, history: useConfigHistory(cfg, setCfg) };
    });
    const page = () => result.current.cfg.profiles[0].pages[0];
    expect(customSections(page())).toEqual(["skin", "palette", "type"]);
    act(() => result.current.history.set(on.setConfig.mock.calls[0][0]));
    expect(customSections(page())).toEqual([]);
    expect(page().widgetTheme?.values).toEqual(own.values);
    act(() => result.current.history.undo());
    expect(customSections(page())).toEqual(["skin", "palette", "type"]);
    expect(result.current.history.canUndo).toBe(false);
    expect(resetPageLook(config, "s1", "pg", []).profiles[0].pages[0]).toEqual(page());
  });

  it("has Duplicate page and Delete page in the header's menu, Delete off on the only page", async () => {
    const user = userEvent.setup();
    const on = mount();
    expect(screen.queryByRole("button", { name: "Duplicate page" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "More" }));
    await user.click(await screen.findByRole("menuitem", { name: "Duplicate page" }));
    expect(on.onDuplicate).toHaveBeenCalledWith("pg");
    await user.click(screen.getByRole("button", { name: "More" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete page" }));
    expect(on.onDelete).toHaveBeenCalledWith("pg");
    cleanup();
    const one = { ...profile, pages: [profile.pages[0]] } as MonitorProfile;
    mount({ profile: one });
    await user.click(screen.getByRole("button", { name: "More" }));
    expect((await screen.findByRole("menuitem", { name: "Delete page" })).getAttribute("aria-disabled")).toBe("true");
  });
});
