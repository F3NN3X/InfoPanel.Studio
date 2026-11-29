import { describe, expect, it } from "vitest";
import { groupGauges, olderName, olderOf } from "@/components/gauges/older-versions";
import type { GaugeEntry } from "@/lib/gauge-studio/model";
import type { LibraryItem } from "@/lib/library";

const entry = (id: string, name: string): GaugeEntry => ({ key: `library:${id}`, source: { kind: "library", itemId: id }, name }) as unknown as GaugeEntry;
const item = (id: string, backupOf?: string): LibraryItem => ({ id, kind: "gauge", name: id, files: [], copies: [], meta: backupOf ? { backupOf } : {} }) as unknown as LibraryItem;

describe("groupGauges", () => {
  const entries = [entry("a", "Arc"), entry("b", "Bar"), entry("a2", "Arc (before update)"), entry("gone", "Lost (before update)")];
  const items = new Map([item("a"), item("b"), item("a2", "a"), item("gone", "deleted")].map((i) => [`library:${i.id}`, i]));
  const groups = groupGauges(entries, (key) => items.get(key));

  it("keeps only the gauges themselves in yours", () => {
    expect(groups.yours.map((e) => e.name)).toEqual(["Arc", "Bar"]);
  });

  it("folds a backup under its gauge, and names the gauge it is a copy of", () => {
    expect(groups.older.find((o) => o.entry.name === "Arc (before update)")?.of).toEqual({ id: "a", name: "Arc" });
  });

  it("keeps an orphan, whose gauge is gone, in the list", () => {
    expect(groups.older.find((o) => o.entry.name === "Lost (before update)")?.of).toEqual({ id: "deleted", name: undefined });
  });

  it("lists one gauge's older versions, or all of them", () => {
    expect(olderOf(groups.older, entries[0]).map((o) => o.entry.name)).toEqual(["Arc (before update)"]);
    expect(olderOf(groups.older, entries[1])).toEqual([]);
    expect(olderOf(groups.older)).toHaveLength(2);
  });

  it("names a copy without the app's suffix", () => {
    expect(olderName("Arc (before update)")).toBe("Arc");
    expect(olderName("Arc")).toBe("Arc");
  });
});
