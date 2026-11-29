import { PACK_IDS } from "@/looks/pack";
import type { PreviewItem } from "./theme-live-preview-model";

/**
 * The strip of themes under Theme's preview as data: every card (`previewOrder`) in the strip's order. Favourites come
 * first, then the theme the level wears, then the theme packs (imported ones, then the built-in), the plain themes and
 * the saved themes. Pure.
 */

export interface StripItem extends PreviewItem {
  /** A theme pack (built in or imported): the "Pack" badge. */
  pack: boolean;
}

export function stripItems(order: readonly PreviewItem[], importedIds: readonly string[], favourites: readonly string[], appliedId: string | undefined): StripItem[] {
  const isPack = (i: PreviewItem) => i.look && (PACK_IDS.has(i.id) || importedIds.includes(i.id));
  const first = [
    ...favourites.flatMap((id) => order.filter((i) => i.id === id)),
    ...(appliedId && !favourites.includes(appliedId) ? order.filter((i) => i.id === appliedId) : []),
  ];
  const rest = order.filter((i) => !first.includes(i));
  const imported = rest.filter((i) => isPack(i) && importedIds.includes(i.id));
  const builtIn = rest.filter((i) => isPack(i) && !importedIds.includes(i.id));
  const plain = rest.filter((i) => i.look && !isPack(i));
  const saved = rest.filter((i) => !i.look);
  return [...first, ...imported, ...builtIn, ...plain, ...saved].map((i) => ({ ...i, pack: isPack(i) }));
}
