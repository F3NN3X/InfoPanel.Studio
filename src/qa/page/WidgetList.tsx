import { useEffect, useState, type RefObject } from "react";
import { defaultSize } from "@/components/studio/widget-presets";
import { ChevronDown, ChevronRight, Search, StickyNote } from "lucide-react";
import { FIELD_BOX } from "@/components/ui/field";
import { Kbd } from "@/components/ui/kbd";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";
import type { Section } from "@/qa/data/catalog";
import { countsText, rowDot, tallyOf, type ListSort, type ListStatus, type StatusCounts } from "./filters";
import { StatusShape } from "./StatusShape";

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

const LEGEND: readonly (readonly [ListStatus, string])[] = [["error", "Issues"], ["warn", "Flags"], ["note", "Notes"], ["unsettled", "Unsettled"], ["ok", "Clean"], ["unchecked", "Not checked"]];

/**
 * The widgets by category (collapsible groups) or, sorted (`sortSections`), the ones with the most findings first; searchable (`/`), each row with
 * a mark for what its checked frames found (a red square: unaccepted issues; an amber diamond: flags), a marker for open notes, a tooltip with the
 * counts and its default size; j/k step through what is listed. The legend at the foot counts the marks.
 */
export function WidgetList({ sections, query, onQuery, search, current, status, counts, sort, onSort, onPick }: WidgetListProps) {
  // the groups start collapsed but the current widget's, which opens whenever the widget changes (j/k, the top bar, a link); a group the owner
  // opened or closed stays so for the visit; a search opens them all
  const home = sections.find((s) => s.category && s.mods.some((m) => m.id === current))?.id;
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set(home ? [home] : []));
  useEffect(() => void (home && setOpened((o) => (o.has(home) ? o : new Set([...o, home])))), [home, current]);
  const mods = sections.flatMap((s) => s.mods);
  const tally = tallyOf(mods.map((m) => m.id), status, counts);
  const row = (m: Section["mods"][number]) => {
    const st = status(m.id);
    const c = counts?.(m.id);
    const dot = rowDot(st, c);
    const tip = c ? countsText(c) : STATUS_NAME[st];
    const found = c ? c.issues + c.flags : 0;
    const [cols, rows] = defaultSize(m.defaultSize, m.minCols ?? 1, m.minRows ?? 1);
    return (
      <button
        key={m.id}
        type="button"
        data-qa2-widget={m.id}
        data-qa2-status={st}
        data-qa2-dot={dot}
        aria-current={m.id === current ? "true" : undefined}
        onClick={() => onPick(m.id)}
        className={cn("flex h-7 w-full items-center gap-2 rounded-ui-sm border px-2 text-left text-caption", m.id === current ? "border-ui-edge bg-ui-raised font-medium text-ui-1" : "border-transparent text-ui-2 hover:bg-ui-hover hover:text-ui-1")}
      >
        <span title={tip} className="flex w-3 shrink-0 justify-center">
          <StatusShape status={dot} label={tip} />
        </span>
        <span className="min-w-0 flex-1 truncate">{m.title}</span>
        {c && c.notes > 0 && <StickyNote aria-hidden data-qa2-note-marker={c.notes} className="h-3 w-3 shrink-0 text-ui-accent-icon" strokeWidth={2} />}
        {found > 0 && <span aria-hidden className="shrink-0 font-ui-mono text-nano text-ui-3">{found}</span>}
        <span title={`Default size ${cols}×${rows}`} className="shrink-0 font-ui-mono text-micro text-ui-hint">{`${cols}×${rows}`}</span>
      </button>
    );
  };
  return (
    <nav aria-label="Widgets" className="flex min-h-0 w-64 shrink-0 flex-col rounded-xl border border-ui-subtle bg-ui-panel">
      <div className="px-3 pb-2 pt-3">
        <p className="mb-2 flex h-5.5 items-center gap-1.5 px-1 text-micro font-medium uppercase tracking-wider text-ui-3">
          Widgets
          <span className="font-ui-mono normal-case text-ui-hint">{tally.total}</span>
          {counts && <span className="ml-auto font-ui normal-case tracking-normal">{tally.checked} checked</span>}
        </p>
        <div className="relative">
          <Search aria-hidden className="pointer-events-none absolute left-2.5 top-2.25 h-3.5 w-3.5 text-ui-3" strokeWidth={1.5} />
          <input ref={search} type="search" spellCheck={false} aria-label="Search widgets" placeholder="Search widgets" value={query} onChange={(e) => onQuery(e.target.value)} onKeyDown={(e) => {
              // Esc leaves the field and keeps the search (a search field's own Esc would clear it)
              if (e.key !== "Escape") return;
              e.preventDefault();
              e.currentTarget.blur();
            }} className={cn(FIELD_BOX, "h-8 w-full pl-8 pr-8 text-caption placeholder:text-ui-3")} />
          <Kbd className="pointer-events-none absolute right-2 top-1.75">/</Kbd>
        </div>
      </div>
      {counts && (
        <div className="px-3 pb-2">
          <Segmented label="Order" size="field" stretch value={sort} onChange={onSort} options={[{ value: "category", label: "By category", title: "The widgets by category" }, { value: "findings", label: "Most findings", title: "The widgets with the most findings first" }]} />
        </div>
      )}
      <div data-qa2-list="" data-qa2-sort={sort} className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {sections.map((s) => {
          const open = !s.category || !!query.trim() || opened.has(s.id);
          const Chevron = open ? ChevronDown : ChevronRight;
          return (
            <div key={s.id}>
              {s.category && (
                <button type="button" aria-expanded={open} onClick={() => setOpened((o) => new Set(open ? [...o].filter((id) => id !== s.id) : [...o, s.id]))} className="mt-1 flex h-7 w-full items-center gap-1.5 rounded-ui-sm px-2 text-left text-micro font-medium text-ui-2 hover:bg-ui-hover hover:text-ui-1">
                  <Chevron aria-hidden className="h-3.5 w-3.5 text-ui-3" strokeWidth={1.5} />
                  {s.category}
                  <span className="ml-auto font-ui-mono text-ui-hint">{s.mods.length}</span>
                </button>
              )}
              {open && s.mods.map(row)}
            </div>
          );
        })}
        {!sections.length && <p className="px-2 pt-3 text-caption text-ui-3">No widget matches.</p>}
      </div>
      {counts && (
        <ul aria-label="Legend" data-qa2-legend="" className="grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-ui-subtle px-3.5 py-2.5 text-micro text-ui-3">
          {LEGEND.map(([st, name]) => (
            <li key={st} className="flex items-center gap-1.5">
              <StatusShape status={st} />
              {name}
              <span className="font-ui-mono text-ui-2">{tally[st]}</span>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}
