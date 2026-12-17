// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeSession } from "@/lib/gauge-studio/session";
import { DEFAULT_THEME } from "@/lib/theme";
import type { StudioBridge } from "@/components/library/library-actions";
import { STARTERS } from "@/lib/infopanel/gauges/presets";
import { CUSTOM_GAUGE_ID, withGaugeName, type GaugeSource } from "@/lib/gauge-studio/model";
import type { DashboardConfig, Placement } from "@/lib/layout";
import { tableOf } from "@/lib/infopanel/assets/assets";
import { toStored } from "@/lib/infopanel/import/stored";
import { parseProfileXml } from "@/lib/infopanel/parse";
import { DRAFT_DELAY_MS } from "@/components/gauges/editor-shell";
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
      // the first write had the first edit, so it takes another to write again
      await user.click(flippable()[1]);
      await waitFor(() => expect(library.updateLibraryItem).toHaveBeenCalledWith("new1", expect.anything()), { timeout: 4000 });
      expect(library.createLibraryItem).toHaveBeenCalledTimes(1);
    });

    describe("with the page left by the rail while the editor is being closed", () => {
      /** Lets the write (or delete) held back go through. */
      let land = () => {};
      const held = () => new Promise<void>((done) => (land = done));
      const landed = () => act(async () => land());
      const returns = async () => {
        const view = render(pageOf(bridge, null));
        await screen.findByRole("textbox", { name: "Gauge name" });
        return view;
      };
      const field = () => screen.getByRole("textbox", { name: "Gauge name" }) as HTMLInputElement;
      /** A new gauge edited, its first write held back. */
      const writing = async () => {
        const user = userEvent.setup({ delay: null });
        library.createLibraryItem.mockImplementationOnce(async (body) => {
          await held();
          return { id: "new1", kind: "gauge", name: body.name, files: [], copies: [] };
        });
        const view = renderPage();
        await openNewGauge(user);
        await user.click(flippable()[0]);
        return { user, view };
      };
      const back = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("button", { name: "Back to Gauges" }));
      const settled = () => act(async () => void (await new Promise((r) => setTimeout(r, DRAFT_DELAY_MS + 100))));
      /** The editor that came back takes an edit and a name, and writes them to the one draft. */
      const stillEdits = async (user: ReturnType<typeof userEvent.setup>) => {
        const was = flippable()[1].getAttribute("aria-checked");
        await user.click(flippable()[1]);
        expect(flippable()[1].getAttribute("aria-checked")).not.toBe(was);
        await user.type(field(), "!");
        expect(field().value).toBe("New gauge!");
        await waitFor(() => expect(library.updateLibraryItem).toHaveBeenLastCalledWith("new1", expect.objectContaining({ name: "New gauge!" })), { timeout: 3000 });
        expect(library.createLibraryItem).toHaveBeenCalledTimes(1);
      };

      it("goes on in the editor that came back when Back was waiting for the draft's write", async () => {
        const { user, view } = await writing();
        await back(user);
        await waitFor(() => expect(library.createLibraryItem).toHaveBeenCalledTimes(1));
        view.unmount();
        await returns();
        await landed();
        await stillEdits(user);
      });

      it("goes on in the editor that came back when another gauge was waiting for the draft's write", async () => {
        const { user, view } = await writing();
        view.rerender(pageOf(bridge, { kind: "library", itemId: "g1" }));
        await waitFor(() => expect(library.createLibraryItem).toHaveBeenCalledTimes(1));
        view.unmount();
        await returns();
        await landed();
        await stillEdits(user);
      });

      it("makes one draft when the page doesn't come back before the write lands", async () => {
        const { user, view } = await writing();
        await back(user);
        await waitFor(() => expect(library.createLibraryItem).toHaveBeenCalledTimes(1));
        view.unmount();
        await landed();
        await settled();
        expect(library.createLibraryItem).toHaveBeenCalledTimes(1);
        expect(library.updateLibraryItem).not.toHaveBeenCalled();
        await returns();
        expect(screen.getByText("Draft · saved")).toBeTruthy();
      });

      /** A draft whose Discard was confirmed, the delete held back, and the page left and come back to. */
      const discarding = async () => {
        const user = await edited();
        await draftMade();
        await screen.findByText("Draft · saved");
        library.deleteLibraryItem.mockImplementationOnce(held);
        await user.click(screen.getByRole("button", { name: "More gauge actions" }));
        await user.click(await screen.findByRole("menuitem", { name: "Discard draft" }));
        await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Discard draft" }));
        await waitFor(() => expect(library.deleteLibraryItem).toHaveBeenCalledTimes(1));
        cleanup();
        return returns();
      };

      it("closes the editor that came back once its discarded draft is deleted", async () => {
        await discarding();
        await landed();
        await waitFor(() => expect(screen.queryByRole("textbox", { name: "Gauge name" })).toBeNull());
        expect(screen.getByRole("button", { name: /new gauge/i })).toBeTruthy();
      });

      it("leaves another gauge opened meanwhile alone when the discarded draft is deleted", async () => {
        const view = await discarding();
        view.rerender(pageOf(bridge, { kind: "library", itemId: "g1" }));
        await waitFor(() => expect(field().value).toBe("Saved ring"));
        await landed();
        await settled();
        expect(field().value).toBe("Saved ring");
      });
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
      await waitFor(() => expect(b.setConfig).toHaveBeenCalled());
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

  describe("a name typed while Save as new is being written", () => {
    const field = () => screen.getByRole("textbox", { name: "Gauge name" }) as HTMLInputElement;
    const typeName = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
      await user.clear(field());
      await user.type(field(), name);
    };
    const back = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("button", { name: "Back to Gauges" }));
    const saveAsNew = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(screen.getByRole("button", { name: "More gauge actions" }));
      await user.click(await screen.findByRole("menuitem", { name: "Save as new" }));
    };
    /** Holds the next new item back until `land` (or `fail`) is called. */
    const hold = () => {
      const held = { land: () => {}, fail: (_e: Error) => {} };
      library.createLibraryItem.mockImplementationOnce(
        (body) => new Promise((done, reject) => Object.assign(held, { land: () => done({ id: "copy1", kind: "gauge", name: body.name, files: [], copies: [] }), fail: reject })),
      );
      return held;
    };
    const names = () => library.createLibraryItem.mock.calls.map(([body]) => body.name);
    const updates = () => library.updateLibraryItem.mock.calls.map(([id, patch]) => [id, patch.name]);
    /** Opens the library's gauge and presses Save as new, its write held back. */
    const saving = async () => {
      const user = userEvent.setup({ delay: null });
      const view = render(<ToastProvider>{pageOf(bridge, { kind: "library", itemId: "g1" })}</ToastProvider>);
      await screen.findByRole("textbox", { name: "Gauge name" });
      const held = hold();
      await saveAsNew(user);
      await waitFor(() => expect(library.createLibraryItem).toHaveBeenCalledTimes(1));
      return { user, held, view };
    };

    it("stays, unsaved, and the next save gives it to the new item", async () => {
      const { user, held } = await saving();
      await typeName(user, "Pump");
      await act(async () => held.land());
      expect(await screen.findByText("Saved Saved ring copy to your library")).toBeTruthy();
      expect(names()).toEqual(["Saved ring copy"]);
      expect(field().value).toBe("Pump");
      expect(screen.getByText("Unsaved changes")).toBeTruthy();
      await user.click(screen.getByRole("button", { name: "Save to library" }));
      expect(await screen.findByText("Saved Pump")).toBeTruthy();
      expect(updates()).toEqual([["copy1", "Pump"]]);
      expect(screen.getByText("Saved")).toBeTruthy();
    });

    it("is the copy's name when nothing was typed", async () => {
      const { held } = await saving();
      await act(async () => held.land());
      await waitFor(() => expect(field().value).toBe("Saved ring copy"));
      expect(screen.getByText("Saved")).toBeTruthy();
    });

    it("stays after a failed save, and the retry copies it", async () => {
      const { user, held } = await saving();
      await typeName(user, "Pump");
      await act(async () => held.fail(new Error("disk full")));
      expect(await screen.findByText("Not saved: disk full")).toBeTruthy();
      expect(field().value).toBe("Pump");
      await saveAsNew(user);
      await waitFor(() => expect(field().value).toBe("Pump copy"));
      expect(names()).toEqual(["Saved ring copy", "Pump copy"]);
    });

    it("stays when Save anyway then writes the refused copy", async () => {
      const { user, held } = await saving();
      await act(async () => held.fail(new DeletedFilesError(1, "token")));
      const anyway = await screen.findByRole("button", { name: "Save anyway" });
      await typeName(user, "Pump");
      await user.click(anyway);
      expect(await screen.findByText("Saved Saved ring copy to your library")).toBeTruthy();
      expect(names()).toEqual(["Saved ring copy", "Saved ring copy"]);
      expect(field().value).toBe("Pump");
      expect(screen.getByText("Unsaved changes")).toBeTruthy();
    });

    it("is asked about when the editor is closed meanwhile, and still when the write lands", async () => {
      const { user, held } = await saving();
      await typeName(user, "Pump");
      await back(user);
      expect(await screen.findByRole("dialog")).toBeTruthy();
      await act(async () => held.land());
      const dialog = screen.getByRole("dialog");
      expect(dialog.textContent).toContain("“Pump” has changes");
      await user.click(within(dialog).getByRole("button", { name: "Discard" }));
      await waitFor(() => expect(screen.queryByRole("textbox", { name: "Gauge name" })).toBeNull());
      expect(updates()).toEqual([]);
    });

    /** A new gauge with its draft written, and Save as new pressed over it. */
    const savingDraft = async () => {
      const user = userEvent.setup({ delay: null });
      const view = render(<ToastProvider>{pageOf(bridge, null)}</ToastProvider>);
      await openNewGauge(user);
      await user.click(flippable()[0]);
      await screen.findByText("Draft · saved", undefined, { timeout: 3000 });
      const held = hold();
      await saveAsNew(user);
      await waitFor(() => expect(library.createLibraryItem).toHaveBeenCalledTimes(2));
      return { user, held, view };
    };

    it("isn't written to the saved copy by the draft's own save, which waits behind it", async () => {
      const { user, held } = await savingDraft();
      await typeName(user, "Pump");
      // past the draft's delay, so its write is queued
      await act(async () => void (await new Promise((r) => setTimeout(r, DRAFT_DELAY_MS + 100))));
      // not in act, which would draw the save before the queue goes on
      held.land();
      expect(await screen.findByText("Saved New gauge copy to your library")).toBeTruthy();
      expect(field().value).toBe("Pump");
      expect(screen.getByText("Unsaved changes")).toBeTruthy();
      expect(updates()).toEqual([]);
    });

    it("is asked about when a draft is closed meanwhile", async () => {
      const { user, held } = await savingDraft();
      await typeName(user, "Pump");
      await back(user);
      await act(async () => held.land());
      expect((await screen.findByRole("dialog")).textContent).toContain("“Pump” has changes");
      expect(updates()).toEqual([]);
    });

    it("leaves with no question when a draft is closed meanwhile with nothing typed", async () => {
      const { user, held } = await savingDraft();
      await back(user);
      await act(async () => held.land());
      await waitFor(() => expect(screen.queryByRole("textbox", { name: "Gauge name" })).toBeNull());
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("takes the Unsaved question away once the save leaves nothing to ask about, and it doesn't come back with the next edit", async () => {
      const user = userEvent.setup({ delay: null });
      render(<ToastProvider>{pageOf(bridge, { kind: "library", itemId: "g1" })}</ToastProvider>);
      await screen.findByRole("textbox", { name: "Gauge name" });
      await user.click(flippable()[0]);
      const held = hold();
      await saveAsNew(user);
      await waitFor(() => expect(library.createLibraryItem).toHaveBeenCalledTimes(1));
      await back(user);
      expect(await screen.findByRole("dialog")).toBeTruthy();
      await act(async () => held.land());
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(field().value).toBe("Saved ring copy");
      await user.click(flippable()[1]);
      expect(screen.getByText("Unsaved changes")).toBeTruthy();
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("shows the copy's name in a field that has the focus with nothing typed", async () => {
      const { user, held } = await saving();
      await user.click(field());
      await act(async () => held.land());
      expect(field().value).toBe("Saved ring copy");
      await user.type(field(), "!");
      expect(field().value).toBe("Saved ring copy!");
    });

    describe("with the page left by the rail meanwhile", () => {
      const again = async () => {
        render(<ToastProvider>{pageOf(bridge, null)}</ToastProvider>);
        await screen.findByRole("textbox", { name: "Gauge name" });
      };
      /** Leaves the page and comes back, the write answered (`answer`) while away or once back. */
      const leave = async (view: { unmount: () => void }, when: "while away" | "once back", answer: () => void) => {
        view.unmount();
        if (when === "while away") await act(async () => answer());
        await again();
        if (when === "once back") await act(async () => answer());
      };
      const settled = () => act(async () => void (await new Promise((r) => setTimeout(r, DRAFT_DELAY_MS + 100))));
      const offersDiscard = async (user: ReturnType<typeof userEvent.setup>) => {
        await user.click(screen.getByRole("button", { name: "More gauge actions" }));
        await screen.findByRole("menuitem", { name: "Save as new" });
        const item = screen.queryByRole("menuitem", { name: "Discard draft" });
        await user.keyboard("{Escape}");
        return item !== null;
      };

      describe.each([
        ["a library gauge", saving, "Saved ring copy"],
        ["a draft", savingDraft, "New gauge copy"],
      ] as const)("%s", (_what, start, copy) => {
        it.each(["while away", "once back"] as const)("comes back as the saved copy, which the next save updates (the write lands %s)", async (when) => {
          const { user, held, view } = await start();
          await leave(view, when, held.land);
          await waitFor(() => expect(field().value).toBe(copy));
          expect(screen.getByText("Saved")).toBeTruthy();
          expect(await offersDiscard(user)).toBe(false);
          await user.click(flippable()[1]);
          await settled();
          expect(updates()).toEqual([]);
          expect(screen.getByText("Unsaved changes")).toBeTruthy();
          await user.click(screen.getByRole("button", { name: "Save to library" }));
          await waitFor(() => expect(updates()).toEqual([["copy1", copy]]));
        });

        it.each(["while away", "once back"] as const)("keeps a name typed before leaving, unsaved (the write lands %s)", async (when) => {
          const { user, held, view } = await start();
          await typeName(user, "Pump");
          await leave(view, when, held.land);
          await settled();
          expect(field().value).toBe("Pump");
          expect(screen.getByText("Unsaved changes")).toBeTruthy();
          expect(names().at(-1)).toBe(copy);
          expect(updates()).toEqual([]);
          expect(library.deleteLibraryItem).not.toHaveBeenCalled();
          await user.click(screen.getByRole("button", { name: "Save to library" }));
          await waitFor(() => expect(updates()).toEqual([["copy1", "Pump"]]));
        });
      });

      it("keeps a name typed once back, before the write lands", async () => {
        const { user, held, view } = await saving();
        view.unmount();
        await again();
        await typeName(user, "Pump");
        await act(async () => held.land());
        expect(field().value).toBe("Pump");
        expect(screen.getByText("Unsaved changes")).toBeTruthy();
      });

      it("leaves a library gauge on its own item when the save fails", async () => {
        const { user, held, view } = await saving();
        await leave(view, "while away", () => held.fail(new Error("disk full")));
        expect(field().value).toBe("Saved ring");
        await user.click(flippable()[0]);
        await user.click(screen.getByRole("button", { name: "Save to library" }));
        await waitFor(() => expect(updates()).toEqual([["g1", "Saved ring"]]));
      });

      it("leaves a draft a draft when the save fails, and writes the name typed to it", async () => {
        const { user, held, view } = await savingDraft();
        await typeName(user, "Pump");
        await leave(view, "while away", () => held.fail(new Error("disk full")));
        expect(await screen.findByText("Draft · saved", undefined, { timeout: 3000 })).toBeTruthy();
        expect(updates()).toEqual([["new1", "Pump"]]);
        expect(await offersDiscard(user)).toBe(true);
      });

      it("deletes nothing when Discard draft was confirmed before the save landed", async () => {
        const { user, held, view } = await savingDraft();
        view.unmount();
        await again();
        await user.click(screen.getByRole("button", { name: "More gauge actions" }));
        await user.click(await screen.findByRole("menuitem", { name: "Discard draft" }));
        await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Discard draft" }));
        await act(async () => held.land());
        expect(await screen.findByText("Not discarded: it was saved to your library meanwhile")).toBeTruthy();
        expect(library.deleteLibraryItem).not.toHaveBeenCalled();
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        expect(field().value).toBe("New gauge copy");
      });

      it("comes back as the saved copy of an image sequence, an edit made once back unsaved", async () => {
        saved.data.vector = undefined;
        saved.data.frames = [{ id: `${"a".repeat(64)}.png`, name: "1.png" }];
        const { user, held, view } = await saving();
        view.unmount();
        await again();
        fireEvent.change(screen.getByRole("slider", { name: "Frames per second" }), { target: { value: "25" } });
        await act(async () => held.land());
        await waitFor(() => expect(field().value).toBe("Saved ring copy"));
        expect(screen.getByText("Unsaved changes")).toBeTruthy();
        await user.click(screen.getByRole("button", { name: "Save to library" }));
        await waitFor(() => expect(updates()).toEqual([["copy1", "Saved ring copy"]]));
      });
    });
  });

  describe("a gauge opened from the list after a save", () => {
    const field = () => screen.getByRole("textbox", { name: "Gauge name" }) as HTMLInputElement;
    const back = () => fireEvent.click(screen.getByRole("button", { name: "Back to Gauges" }));
    const save = () => fireEvent.click(screen.getByRole("button", { name: "Save to library" }));
    /** Opens the gauge called `name` from its card, which must be there. */
    const openCard = async (name: string) => {
      fireEvent.doubleClick(await screen.findByTitle(new RegExp(`^${name}: double-click`)));
      await screen.findByRole("textbox", { name: "Gauge name" });
    };
    /** What the library has, and what it was asked and hasn't answered. */
    let stored = new Map<string, string>();
    let writes: (() => void)[] = [];
    let lists: (() => void)[] = [];
    let slow = { writes: false, lists: false };
    const answer = (waiting: (() => void)[]) => act(async () => waiting.shift()!());
    const item = (id: string, name: string) => ({ ...saved, id, name });
    const write = async (id: string, name: string) => {
      if (slow.writes) await new Promise<void>((done) => writes.push(done));
      stored.set(id, name);
      return item(id, name);
    };
    beforeEach(() => {
      stored = new Map([["g1", "Saved ring"]]);
      writes = [];
      lists = [];
      slow = { writes: false, lists: false };
      library.listLibrary.mockImplementation(async () => {
        const now = [...stored].map(([id, name]) => item(id, name));
        if (slow.lists) await new Promise<void>((done) => lists.push(done));
        return now;
      });
      library.createLibraryItem.mockImplementation((body) => write(`n${stored.size}`, body.name));
      library.updateLibraryItem.mockImplementation((id, patch) => write(id, patch.name!));
    });
    const was = { list: library.listLibrary.getMockImplementation()!, create: library.createLibraryItem.getMockImplementation()!, update: library.updateLibraryItem.getMockImplementation()! };
    afterEach(() => {
      library.listLibrary.mockImplementation(was.list);
      library.createLibraryItem.mockImplementation(was.create);
      library.updateLibraryItem.mockImplementation(was.update);
    });
    /** The library's gauge renamed, and its save pressed. */
    const renamed = async () => {
      const view = render(pageOf(bridge, { kind: "library", itemId: "g1" }));
      await screen.findByRole("textbox", { name: "Gauge name" });
      fireEvent.change(field(), { target: { value: "Newer" } });
      return view;
    };

    it("is the saved version when the page was left during the save and the save landed once back", async () => {
      slow.writes = true;
      const view = await renamed();
      save();
      await waitFor(() => expect(writes).toHaveLength(1));
      view.unmount();
      renderPage();
      await screen.findByRole("textbox", { name: "Gauge name" });
      await answer(writes);
      back();
      await openCard("Newer");
      expect(field().value).toBe("Newer");
    });

    it("is the saved version before the list has loaded again", async () => {
      await renamed();
      slow.lists = true;
      save();
      await waitFor(() => expect(lists).toHaveLength(1));
      back();
      await openCard("Newer");
      expect(field().value).toBe("Newer");
    });

    it("is the saved version when a list asked for before the save comes last", async () => {
      slow.writes = true;
      const view = await renamed();
      save();
      await waitFor(() => expect(writes).toHaveLength(1));
      view.unmount();
      slow.lists = true;
      renderPage();
      await screen.findByRole("textbox", { name: "Gauge name" });
      await answer(writes);
      await waitFor(() => expect(lists).toHaveLength(2));
      await act(async () => lists.pop()!());
      await answer(lists);
      back();
      await openCard("Newer");
      expect(field().value).toBe("Newer");
    });

    it("is there when a draft, or a copy saved as new, landed once back", async () => {
      slow.writes = true;
      const user = userEvent.setup({ delay: null });
      const view = renderPage();
      await openNewGauge(user);
      await user.click(flippable()[0]);
      view.unmount();
      const again = renderPage();
      await screen.findByRole("textbox", { name: "Gauge name" });
      await answer(writes);
      await screen.findByText("Draft · saved");
      await user.click(screen.getByRole("button", { name: "More gauge actions" }));
      await user.click(await screen.findByRole("menuitem", { name: "Save as new" }));
      await waitFor(() => expect(writes).toHaveLength(1));
      again.unmount();
      renderPage();
      await screen.findByRole("textbox", { name: "Gauge name" });
      await answer(writes);
      back();
      expect(await screen.findByTitle(/^New gauge: double-click/)).toBeTruthy();
      expect(await screen.findByTitle(/^New gauge copy: double-click/)).toBeTruthy();
    });

    it("isn't deleted by a discard confirmed while it was being saved, with another gauge opened since", async () => {
      const user = userEvent.setup({ delay: null });
      const view = renderPage();
      await openNewGauge(user);
      await user.click(flippable()[0]);
      await screen.findByText("Draft · saved", undefined, { timeout: 3000 });
      slow.writes = true;
      save();
      await waitFor(() => expect(writes).toHaveLength(1));
      view.unmount();
      const again = renderPage();
      await screen.findByRole("textbox", { name: "Gauge name" });
      await user.click(screen.getByRole("button", { name: "More gauge actions" }));
      await user.click(await screen.findByRole("menuitem", { name: "Discard draft" }));
      await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Discard draft" }));
      again.rerender(pageOf(bridge, { kind: "library", itemId: "g1" }));
      await waitFor(() => expect(field().value).toBe("Saved ring"));
      await answer(writes);
      await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
      expect(library.deleteLibraryItem).not.toHaveBeenCalled();
      expect(field().value).toBe("Saved ring");
    });
  });

  describe("Edit gauge… over a working copy", () => {
    it("stays in the editor, its edits kept, when it is that gauge already", async () => {
      const user = userEvent.setup({ delay: null });
      const onOpened = vi.fn();
      const view = render(pageOf(bridge, { kind: "library", itemId: "g1" }, onOpened));
      const name = (await screen.findByRole("textbox", { name: "Gauge name" })) as HTMLInputElement;
      await user.type(name, "!");
      onOpened.mockClear();
      view.rerender(pageOf(bridge, { kind: "library", itemId: "g1" }, onOpened));
      await waitFor(() => expect(onOpened).toHaveBeenCalled());
      expect(screen.queryByRole("dialog")).toBeNull();
      expect((screen.getByRole("textbox", { name: "Gauge name" }) as HTMLInputElement).value).toBe("Saved ring!");
      expect(screen.getByText("Unsaved changes")).toBeTruthy();
    });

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
