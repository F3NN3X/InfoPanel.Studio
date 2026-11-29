/**
 * The Library's tree (spec §3, §10.4): Smart, Yours and Built-in, each a group that folds shut and is remembered, with a
 * count on every node (a node with none is dimmed, never hidden), and a row to Theme, where themes and colors are.
 * Groups are disclosure buttons (`aria-expanded`) over lists of nodes, the open one marked `aria-current`. On a phone the
 * tree is one strip with every node.
 */
import { useState } from "react";
import {
  Archive,
  Ban,
  ChevronRight,
  Clock,
  Copy,
  Film,
  FileCode,
  Gauge,
  HardDrive,
  Image,
  Layers,
  LayoutDashboard,
  LayoutGrid,
  LayoutTemplate,
  Paintbrush,
  Palette,
  PenTool,
  Shapes,
  SlidersHorizontal,
  Sparkles,
  Type,
  UserRound,
  Wallpaper,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { COLLECTIONS, GROUPS, type CollectionGroup, type CollectionId } from "@/lib/my-library/model";
import { readClosed, writeClosed } from "@/lib/my-library/tree-state";

export const COLLECTION_ICON: Record<CollectionId, LucideIcon> = {
  all: LayoutGrid,
  recent: Clock,
  unused: Ban,
  large: HardDrive,
  duplicates: Copy,
  suggested: Sparkles,
  yours: UserRound,
  images: Image,
  videos: Film,
  backgrounds: Wallpaper,
  icons: Shapes,
  svg: FileCode,
  fonts: Type,
  builtinfonts: Type,
  ptemplates: PenTool,
  gauges: Gauge,
  panels: LayoutDashboard,
  styles: Paintbrush,
  wpresets: SlidersHorizontal,
  canvases: Layers,
  backups: Archive,
  components: Shapes,
  templates: LayoutTemplate,
};

interface LibraryTreeProps {
  active: CollectionId | null;
  counts: Record<CollectionId, number>;
  onPick: (id: CollectionId) => void;
  onOpenTheme: () => void;
}

export function LibraryTree({ active, counts, onPick, onOpenTheme }: LibraryTreeProps) {
  const [closed, setClosed] = useState<CollectionGroup[]>(() => readClosed());
  const toggle = (group: CollectionGroup) => {
    const next = closed.includes(group) ? closed.filter((g) => g !== group) : [...closed, group];
    setClosed(next);
    writeClosed(next);
  };
  return (
    <nav aria-label="Collections" className="flex w-54 shrink-0 flex-col gap-2 overflow-y-auto border-r border-ui-subtle bg-ui-panel px-2 py-3.5 font-ui max-sm:w-full max-sm:flex-row max-sm:gap-1.5 max-sm:overflow-x-auto max-sm:overflow-y-hidden max-sm:border-b max-sm:border-r-0 max-sm:py-2 max-sm:[scrollbar-width:none]">
      {GROUPS.map((group) => {
        const open = !closed.includes(group);
        const listId = `library-group-${group}`;
        return (
          <div key={group} className="max-sm:flex max-sm:gap-1.5">
            <button
              type="button"
              aria-expanded={open}
              aria-controls={listId}
              onClick={() => toggle(group)}
              className="flex h-7 w-full items-center gap-1 rounded-ui-md px-2 text-left text-caption font-medium text-ui-3 hover:text-ui-1 max-sm:hidden"
            >
              <ChevronRight className={cn("h-3.5 w-3.5 shrink-0 transition-transform duration-(--ui-dur-fast)", open && "rotate-90")} aria-hidden />
              {group}
            </button>
            <ul id={listId} className={cn("m-0 list-none p-0 max-sm:flex max-sm:gap-1.5", !open && "hidden max-sm:flex")}>
              {COLLECTIONS.filter((c) => c.group === group).map((c) => {
                const Icon = COLLECTION_ICON[c.id];
                const here = active === c.id;
                const empty = counts[c.id] === 0 && !here;
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      aria-current={here ? "page" : undefined}
                      onClick={() => onPick(c.id)}
                      className={cn(
                        "flex h-7.5 w-full items-center gap-2.5 rounded-ui-md px-2 text-left text-body hover:bg-ui-hover max-sm:h-9 max-sm:w-auto max-sm:shrink-0 max-sm:whitespace-nowrap",
                        empty ? "text-ui-4" : "text-ui-2",
                        here && "bg-ui-active text-ui-1 hover:bg-ui-active",
                      )}
                    >
                      <Icon className="h-4 w-4 shrink-0 text-ui-4" strokeWidth={1.75} />
                      <span className="min-w-0 flex-1 truncate">{c.label}</span>
                      <span className="tabular-nums text-micro text-ui-4">{counts[c.id]}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
      <button
        type="button"
        onClick={onOpenTheme}
        className="flex min-h-7.5 w-full items-center gap-2.5 rounded-ui-md px-2 py-1 text-left text-body text-ui-3 hover:bg-ui-hover hover:text-ui-1 max-sm:h-9 max-sm:w-auto max-sm:shrink-0 max-sm:whitespace-nowrap"
      >
        <Palette className="h-4 w-4 shrink-0 text-ui-4" strokeWidth={1.75} />
        <span className="min-w-0 flex-1">Themes, saved themes and colors are in Theme →</span>
      </button>
    </nav>
  );
}
