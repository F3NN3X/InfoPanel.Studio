/**
 * The copies kept before an update ("<name> (before update)", `meta.backupOf` = the gauge's id) are not gauges of their own:
 * they fold into an "Older versions" link on the gauge they belong to. One whose gauge is gone is an orphan, listed with the rest.
 */
import type { LibraryItem } from "@/lib/library";
import type { GaugeEntry } from "@/lib/gauge-studio/model";
import { backupOf } from "@/lib/my-library/item-format";

export interface OlderVersion {
  entry: GaugeEntry;
  /** The gauge it is a copy of: its id and, while that gauge is still in the library, its name. */
  of: { id: string; name?: string };
}

export interface GaugeGroups {
  /** The library's gauges, without the older versions. */
  yours: GaugeEntry[];
  older: OlderVersion[];
}

const SUFFIX = / \(before update\)$/;

/** A copy's name without the "(before update)" the app gave it. */
export const olderName = (name: string): string => name.replace(SUFFIX, "");

export function groupGauges(entries: readonly GaugeEntry[], itemOf: (key: string) => LibraryItem | undefined): GaugeGroups {
  const yours: GaugeEntry[] = [];
  const copies: { entry: GaugeEntry; id: string }[] = [];
  for (const entry of entries) {
    const id = (() => {
      const item = itemOf(entry.key);
      return item && backupOf(item);
    })();
    if (id) copies.push({ entry, id });
    else yours.push(entry);
  }
  const nameOf = (id: string) => yours.find((e) => e.source.kind === "library" && e.source.itemId === id)?.name;
  return { yours, older: copies.map(({ entry, id }) => ({ entry, of: { id, name: nameOf(id) } })) };
}

/** The older versions of one gauge (a library gauge's entry), or all of them. */
export const olderOf = (older: readonly OlderVersion[], entry?: GaugeEntry): OlderVersion[] =>
  !entry ? [...older] : older.filter((o) => entry.source.kind === "library" && o.of.id === entry.source.itemId);
