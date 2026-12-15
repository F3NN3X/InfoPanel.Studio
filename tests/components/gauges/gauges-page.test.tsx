// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { closeSession } from "@/lib/gauge-studio/session";
import { DEFAULT_THEME } from "@/lib/theme";
import type { StudioBridge } from "@/components/library/library-actions";
import { STARTERS } from "@/lib/infopanel/gauges/presets";
import { CUSTOM_GAUGE_ID, withGaugeName, type GaugeSource } from "@/lib/gauge-studio/model";
import type { DashboardConfig, Placement } from "@/lib/layout";
import { tableOf } from "@/lib/infopanel/assets/assets";
import { toStored } from "@/lib/infopanel/import/stored";
import { parseProfileXml } from "@/lib/infopanel/parse";
import GaugesPage from "@/components/gauges/gauges-page";
import { ToastProvider } from "@/components/ui/toast-provider";
import { DeletedFilesError } from "@/lib/library";

// Only the network edge is replaced: the library list and the item write behind "Save to library".
const saved = vi.hoisted(() => ({
  id: "g1",
  kind: "gauge",
  name: "Saved ring",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  files: [],
  meta: {},
  copies: [],
  data: { vector: undefined as unknown, frames: undefined as unknown, min: 0, max: 100, animationSpeed: 0 },
}));
const library = vi.hoisted(() => ({
  listLibrary: vi.fn(async () => [saved]),
  createLibraryItem: vi.fn(async (body: { name: string }) => ({ id: "new1", kind: "gauge", name: body.name, files: [], copies: [] })),
  getLibraryItem: vi.fn(async (id: string) => ({ ...saved, id })),
  updateLibraryItem: vi.fn(async (id: string, patch: { name?: string }) => ({ id, kind: "gauge", name: patch.name ?? "x", files: [], copies: [] })),
  deleteLibraryItem: vi.fn(async () => {}),
}));
vi.mock("@/lib/library", async (importOriginal) => ({ ...(await importOriginal<object>()), ...library }));

const bridge = {
  config: { profiles: [], panelPresets: [], stylePresets: [] },
  profile: { id: "p", name: "Main", placements: [] },
  profileId: "p",
  setConfig: vi.fn(),
  updateProfile: vi.fn(),
  selection: [],
  select: vi.fn(),
  toast: vi.fn(),
  addCopy: vi.fn(),
} as unknown as StudioBridge;

/** The studio clears `initial` once the page took it (`onOpened`); this host does the same, so a taken gauge isn't opened again. */
function Host({ b, initial, onOpened }: { b: StudioBridge; initial: GaugeSource | null; onOpened: () => void }) {
  const [taken, setTaken] = useState<GaugeSource | null>(null);
  return (
    <GaugesPage
      bridge={b}

      theme={DEFAULT_THEME}
      initial={initial === taken ? null : initial}
      onOpened={() => {
        setTaken(initial);
        onOpened();
      }}
      onShowCanvas={vi.fn()}
      onOpenZone={vi.fn()}
      onOpenRule={vi.fn()}
      onOpenSources={vi.fn()}
      chrome={{ widgets: 68, onTab: vi.fn(), onImportWidget: vi.fn() }}
      onRequestHandled={vi.fn()}
    />
  );
}
const pageOf = (b: StudioBridge, initial: GaugeSource | null, onOpened = vi.fn()) => <Host b={b} initial={initial} onOpened={onOpened} />;
const renderPage = (b: StudioBridge = bridge, initial: GaugeSource | null = null) => render(pageOf(b, initial));

const openNewGauge = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole("button", { name: /new gauge/i }));
  return screen.findByRole("textbox", { name: "Gauge name" });
};

/** A part switch the editor lets you flip (the always-on ones are disabled). */
const flippable = () => within(screen.getByRole("navigation", { name: "Parts" })).getAllByRole("switch").filter((s) => !(s as HTMLButtonElement).disabled);

beforeEach(() => {
  saved.data.vector = STARTERS[0].gauge;
  saved.data.frames = undefined;
  closeSession();
  for (const fn of Object.values(library)) fn.mockClear();
});

describe("Gauges page", () => {

  describe("a draft saved as you edit (P-3)", () => {
    const edited = async () => {
      const user = userEvent.setup({ delay: null });
      renderPage();
      await openNewGauge(user);
      await user.click(flippable()[0]);
      return user;
    };
    const draftMade = () => waitFor(() => expect(library.createLibraryItem).toHaveBeenCalledTimes(1), { timeout: 3000 });

    it("saves the first edit to the library as a draft, and leaving never asks", async () => {
      const user = await edited();
      await user.click(screen.getByRole("button", { name: "Back to Gauges" }));
      await waitFor(() => expect(screen.queryByRole("textbox", { name: "Gauge name" })).toBeNull());
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(library.createLibraryItem).toHaveBeenCalledWith(expect.objectContaining({ kind: "gauge", name: "New gauge" }));
    });

    it("keeps one item: the next edit updates the draft instead of making another", async () => {
      const user = await edited();
      await draftMade();
      await user.click(flippable()[1]);
      await user.click(screen.getByRole("button", { name: "Back to Gauges" }));
      await waitFor(() => expect(screen.queryByRole("textbox", { name: "Gauge name" })).toBeNull());
      expect(library.createLibraryItem).toHaveBeenCalledTimes(1);
      expect(library.updateLibraryItem).toHaveBeenCalledWith("new1", expect.objectContaining({ name: "New gauge" }));
    });

    it("makes nothing until something is edited", async () => {
      const user = userEvent.setup({ delay: null });
      renderPage();
      await openNewGauge(user);
      await user.click(screen.getByRole("button", { name: "Back to Gauges" }));
      await waitFor(() => expect(screen.queryByRole("textbox", { name: "Gauge name" })).toBeNull());
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(library.createLibraryItem).not.toHaveBeenCalled();
    });

    it("Discard draft deletes the item and closes the editor", async () => {
      const user = await edited();
      await draftMade();
      await user.click(screen.getByRole("button", { name: "More gauge actions" }));
      await user.click(await screen.findByRole("menuitem", { name: "Discard draft" }));
      await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Discard draft" }));
      await waitFor(() => expect(library.deleteLibraryItem).toHaveBeenCalledWith("new1"));
      await waitFor(() => expect(screen.queryByRole("textbox", { name: "Gauge name" })).toBeNull());
    });

    it("offers Save anyway when Save to library is refused for a file deleted since, and sends it only then", async () => {
      const refused = () => Promise.reject(new DeletedFilesError(1, "token"));
      library.createLibraryItem.mockImplementationOnce(refused).mockImplementationOnce(refused);
      const user = userEvent.setup({ delay: null });
      render(<ToastProvider>{pageOf(bridge, null)}</ToastProvider>);
      await openNewGauge(user);
      await user.click(flippable()[0]);
      // The draft written by itself asks nothing.
      expect(await screen.findByText(/^Draft not saved: a file it uses was deleted/, undefined, { timeout: 3000 })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Save anyway" })).toBeNull();
      await user.click(screen.getByRole("button", { name: "Save to library" }));
      const anyway = await screen.findByRole("button", { name: "Save anyway" });
      expect(screen.getByText(/^Not saved: a file it uses was deleted/)).toBeTruthy();
      expect(library.createLibraryItem.mock.calls.map((c: unknown[]) => c[1])).toEqual([undefined, undefined]);
      await user.click(anyway);
      expect(await screen.findByText("Saved New gauge to your library")).toBeTruthy();
      expect(library.createLibraryItem).toHaveBeenCalledTimes(3);
      expect(library.createLibraryItem).toHaveBeenLastCalledWith(expect.objectContaining({ name: "New gauge" }), "token");
    });

    it("leaving the page mid-write and coming back updates the one draft instead of making another", async () => {
      // The create is still in flight when the page is left and opened again.
      library.createLibraryItem.mockImplementationOnce(async (body: { name: string }) => {
        await new Promise((r) => setTimeout(r, 300));
        return { id: "new1", kind: "gauge", name: body.name, files: [], copies: [] };
      });
      const user = userEvent.setup({ delay: null });
      const view = renderPage();
      await openNewGauge(user);
      await user.click(flippable()[0]);
      view.unmount();
      renderPage();
      await screen.findByRole("textbox", { name: "Gauge name" });
      await waitFor(() => expect(library.updateLibraryItem).toHaveBeenCalledWith("new1", expect.anything()), { timeout: 4000 });
      expect(library.createLibraryItem).toHaveBeenCalledTimes(1);
    });

    it("writes nothing more after Discard in the Unsaved dialog", async () => {
      library.createLibraryItem.mockRejectedValueOnce(new Error("disk full"));
      const user = await edited();
      await user.click(screen.getByRole("button", { name: "Back to Gauges" }));
      await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Discard" }));
      await waitFor(() => expect(screen.queryByRole("textbox", { name: "Gauge name" })).toBeNull());
      await act(async () => {
        await new Promise((r) => setTimeout(r, 200));
      });
      expect(library.createLibraryItem).toHaveBeenCalledTimes(1);
    });

    it("asks as before when the draft could not be written", async () => {
      library.createLibraryItem.mockRejectedValueOnce(new Error("disk full"));
      const user = await edited();
      await user.click(screen.getByRole("button", { name: "Back to Gauges" }));
      const dialog = await screen.findByRole("dialog");
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
      expect(screen.getByRole("textbox", { name: "Gauge name" })).toBeTruthy();
    });
  });

  describe("Add to canvas for an image sequence", () => {
    const profile = parseProfileXml("<Profile><Name>P</Name><Width>800</Width><Height>400</Height></Profile>").profile;
    const canvas = toStored({ name: "Rig", origin: "file", dataApi: null, defaultMode: "infopanel", profile, items: [], fonts: [], assets: tableOf([]), keyOf: () => null });
    const zone = { id: "z1", module: "infopanel", colStart: 1, rowStart: 1, colSpan: 2, rowSpan: 1, visible: true, canvas } as Placement;
    const withZones = (placements: Placement[]) => {
      const config = { profiles: [{ id: "p", pages: [{ id: "pg", placements }] }], panelPresets: [], stylePresets: [] } as unknown as DashboardConfig;
      return { ...bridge, config, profile: { id: "p", name: "Main", pageId: "pg", placements }, setConfig: vi.fn() } as unknown as StudioBridge;
    };
    const openSequence = async (b: StudioBridge) => {
      const user = userEvent.setup({ delay: null });
      saved.data.vector = undefined;
      saved.data.frames = [{ id: `${"a".repeat(64)}.png`, name: "1.png" }, { id: `${"b".repeat(64)}.png`, name: "2.png" }];
      renderPage(b);
      const mine = await screen.findByRole("region", { name: "Your gauges" });
      await user.click(await within(mine).findByRole("button", { name: /Saved ring/ }));
      const details = await screen.findByRole("complementary", { name: "Gauge details" });
      return { user, add: within(details).getByRole("button", { name: "Add to canvas" }) as HTMLButtonElement, details };
    };

    it("lists the page's canvas zones and inserts the sequence into the one picked", async () => {
      const b = withZones([zone]);
      const { user, add, details } = await openSequence(b);
      expect(add.disabled).toBe(false);
      await user.click(add);
      await user.click(within(within(details).getByRole("group", { name: "Canvas zones" })).getByRole("button", { name: "Rig" }));
      await act(async () => {});
      expect(b.setConfig).toHaveBeenCalledTimes(1);
      const next = (b.setConfig as ReturnType<typeof vi.fn>).mock.calls[0][0](b.config) as DashboardConfig;
      const stored = next.profiles[0].pages[0].placements[0].canvas!;
      expect(stored.assets.map((a) => a.name)).toEqual(["1.png", "2.png"]);
    });

  });

  describe("renaming a profile gauge", () => {
    const widget: Placement = { id: "w1", module: CUSTOM_GAUGE_ID, colStart: 1, rowStart: 1, colSpan: 1, rowSpan: 1, visible: true, settings: { label: "CPU" } };
    const config = { profiles: [{ id: "p", name: "Main", pages: [{ id: "pg", placements: [widget] }] }] } as unknown as DashboardConfig;
    const profileBridge = { ...bridge, config, profile: { id: "p", name: "Main", placements: [widget] }, setConfig: vi.fn() } as unknown as StudioBridge;

    it("is editable in the header and writes the widget's label through the config", async () => {
      const user = userEvent.setup({ delay: null });
      renderPage(profileBridge, { kind: "widget", zoneId: "w1" });
      const name = (await screen.findByRole("textbox", { name: "Gauge name" })) as HTMLInputElement;
      expect(name.disabled).toBe(false);
      expect(name.value).toBe("CPU");
      await user.type(name, "!");
      const update = vi.mocked(profileBridge.setConfig).mock.calls.at(-1)![0] as (c: DashboardConfig) => DashboardConfig;
      expect(update(config).profiles[0].pages[0].placements[0].settings?.label).toBe("CPU!");
      expect(withGaugeName(config, { kind: "preset", index: 0 }, "x")).toBeNull();
    });

  });

  describe("Save anyway, for a library gauge whose files were deleted since", () => {
    const refuse = () => library.updateLibraryItem.mockImplementationOnce(() => Promise.reject(new DeletedFilesError(1, "token")));
    const page = (on: boolean) => <ToastProvider>{on && pageOf(bridge, { kind: "library", itemId: "g1" })}</ToastProvider>;
    const open = async () => {
      const user = userEvent.setup({ delay: null });
      const view = render(page(true));
      await screen.findByRole("textbox", { name: "Gauge name" });
      await user.click(flippable()[0]);
      return { user, view };
    };
    const saveButton = () => screen.getByRole("button", { name: "Save to library" });

    it("goes with its editor, whose state it would save", async () => {
      refuse();
      const { user, view } = await open();
      await user.click(saveButton());
      await screen.findByRole("button", { name: "Save anyway" });
      view.rerender(page(false));
      await waitFor(() => expect(screen.queryByText(/^Not saved/)).toBeNull());
    });

    it("isn't offered when the refusal comes after the editor was left", async () => {
      let late = () => {};
      library.updateLibraryItem.mockImplementationOnce(() => new Promise((_, reject) => (late = () => reject(new DeletedFilesError(1, "token")))));
      const { user, view } = await open();
      await user.click(saveButton());
      await waitFor(() => expect(library.updateLibraryItem).toHaveBeenCalledTimes(1));
      view.rerender(page(false));
      await act(async () => late());
      expect(await screen.findByText(/^Not saved: a file it uses was deleted/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Save anyway" })).toBeNull();
    });

    it("finishes what the Unsaved dialog was asked for", async () => {
      refuse();
      const { user } = await open();
      await user.click(screen.getByRole("button", { name: "Back to Gauges" }));
      await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Save to library" }));
      fireEvent.click(await screen.findByText("Save anyway"));
      await waitFor(() => expect(screen.queryByRole("textbox", { name: "Gauge name" })).toBeNull());
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(library.updateLibraryItem.mock.calls.map((c: unknown[]) => c[2])).toEqual([undefined, "token"]);
    });

    it("doesn't leave on a question asked after it was pressed, about a newer edit", async () => {
      refuse();
      const { user } = await open();
      await user.click(saveButton());
      const anyway = await screen.findByRole("button", { name: "Save anyway" });
      let land = () => {};
      library.updateLibraryItem.mockImplementationOnce((id, patch) => new Promise((done) => (land = () => done({ id, kind: "gauge", name: patch.name ?? "x", files: [], copies: [] }))));
      await user.click(anyway);
      await waitFor(() => expect(library.updateLibraryItem).toHaveBeenCalledTimes(2));
      await user.click(flippable()[1]);
      await user.click(screen.getByRole("button", { name: "Back to Gauges" }));
      await screen.findByRole("dialog");
      await act(async () => land());
      expect(await screen.findByText(/^Saved Saved ring/)).toBeTruthy();
      expect(screen.getByRole("dialog")).toBeTruthy();
      expect(document.querySelector('input[aria-label="Gauge name"]')).not.toBeNull();
    });
  });

  describe("an image sequence edited while it is being saved", () => {
    const setRate = (fps: number) => fireEvent.change(screen.getByRole("slider", { name: "Frames per second" }), { target: { value: String(fps) } });
    const back = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("button", { name: "Back to Gauges" }));
    /** Opens the sequence, sets 10 fps and starts a save that lands when `land` is called. */
    const saving = async () => {
      saved.data.vector = undefined;
      saved.data.frames = [{ id: `${"a".repeat(64)}.png`, name: "1.png" }];
      let land = () => {};
      library.updateLibraryItem.mockImplementationOnce((id, patch) => new Promise((done) => (land = () => done({ id, kind: "gauge", name: patch.name ?? "x", files: [], copies: [] }))));
      const user = userEvent.setup({ delay: null });
      render(<ToastProvider>{pageOf(bridge, { kind: "library", itemId: "g1" })}</ToastProvider>);
      await screen.findByRole("textbox", { name: "Gauge name" });
      setRate(10);
      await user.click(screen.getByRole("button", { name: "Save to library" }));
      await waitFor(() => expect(library.updateLibraryItem).toHaveBeenCalledTimes(1));
      const landed = async () => {
        await act(async () => land());
        await screen.findByText(/^Saved Saved ring/);
      };
      return { user, landed };
    };

    it("is still unsaved, asks before closing, and saves the edit", async () => {
      const { user, landed } = await saving();
      setRate(25);
      await landed();
      await back(user);
      await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Save to library" }));
      await waitFor(() => expect(screen.queryByRole("textbox", { name: "Gauge name" })).toBeNull());
      const rates = library.updateLibraryItem.mock.calls.map((c: unknown[]) => (c[1] as { data: { animationSpeed: number } }).data.animationSpeed);
      expect(rates).toEqual([10, 25]);
    });

    it("keeps a rename made meanwhile unsaved", async () => {
      const { user, landed } = await saving();
      await user.type(screen.getByRole("textbox", { name: "Gauge name" }), "!");
      await landed();
      await back(user);
      expect(await screen.findByRole("dialog")).toBeTruthy();
    });

    it("is all saved after Save as new, under the new name", async () => {
      const { user, landed } = await saving();
      await landed();
      setRate(25);
      await user.click(screen.getByRole("button", { name: "More gauge actions" }));
      await user.click(await screen.findByRole("menuitem", { name: /^Save as new/ }));
      expect(await screen.findByText(/^Saved Saved ring copy/)).toBeTruthy();
      await back(user);
      await waitFor(() => expect(screen.queryByRole("textbox", { name: "Gauge name" })).toBeNull());
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("closes without asking when nothing changed meanwhile", async () => {
      const { user, landed } = await saving();
      await landed();
      await back(user);
      await waitFor(() => expect(screen.queryByRole("textbox", { name: "Gauge name" })).toBeNull());
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  describe("Edit gauge… over a working copy", () => {
    it("saves the draft, then opens the requested gauge without asking", async () => {
      const user = userEvent.setup({ delay: null });
      const onOpened = vi.fn();
      const view = render(pageOf(bridge, null, onOpened));
      await openNewGauge(user);
      await user.click(flippable()[0]);
      view.rerender(pageOf(bridge, { kind: "preset", index: 0 }, onOpened));
      await waitFor(() => expect((screen.getByRole("textbox", { name: "Gauge name" }) as HTMLInputElement).value).toContain("copy"));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(library.createLibraryItem).toHaveBeenCalledWith(expect.objectContaining({ name: "New gauge" }));
    });
  });

});
