import type { RefObject } from "react";
import { Search, StickyNote } from "lucide-react";
import { FIELD_BOX } from "@/components/ui/field";
import { Kbd } from "@/components/ui/kbd";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";
import type { Section } from "@/qa/data/catalog";
import { countsText, dotOf, type ListSort, type ListStatus, type StatusCounts } from "./filters";
import { STATUS_DOT } from "./tone";

const STATUS_NAME: Readonly<Record<ListStatus, string>> = { error: "has issues", warn: "has flags", note: "has open notes", unsettled: "read before it settled", ok: "checked clean", unchecked: "not checked yet" };

interface WidgetListProps {
  sections: readonly Section[];
  query: string;
  onQuery: (q: string) => void;
  search: RefObject<HTMLInputElement | null>;
  current: string;
  status: (id: string) => ListStatus;
  /** What each row counts, for its dot (red: issues; amber: flags), its note marker and its tooltip; unset: the row says its status only. */
  counts?: (id: string) => StatusCounts | undefined;
  sort: ListSort;
  onSort: (sort: ListSort) => void;
  onPick: (id: string) => void;
}

/**
 * The widgets by category or, sorted (`sortSections`), the ones with the most findings first; searchable (`/`), each with a dot for what its checked frames
 * found (red: unaccepted issues; amber: flags), a marker for open notes and a tooltip with the counts; j/k step through what is listed.
 */
export function WidgetList({ sections, query, onQuery, search, current, status, counts, sort, onSort, onPick }: WidgetListProps) {
  const row = (m: Section["mods"][number]) => {
    const st = status(m.id);
    const c = counts?.(m.id);
    // the dot is the counts' (a note is a marker, not a dot); a frame read before it settled stays its own ring
    const dot = c && st !== "unsettled" ? dotOf(c) : st;
    const tip = c ? countsText(c) : STATUS_NAME[st];
    const found = c ? c.issues + c.flags : 0;
    return (
      <button
        key={m.id}
        type="button"
        data-qa2-widget={m.id}
        data-qa2-status={st}
        data-qa2-dot={dot}
        aria-current={m.id === current ? "true" : undefined}
        onClick={() => onPick(m.id)}
        className={cn("flex h-7 w-full items-center justify-between gap-2 rounded-ui-sm px-2 text-left text-caption", m.id === current ? "bg-ui-active font-medium text-ui-1" : "text-ui-2 hover:bg-ui-hover hover:text-ui-1")}
      >
        <span className="min-w-0 truncate">{m.title}</span>
        <span className="flex shrink-0 items-center gap-1.5" title={tip}>
          {c && c.notes > 0 && <StickyNote aria-hidden data-qa2-note-marker={c.notes} className="h-3 w-3 text-ui-accent-icon" strokeWidth={2} />}
          {found > 0 && <span aria-hidden className="font-ui-mono text-nano text-ui-3">{found}</span>}
          <span role="img" aria-label={tip} className={cn("h-2 w-2 rounded-full", STATUS_DOT[dot])} />
        </span>
      </button>
    );
  };
  return (
    <nav aria-label="Widgets" className="flex min-h-0 flex-col border-r border-ui-subtle bg-ui-chrome">
      <div className="relative p-2">
        <Search aria-hidden className="pointer-events-none absolute left-4.5 top-4.5 h-3.5 w-3.5 text-ui-3" strokeWidth={1.75} />
        <input ref={search} type="search" spellCheck={false} aria-label="Search widgets" placeholder="Search" value={query} onChange={(e) => onQuery(e.target.value)} onKeyDown={(e) => {
            // Esc leaves the field and keeps the search (a search field's own Esc would clear it)
            if (e.key !== "Escape") return;
            e.preventDefault();
            e.currentTarget.blur();
          }} className={cn(FIELD_BOX, "h-7 w-full pl-7 pr-8 text-caption placeholder:text-ui-3")} />
        <Kbd className="pointer-events-none absolute right-4 top-3.75">/</Kbd>
      </div>
      {counts && (
        <div className="px-2 pb-1">
          <Segmented label="Order" size="field" stretch value={sort} onChange={onSort} options={[{ value: "category", label: "By category", title: "The widgets by category" }, { value: "findings", label: "Most findings", title: "The widgets with the most findings first" }]} />
        </div>
      )}
      <div data-qa2-list="" data-qa2-sort={sort} className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {sections.map((s) => (
          <div key={s.id}>
            {s.category && <p className="px-2 pb-1 pt-3 text-micro font-medium uppercase tracking-wider text-ui-3">{s.category}</p>}
            {s.mods.map(row)}
          </div>
        ))}
        {!sections.length && <p className="px-2 pt-3 text-caption text-ui-3">No widget matches.</p>}
      </div>
    </nav>
  );
}
