// @vitest-environment happy-dom
// Browse themes loads each theme on its own: one that fails is named with Retry, the rest still list.
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QaServedContext } from "@/components/studio/qa-served";
import { ThemeBrowse } from "@/components/studio/theme-browse";
import type { ImportedPack } from "@/components/studio/use-imported-packs";
import type { PackImporterHandle } from "@/components/studio/user-packs";
import { CLASSIC } from "@/looks";

const loadLook = vi.fn();
vi.mock("@/looks", async (actual) => ({ ...(await actual<object>()), loadLook: (id: string) => loadLook(id) }));
// The thumbnails draw real widgets; the loading is what is tested here.
vi.mock("@/components/studio/look-thumb", () => ({ LookThumb: () => null }));

/** Browse with the props a test does not care about filled in; `wrapper` around it (a context). */
function mount(over: Partial<React.ComponentProps<typeof ThemeBrowse>> = {}, wrapper?: React.JSXElementConstructor<{ children: React.ReactNode }>) {
  return render(
    <ThemeBrowse
      levelName="Desk"
      currentLookId="classic"
      saved={[]}
      packs={[]}
      packsOff={false}
      importer={createRef<PackImporterHandle>()}
      keepBackground={false}
      onApply={() => {}}
      onPreview={() => {}}
      onCustomise={() => {}}
      onDuplicate={() => {}}
      onRename={() => {}}
      onDelete={() => {}}
      onTemplates={() => {}}
      templatesText=""
      {...over}
    />,
    { wrapper }
  );
}

describe("ThemeBrowse", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("names a theme whose chunk fails with Retry, and lists the others", async () => {
    let fail = true;
    loadLook.mockImplementation((id: string) => {
      if (id === "classic") return Promise.resolve(CLASSIC);
      if (id === "hud" && fail) return Promise.reject(new Error("chunk failed"));
      return id === "hud" ? Promise.resolve({ ...CLASSIC, id: "hud", name: "Hud" }) : Promise.resolve(undefined);
    });
    mount();
    await act(async () => {});
    expect(screen.getByRole("button", { name: /^Classic/ })).toBeTruthy();
    const retry = screen.getByRole("button", { name: "Retry HUD" });
    fail = false;
    fireEvent.click(retry);
    await act(async () => {});
    expect(screen.queryByRole("button", { name: "Retry HUD" })).toBeNull();
    expect(screen.getByRole("button", { name: /^HUD/ })).toBeTruthy();
  });

  it("a pack a built-in now shadows has no card, says so, and offers Remove", async () => {
    loadLook.mockImplementation((id: string) => Promise.resolve(id === "classic" ? CLASSIC : undefined));
    const pack = { id: "tui", name: "My TUI", size: 10, warnings: [] };
    const remove = vi.fn(async () => {});
    mount({ packs: [pack], importer: { current: { pick: () => {}, remove } } });
    await act(async () => {});
    expect(document.querySelector("[data-pack-shadowed]")?.textContent).toContain("a built-in theme now has this id");
    expect(screen.queryByRole("button", { name: /^My TUI/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove My TUI" }));
    expect((await screen.findByRole("alertdialog")).textContent).toContain("Remove My TUI?");
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Remove" }));
    expect(remove).toHaveBeenCalledWith(pack);
  });

  it("an imported pack's card and detail say its trust, a withdrawn one with the reason", async () => {
    loadLook.mockImplementation((id: string) => Promise.resolve(id === "classic" ? CLASSIC : undefined));
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    mount({ packs: [{ id: "mine", name: "Mine", size: 10, warnings: [], trust: { state: "revoked", reason: "copies a logo" } }] });
    await act(async () => {});
    const card = screen.getByRole("button", { name: /^Mine, theme pack.*Withdrawn: copies a logo/ });
    expect(card.querySelector("[data-pack-trust]")?.getAttribute("data-pack-trust")).toBe("revoked");
    fireEvent.click(card);
    await act(async () => {});
    const note = document.querySelector("[data-pack-trust-note]");
    expect(note?.textContent).toContain("Withdrawn: copies a logo");
    expect(note?.textContent).toContain("not used");
    vi.unstubAllGlobals();
  });

  it("with packs off on the server shows no import, and says so", async () => {
    loadLook.mockImplementation((id: string) => Promise.resolve(id === "classic" ? CLASSIC : undefined));
    mount({ packsOff: true });
    await act(async () => {});
    expect(document.querySelector("[data-pack-folder]")).toBeNull();
    expect(document.querySelector("[data-packs-off]")).not.toBeNull();
  });

  it("stars a card, heads the list with the favourites, and the Favourites filter shows only them", async () => {
    loadLook.mockImplementation((id: string) => Promise.resolve(id === "classic" || id === "hud" ? { ...CLASSIC, id, name: id === "hud" ? "Hud" : "Classic" } : undefined));
    const onFavourite = vi.fn();
    mount({ favourites: ["hud"], onFavourite });
    await act(async () => {});
    const favourites = screen.getByRole("region", { name: "Favourites" });
    expect(favourites.querySelector('[data-look-card="hud"]')).not.toBeNull();
    expect(screen.getByRole("button", { name: "Favourite HUD" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Favourite Classic" }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Favourite Classic" }));
    expect(onFavourite).toHaveBeenCalledWith("classic");
    fireEvent.click(screen.getByRole("radio", { name: /^Favourites/ }));
    expect(screen.queryByRole("region", { name: "Built-in themes" })).toBeNull();
    expect(screen.getByRole("region", { name: "Favourites" }).querySelectorAll("[data-look-card]")).toHaveLength(1);
  });

  it("opens on the Favourites filter when asked to", async () => {
    loadLook.mockImplementation((id: string) => Promise.resolve(id === "hud" ? { ...CLASSIC, id, name: "Hud" } : undefined));
    mount({ favourites: ["hud"], onFavourite: () => {}, openFilter: { filter: "favourites", seq: 1 } });
    await act(async () => {});
    expect(screen.getByRole("radio", { name: /^Favourites/ }).getAttribute("aria-checked")).toBe("true");
  });

  it("has one filter row: the kind filter and a Style dropdown, All styles first, that narrows the cards", async () => {
    loadLook.mockImplementation((id: string) => Promise.resolve(id === "classic" || id === "hud" ? { ...CLASSIC, id, name: id === "hud" ? "Hud" : "Classic" } : undefined));
    mount();
    await act(async () => {});
    // no row of tag chips any more
    expect(screen.queryByRole("group", { name: "Filter by tag" })).toBeNull();
    expect(screen.getByRole("radiogroup", { name: "Filter themes" })).toBeTruthy();
    const user = userEvent.setup();
    const style = screen.getByRole("combobox", { name: "Style" });
    expect(style.textContent).toContain("All styles");
    await user.click(style);
    const options = await screen.findAllByRole("option");
    expect(options[0].textContent).toBe("All styles");
    expect(options.map((o) => o.textContent)).toEqual(["All styles", "Minimal", "Technical", "Retro", "Neon", "Gaming", "Glass", "Light"]);
    await user.click(screen.getByRole("option", { name: "Gaming" }));
    expect(document.querySelector('[data-look-card="hud"]')).not.toBeNull();
    expect(document.querySelector('[data-look-card="classic"]')).toBeNull();
    // back to All styles
    await user.click(screen.getByRole("combobox", { name: "Style" }));
    await user.click(await screen.findByRole("option", { name: "All styles" }));
    expect(document.querySelector('[data-look-card="classic"]')).not.toBeNull();
  });

  it("says when the installed themes could not be read, with a Try again", async () => {
    loadLook.mockImplementation((id: string) => Promise.resolve(id === "classic" ? CLASSIC : undefined));
    const onRetryPacks = vi.fn();
    const { unmount } = mount({ onRetryPacks });
    await act(async () => {});
    expect(document.querySelector("[data-packs-unread]")?.textContent).toContain("Couldn't read your installed themes");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetryPacks).toHaveBeenCalledTimes(1);
    unmount();
    mount();
    await act(async () => {});
    expect(document.querySelector("[data-packs-unread]")).toBeNull();
  });

  it("names a theme a change was cut short for, and the way to settle it", async () => {
    loadLook.mockImplementation((id: string) => Promise.resolve(id === "classic" ? CLASSIC : undefined));
    mount({ pendingPacks: ["theme.alice.night", "mine"] });
    await act(async () => {});
    const said = (id: string) => document.querySelector(`[data-pack-pending="${id}"]`)?.textContent;
    expect(said("theme.alice.night")).toContain("a change to this theme was cut short, so it isn't in use. Its copies were kept. Put one back or remove them on the Marketplace page");
    expect(said("mine")).toContain("Import it again to use it, which deletes them.");
  });

  it.each([
    ["theme package", { id: "theme.alice.night", package: "file" as const }, "deletes the package and any copies kept of it"],
    ["folder under test", { id: "theme.alice.night", package: "folder" as const }, "The folder itself stays"],
    ["pack that can't be read", { id: "mine", unreadable: true }, "may be whole"],
    ["pack", { id: "mine" }, "This deletes the package and any copies kept of it on this computer."],
  ])("asks before it removes a %s", async (_, over, said) => {
    loadLook.mockImplementation((id: string) => Promise.resolve(id === "classic" ? CLASSIC : undefined));
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    const onRemovePackage = vi.fn();
    const remove = vi.fn(async () => {});
    const entry: ImportedPack = { name: "Night", size: 10, warnings: [], ...over };
    mount({ packs: [entry], onRemovePackage, importer: { current: { pick: () => {}, remove } } });
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: /^Night/ }));
    await act(async () => {});
    if (entry.unreadable) expect(document.querySelector("[data-pack-detail]")?.textContent).toContain("It can't be read right now");
    fireEvent.click(screen.getByRole("button", { name: "Remove Night" }));
    expect((await screen.findByRole("alertdialog")).textContent).toContain(said);
    expect([onRemovePackage.mock.calls, remove.mock.calls]).toEqual([[], []]);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect([onRemovePackage.mock.calls, remove.mock.calls]).toEqual(entry.id === "mine" ? [[], [[entry]]] : [[[entry.id, "Night"]], []]);
  });

  it("offers Check in Widget QA in a theme's detail in debug mode only, opening ?qa wearing it", async () => {
    loadLook.mockImplementation((id: string) => Promise.resolve(id === "classic" || id === "hud" ? { ...CLASSIC, id, name: id === "hud" ? "Hud" : "Classic" } : undefined));
    const open = vi.fn(() => null);
    vi.stubGlobal("open", open);
    const { unmount } = mount();
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: /^HUD/ }));
    await act(async () => {});
    expect(screen.getByRole("complementary", { name: "Theme detail" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Check in Widget QA" })).toBeNull();
    unmount();
    mount({}, ({ children }) => <QaServedContext value={true}>{children}</QaServedContext>);
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: /^HUD/ }));
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Check in Widget QA" }));
    expect(open).toHaveBeenCalledWith(`${window.location.origin}/?qa&look=hud`, "infopanel-qa");
  });
});
