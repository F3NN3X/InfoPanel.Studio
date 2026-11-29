// @vitest-environment happy-dom
// Browse themes loads each theme on its own: one that fails is named with Retry, the rest still list.
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { ThemeBrowse } from "@/components/studio/theme-browse";
import type { PackImporterHandle } from "@/components/studio/user-packs";
import { CLASSIC } from "@/looks";

const loadLook = vi.fn();
vi.mock("@/looks", async (actual) => ({ ...(await actual<object>()), loadLook: (id: string) => loadLook(id) }));
// The thumbnails draw real widgets; the loading is what is tested here.
vi.mock("@/components/studio/look-thumb", () => ({ LookThumb: () => null }));

/** Browse with the props a test does not care about filled in. */
function mount(over: Partial<React.ComponentProps<typeof ThemeBrowse>> = {}) {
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
    />
  );
}

describe("ThemeBrowse", () => {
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
    mount({ packs: [{ id: "paper", name: "My Paper", size: 10, warnings: [] }] });
    await act(async () => {});
    expect(document.querySelector("[data-pack-shadowed]")?.textContent).toContain("a built-in theme now has this id");
    expect(screen.queryByRole("button", { name: /^My Paper/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove My Paper" })).toBeTruthy();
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
    expect(screen.queryByRole("region", { name: "Plain themes" })).toBeNull();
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
});
