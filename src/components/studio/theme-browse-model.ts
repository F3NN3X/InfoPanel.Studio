import type { AppearancePreset } from "@/lib/appearance-presets";
import { PACK_IDS } from "@/looks/pack";
import { GALLERY_FILTERS, type GalleryLook } from "./look-gallery-model";

/**
 * Browse themes as data: the gallery's themes, the saved ones and the installed packs as one list of cards in groups
 * (Favourites, Installed, Saved, and the built-in Theme packs and Built-in themes), and what the filters (kind, tag, search)
 * leave. A pack is a theme whose id is a pack id (it ships scenery, effects or parts; no flag is stored). Pure.
 */

export type BrowseKind = "pack" | "plain" | "saved" | "yours";

export interface BrowseItem {
  /** The card's id: a Look id, or a saved theme's preset id. */
  id: string;
  name: string;
  description: string;
  tags: readonly string[];
  /** What Apply writes (`builtin:look-<id>`, a saved theme's own preset, an imported pack's Look). */
  preset: AppearancePreset;
  kind: BrowseKind;
  /** The Look it draws (a saved theme: the one in its style). */
  lookId?: string;
}

export type BrowseFilter = "all" | "favourites" | "installed" | "builtin" | "saved";

/** The kind filters: the packs you installed beside Favourites, apart from the themes that come with the app. */
export const BROWSE_FILTERS: readonly { id: BrowseFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "favourites", label: "Favourites" },
  { id: "installed", label: "Installed" },
  { id: "builtin", label: "Built-in" },
  { id: "saved", label: "Saved" },
];

/** The tag chips: the gallery's, without All. */
export const TAG_FILTERS = GALLERY_FILTERS.filter((f) => f.id !== "all");

/** What a card says it is: an imported pack, or a theme package and where it came from. */
const PACKAGE_WORDS = { pack: "Imported pack", themely: "From Themely", file: "Theme package", folder: "Local folder (testing)" } as const;

/** Every card: the gallery's themes, the saved themes, the imported packs (`pack` makes the card of a pack that is not built in). */
export function browseItems(
  looks: readonly GalleryLook[],
  saved: readonly AppearancePreset[],
  imported: readonly { id: string; name: string; package?: "themely" | "file" | "folder" }[],
  pack: (p: { id: string; name: string }) => AppearancePreset,
): BrowseItem[] {
  return [
    ...saved.map((p): BrowseItem => ({ id: p.id, name: p.name, description: p.description === "Saved look" ? "Saved theme" : p.description, tags: [], preset: p, kind: "saved", lookId: typeof p.style.lookId === "string" ? p.style.lookId : undefined })),
    ...imported.map((p): BrowseItem => ({ id: p.id, name: p.name, description: PACKAGE_WORDS[p.package ?? "pack"], tags: ["your pack"], preset: pack(p), kind: "yours", lookId: p.id })),
    ...looks.map((l): BrowseItem => ({ id: l.id, name: l.name, description: l.description, tags: l.tags, preset: l.preset, kind: PACK_IDS.has(l.id) ? "pack" : "plain", lookId: l.id })),
  ];
}

export interface BrowseGroups {
  /** The favourites, which are in no other group while they show (under All and Favourites). */
  favourites: BrowseItem[];
  /** The theme packages and packs you installed. */
  installed: BrowseItem[];
  /** The themes you saved. */
  saved: BrowseItem[];
  /** The packs and the plain themes that come with the app. */
  packs: BrowseItem[];
  plain: BrowseItem[];
}

/**
 * The groups a kind filter, a tag chip and the search leave (the search matches the name, description and tags). The
 * favourites (ids in the order they were starred; ids that name no card are ignored) head the list under All and are
 * all of it under Favourites; under Installed, Built-in and Saved the cards stay in their own groups, a favourite too.
 */
export function browseGroups(items: readonly BrowseItem[], filter: BrowseFilter, tag: string | undefined, query: string, favourites: readonly string[] = []): BrowseGroups {
  const q = query.trim().toLowerCase();
  const keep = (i: BrowseItem) =>
    (tag === undefined || i.tags.includes(tag)) && (q === "" || i.name.toLowerCase().includes(q) || i.description.toLowerCase().includes(q) || i.tags.some((t) => t.includes(q)));
  const starred = filter === "all" || filter === "favourites" ? favourites.flatMap((id) => items.filter((i) => i.id === id && keep(i))) : [];
  const starredIds = new Set(starred.map((i) => i.id));
  const group = (kinds: readonly BrowseKind[], on: boolean) => (on ? items.filter((i) => kinds.includes(i.kind) && keep(i) && !starredIds.has(i.id)) : []);
  return {
    favourites: starred,
    installed: group(["yours"], filter === "all" || filter === "installed"),
    saved: group(["saved"], filter === "all" || filter === "saved"),
    packs: group(["pack"], filter === "all" || filter === "builtin"),
    plain: group(["plain"], filter === "all" || filter === "builtin"),
  };
}

/** The counts the filters and the tab show (the favourites that name a card). */
export function browseCounts(items: readonly BrowseItem[], favourites: readonly string[] = []): Record<BrowseFilter, number> {
  const n = (kinds: readonly BrowseKind[]) => items.filter((i) => kinds.includes(i.kind)).length;
  return { all: items.length, favourites: items.filter((i) => favourites.includes(i.id)).length, installed: n(["yours"]), builtin: n(["pack", "plain"]), saved: n(["saved"]) };
}
