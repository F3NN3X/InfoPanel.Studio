import type { ReactNode } from "react";
import { Activity, Bot, ChevronRight, CircleArrowDown, Hand, History, Info, KeyRound, MonitorCog, PencilRuler, Plug, ScrollText, Server, SlidersHorizontal, SquareTerminal, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { PAGE_NAMES, type PageId } from "./model/search";

/** The pages' sidebar icons (the spec names Material ones; these are lucide's closest). */
export const PAGE_ICONS: Record<PageId, LucideIcon> = {
  general: SlidersHorizontal,
  server: Server,
  connections: Plug,
  agents: Bot,
  actions: SquareTerminal,
  touch: Hand,
  updates: CircleArrowDown,
  publishers: KeyRound,
  diagnostics: Activity,
  logs: ScrollText,
  about: Info,
  changelog: History,
  dashboard: MonitorCog,
  studio: PencilRuler,
};

export interface NavGroup {
  label: string;
  items: PageId[];
  /** The group starts closed (its pages are off by default or experimental); it opens when one of its pages is on show. */
  collapsed?: boolean;
}

export function NavGroupLabel({ children }: { children: ReactNode }) {
  return <div className="px-2.5 pb-1.5 pt-3 rail:hidden text-caption font-medium text-s-dim">{children}</div>;
}

/** A page in the sidebar; `children` are its indicators (a status dot, a count) and `status` says what they mean in words. */
export function NavItem({ id, on, onClick, status, children }: { id: PageId; on: boolean; onClick: () => void; status?: string; children?: ReactNode }) {
  const Icon = PAGE_ICONS[id];
  return (
    <button
      type="button"
      aria-current={on ? "page" : undefined}
      aria-description={status}
      onClick={onClick}
      title={PAGE_NAMES[id]}
      className={cn(
        "relative flex h-(--ui-h-field) w-full cursor-pointer items-center gap-2.5 rounded-lg border-0 px-2.5 text-left rail:justify-center rail:px-0 text-body font-medium",
        on ? "bg-s-nav-on text-s-t1 forced-colors:forced-color-adjust-none forced-colors:bg-[color:Highlight] forced-colors:text-[color:HighlightText]" : "bg-transparent text-s-t2 hover:bg-s-nav-hover"
      )}
    >
      <Icon className={cn("h-4.5 w-4.5", on ? "text-s-accent-text forced-colors:text-[color:HighlightText]" : "text-s-dim")} />
      <span className="flex-1 rail:sr-only">{PAGE_NAMES[id]}</span>
      <span className="flex items-center gap-2.5 rail:absolute rail:right-1 rail:top-1 rail:scale-75">{children}</span>
    </button>
  );
}

/** The label of a group that opens and closes (Advanced). */
export function NavGroupToggle({ open, onToggle, children }: { open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className="flex w-full cursor-pointer items-center gap-1 border-0 bg-transparent px-2.5 pb-1.5 pt-3 text-left text-caption font-medium text-s-dim hover:text-s-t2 rail:hidden"
    >
      <ChevronRight className={cn("h-3 w-3 shrink-0 transition-transform", open && "rotate-90")} aria-hidden="true" />
      {children}
    </button>
  );
}
