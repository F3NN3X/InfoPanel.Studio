import { Crosshair, Hand, MousePointer2, MoveUpRight, Ruler, SquareDashed, StickyNote, ZoomIn, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export type CanvasTool = "select" | "hand" | "zoom" | "measure" | "pick" | "box" | "arrow" | "note";

/** What the tool rail shows and does: the page's own actions, asked from the canvas. */
export interface CanvasToolsProps {
  /** The tool in use: Pick while picking, Box or Arrow while a drag draws, Note while a note is written; else Select. */
  active: CanvasTool;
  onTool: (tool: CanvasTool) => void;
  /** Box and Arrow draw on a frame's note: with no frame selected they wait. */
  canDraw: boolean;
}

const TOOLS: readonly { id: CanvasTool; label: string; icon: LucideIcon; key?: string }[] = [
  { id: "select", label: "Select a frame", icon: MousePointer2, key: "v" },
  { id: "hand", label: "Hand: drag to pan the canvas", icon: Hand, key: "h" },
  { id: "zoom", label: "Zoom: click to zoom in, Alt-click out", icon: ZoomIn, key: "z" },
  { id: "measure", label: "Measure: drag to read px", icon: Ruler, key: "m" },
  { id: "pick", label: "Pick", icon: Crosshair, key: "p" },
  { id: "box", label: "Draw a box", icon: SquareDashed },
  { id: "arrow", label: "Draw an arrow", icon: MoveUpRight },
  { id: "note", label: "Note", icon: StickyNote, key: "n" },
];

/** The small vertical rail floating in the stage: Select, Pick, Draw a box, Draw an arrow, Note. The active tool has a muted full border. */
export function CanvasTools({ active, onTool, canDraw }: CanvasToolsProps) {
  return (
    <div role="toolbar" aria-label="Canvas tools" aria-orientation="vertical" data-qa2-tools="" className="absolute left-3 top-14 z-10 flex flex-col gap-1 rounded-ui-lg border border-ui-strong bg-ui-chrome p-1 shadow-ui-modal">
      {TOOLS.map(({ id, label, icon: Icon, key }) => {
        const on = active === id;
        const wait = (id === "box" || id === "arrow") && !canDraw;
        return (
          <button key={id} type="button" data-qa2-tool={id} aria-pressed={on} disabled={wait} title={`${label}${key ? ` (${key})` : ""}${wait ? ": select a frame first" : ""}`} aria-label={label.split(":")[0]} onClick={() => onTool(id)} className={cn("inline-flex h-8 w-8 items-center justify-center rounded-ui-md border text-ui-3 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ui-accent disabled:pointer-events-none disabled:opacity-40", on ? "border-ui-edge bg-ui-raised text-ui-1" : "border-transparent hover:bg-ui-hover hover:text-ui-1")}>
            <Icon aria-hidden className="h-4 w-4" strokeWidth={1.5} />
          </button>
        );
      })}
    </div>
  );
}
