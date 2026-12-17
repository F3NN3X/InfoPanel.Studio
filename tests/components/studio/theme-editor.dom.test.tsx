// @vitest-environment happy-dom
// Theme's page (declutter D5a/b): Customise is the page and Browse a view its header button opens, with Back to Customise to
// return; Basics is always there and Advanced holds a row per group (Burn-in care among them); the importer mounts with the
// first Browse or Import, so Import a pack works from Customise.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultConfig } from "@/lib/layout";
import { ThemeEditor } from "@/components/studio/theme-editor";

// The preview, the cards and the thumbnails draw real widgets; the page's own controls are what is tested here.
vi.mock("@/components/studio/theme-preview", () => ({ ThemePreview: () => <div data-testid="preview" /> }));
vi.mock("@/components/studio/theme-strip", () => ({ ThemeStrip: () => null }));
vi.mock("@/components/studio/look-thumb", () => ({ LookThumb: () => null, useStablePreset: (p: unknown) => p }));
vi.mock("@/components/studio/theme-browse", () => ({
  ThemeBrowse: (p: { onCustomise: () => void; onRemovePackage: (id: string, name: string) => void }) => (
    <div data-testid="browse">
      <button type="button" onClick={() => p.onRemovePackage("theme.example.midnight", "Midnight")}>
        Remove Midnight
      </button>
      <button type="button" onClick={p.onCustomise}>
        Customise the applied theme
      </button>
    </div>
  ),
}));
const pick = vi.fn();
vi.mock("@/components/studio/user-packs", async () => {
  const { useImperativeHandle } = await import("react");
  return {
    default: ({ ref }: { ref: React.Ref<{ pick: (w: string) => void }> }) => {
      useImperativeHandle(ref, () => ({ pick }));
      return <section aria-label="Import a pack" data-user-packs />;
    },
  };
});
const imported = { packs: [] as { id: string; package: string }[], off: false, refresh: vi.fn(async () => {}) };
vi.mock("@/components/studio/use-imported-packs", () => ({ useImportedPacks: () => imported }));
vi.mock("@/looks/package-themes", async (actual) => ({
  ...(await actual<object>()),
  packageThemes: () => [{ id: "theme.example.midnight", manifestSha256: "c".repeat(64) }],
  registerPackageThemes: async () => [],
}));
vi.mock("@/hooks/use-favourite-themes", () => ({ useFavouriteThemes: () => ({ ids: [], toggle: () => {} }) }));

afterEach(() => {
  cleanup();
  document.body.style.pointerEvents = "";
});

const presets = {
  presets: [],
  apply: () => {},
  applyLook: () => {},
  applyToScreens: () => {},
  reset: () => {},
  save: () => {},
  update: () => {},
  rename: () => {},
  duplicate: () => {},
  saveCopy: () => {},
  remove: () => {},
};

function mount() {
  const config = defaultConfig();
  const profile = config.profiles[0];
  return render(
    <ThemeEditor
      config={config}
      scope={{ kind: "profile" }}
      profileId={profile.id}
      pageId={profile.pages[0].id}
      onPick={() => {}}
      setConfig={() => {}}
      navigateTo={() => {}}
      presets={presets}
      onUndo={() => {}}
      onOpenZone={() => {}}
    />
  );
}

describe("the Theme page", () => {
  it("removes the theme package its card shows, and reads the themes again when the server refuses", async () => {
    const deletes: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method !== "DELETE") return new Response("[]");
        deletes.push(url);
        return new Response(JSON.stringify({ error: "it changed since it was listed", code: "package_changed" }), { status: 409 });
      })
    );
    try {
      imported.packs = [{ id: "theme.example.midnight", package: "folder" }];
      mount();
      await userEvent.click(await screen.findByRole("button", { name: /^Browse themes/ }));
      await userEvent.click(await screen.findByRole("button", { name: "Remove Midnight" }));
      expect(await screen.findByText("it changed since it was listed")).toBeTruthy();
      expect(deletes).toEqual([`/api/packages/theme.example.midnight?origin=unpacked&manifestSha256=${"c".repeat(64)}`]);
      await waitFor(() => expect(imported.refresh).toHaveBeenCalled());
    } finally {
      imported.packs = [];
      vi.unstubAllGlobals();
    }
  });

  it("opens on Customise, with no tab pair: a Browse themes button with the count, and the menu", async () => {
    mount();
    await act(async () => {});
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.getByRole("button", { name: /^Browse themes \d+$/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Theme actions" })).toBeTruthy();
    expect(screen.getByTestId("preview")).toBeTruthy();
    expect(screen.queryByTestId("browse")).toBeNull();
  });

  it("Browse themes opens Browse, Back to Customise returns, and the theme card's Change opens it too", async () => {
    mount();
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: /^Browse themes/ }));
    expect(screen.getByTestId("browse")).toBeTruthy();
    expect(screen.queryByTestId("preview")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Browse themes/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back to Customise" }));
    expect(screen.getByTestId("preview")).toBeTruthy();
    expect(screen.queryByTestId("browse")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(screen.getByTestId("browse")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Customise the applied theme" }));
    expect(screen.getByTestId("preview")).toBeTruthy();
  });

  it("the importer waits for the first Browse or Import, and Import a pack from Customise reaches it", async () => {
    mount();
    await act(async () => {});
    expect(screen.queryByRole("region", { name: "Import a pack" })).toBeNull();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Theme actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Import a pack" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Import a folder" }));
    expect(await screen.findByRole("region", { name: "Import a pack" }, { timeout: 5000 })).toBeTruthy();
    // the click waits (a frame at a time) for the lazy importer to mount
    await waitFor(() => expect(pick).toHaveBeenCalledWith("folder"), { timeout: 5000 });
    // it stays on Customise: the report belongs to the editor, not to Browse
    expect(screen.getByTestId("preview")).toBeTruthy();
  });

  it("Basics is always there, Advanced has a row per group with Burn-in care after Motion, and the page's Font and Background rows", async () => {
    mount();
    await act(async () => {});
    const basics = screen.getByRole("region", { name: "Basics" });
    for (const label of ["Accent", "Mode", "Cards", "Corners", "Density", "Font", "Background"]) expect(basics.querySelector(`[role="group"][aria-label="${label}"]`), label).not.toBeNull();
    expect(screen.queryByRole("region", { name: "Quick changes" })).toBeNull();
    expect(screen.getByText("Advanced")).toBeTruthy();
    const rows = [...document.querySelectorAll("aside[aria-label='Theme'] section[data-nav-section]")].map((s) => s.getAttribute("data-nav-section"));
    expect(rows.slice(rows.indexOf("colors"))).toEqual(["colors", "type", "spacing", "surface", "format", "thresholds", "motion", "burnin", "css"]);
    expect(document.querySelector('[data-nav-section="parts"]')).toBeNull();
  });
});
