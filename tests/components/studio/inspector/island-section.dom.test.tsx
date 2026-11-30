// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ openSettings: vi.fn(async () => {}) }));
vi.mock("@/lib/desktop", async (original) => ({ ...(await original<typeof import("@/lib/desktop")>()), openSettings: mocks.openSettings }));

import { IslandSection } from "@/components/studio/inspector/island-section";
import { ISLAND_DEFAULTS } from "@/lib/island/config";

afterEach(cleanup);

describe("IslandSection, connections note", () => {
  it("points to Settings › Connections and opens it", () => {
    const island = { ...ISLAND_DEFAULTS, enabled: true, notices: { ...ISLAND_DEFAULTS.notices, onAir: true } };
    render(
      <IslandSection
        island={island}
        onChange={vi.fn()}
        onLook={vi.fn()}
        onOpenExplorer={vi.fn()}
        links={{ font: null, clock: null }}
        lead={null}
        aside={null}
      />
    );
    expect(screen.getByText(/Connections are in Settings › Connections/)).toBeTruthy();
    fireEvent.click(screen.getByText("Open"));
    expect(mocks.openSettings).toHaveBeenCalledWith("connections");
  });
});

describe("IslandSection, edge", () => {
  const render_ = (edge: "top" | "bottom" | undefined, onChange = vi.fn()) => {
    render(
      <IslandSection
        island={{ ...ISLAND_DEFAULTS, enabled: true, ...(edge ? { edge } : {}) }}
        onChange={onChange}
        onLook={vi.fn()}
        onOpenExplorer={vi.fn()}
        links={{ font: null, clock: null }}
        lead={null}
        aside={null}
      />
    );
    return onChange;
  };

  it("sets the edge, and Auto clears it", () => {
    const onChange = render_("bottom");
    fireEvent.click(screen.getByRole("radio", { name: "Top" }));
    expect(onChange).toHaveBeenLastCalledWith({ edge: "top" });
    fireEvent.click(screen.getByRole("radio", { name: "Auto" }));
    expect(onChange).toHaveBeenLastCalledWith({ edge: undefined });
  });
});

describe("IslandSection, groups", () => {
  const mount = (over: Partial<typeof ISLAND_DEFAULTS> = {}) =>
    render(
      <IslandSection
        island={{ ...ISLAND_DEFAULTS, enabled: true, ...over }}
        onChange={vi.fn()}
        onLook={vi.fn()}
        onOpenExplorer={vi.fn()}
        links={{ font: <span>Font link</span>, clock: <span>Clock link</span> }}
        lead={null}
        aside={null}
      />
    );

  it("lists Layout, When idle, Notices, Look and Alerts on the island, and calls the look group Look", () => {
    mount();
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Layout", "When idle", "Notices", "Look", "Alerts on the island"]);
    expect(screen.getByText("Font link")).toBeTruthy();
    expect(screen.getByText("Clock link")).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "Animation" })).toBeTruthy();
  });

  it("keeps Scale, Offset, Rotate every, Opacity, Weight and Collapse alerts after behind a closed Advanced", () => {
    mount({ idle: "time-date" });
    const advanced = screen.getByRole("button", { name: /^Advanced/ });
    expect(advanced.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Scale")).toBeNull();
    fireEvent.click(advanced);
    for (const label of ["Scale", "Offset from edge", "Rotate every", "Opacity", "Weight", "Collapse alerts after"]) expect(screen.getByText(label)).toBeTruthy();
  });
});
