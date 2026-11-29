import type { MonitorProfile } from "@/lib/layout";
import { cellsText } from "@/lib/pinned-edit";
import { clampCells, isGridPin, type PinnedItem } from "@/lib/pinned";

const EDGE_NAMES = { left: "Left edge", right: "Right edge", top: "Top", bottom: "Bottom" } as const;

/** A row's line: its edge (or its cells, pinned in place), and the pages it shows on. */
export function lineOf(it: PinnedItem, profile: MonitorProfile): string {
  const on = it.show === "all" ? "all pages" : it.show.pages.map((id) => profile.pages.find((p) => p.id === id)?.name).filter(Boolean).join(", ") || "no page";
  if (isGridPin(it)) return `In place · ${cellsText(clampCells(it.at, profile.cols, profile.rows))} · ${on}`;
  return `${EDGE_NAMES[it.edge]} · ${it.mode === "float" ? "floats · " : ""}${on}`;
}
