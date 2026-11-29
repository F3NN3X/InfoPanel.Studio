import { useState } from "react";
import { Ruler } from "lucide-react";
import { PlaceRow, type CellPatch } from "./place-row";
import { SettingSection } from "./setting-card";

interface SizePositionSectionProps {
  cell: { col: number; row: number; cols: number; rows: number };
  onCells: (patch: CellPatch) => boolean | void;
  /** The widget is past its recipe's Largest size: said here, never clamped. */
  largest?: { cols: number; rows: number };
}

/**
 * The widget's C / R / W / H, a collapsed section at the bottom of Content (the header line already says the size and the cell).
 * It holds the same Place row the InfoPanel item inspector shows, without that row's own border and padding; the past-Largest
 * warning stays in view when it is closed.
 */
export function SizePositionSection({ cell, onCells, largest }: SizePositionSectionProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <SettingSection id="size-position" title="Size & position" icon={Ruler} changed={0} open={open} onToggle={() => setOpen((o) => !o)}>
        <PlaceRow cell={cell} onCells={onCells} bare />
      </SettingSection>
      {/* said even while the section is closed: the widget is stretched or sparse past its recipe's Largest */}
      {largest && (
        <p role="status" data-past-largest="" className="border-b border-s-divider px-4 py-2 text-micro leading-snug text-ui-warn">
          Past the largest size this widget is made for ({largest.cols}×{largest.rows}): it may look stretched or sparse
        </p>
      )}
    </>
  );
}
