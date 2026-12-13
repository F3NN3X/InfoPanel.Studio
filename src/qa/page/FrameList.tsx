import { ArrowLeft } from "lucide-react";
import { cn } from "@/lib/utils";
import { SURFACES, type Finding, type Frame } from "@/qa/engine";
import type { ListStatus } from "./filters";
import { StatusShape } from "./StatusShape";

/** One row of a frame list: a frame the canvas draws, with the mark for what its checks found. */
export interface FrameRow {
  key: string;
  name: string;
  /** What follows the name, in mono: the surface's px, the zone's span. */
  meta: string;
  /** What the row's second line says, if any (a zone's widget). */
  sub?: string;
  status: ListStatus;
  /** Open issues and flags on it. */
  found: number;
}

export interface FrameGroup {
  id: string;
  name: string;
  rows: readonly FrameRow[];
}

const STATUS_NAME: Readonly<Record<ListStatus, string>> = { error: "has issues", warn: "has flags", note: "has open notes", unsettled: "read before it settled", ok: "checked clean", unchecked: "not checked yet" };

/** A frame's status from what the page holds on it: an open issue is red, a flag amber, an open note the accent; checked and none of these is clean. */
export function frameStatus(frame: Frame, findings: readonly Finding[], checked: boolean): { status: ListStatus; found: number } {
  if (frame.placeholder || frame.below) return { status: "unchecked", found: 0 };
  const open = findings.filter((f) => f.frameKey === frame.key && f.status !== "fixed" && !f.accepted);
  const real = open.filter((f) => f.kind !== "note" && f.kind !== "unsettled");
  const status: ListStatus = real.some((f) => f.severity === "error") ? "error" : real.some((f) => f.severity === "warn") ? "warn" : open.some((f) => f.kind === "note") ? "note" : checked ? "ok" : "unchecked";
  return { status, found: real.length };
}

/** The surfaces by kind: the page rails, the alerts, the toast and the island in each state. */
export function surfaceGroups(frames: readonly Frame[], status: (f: Frame) => { status: ListStatus; found: number }): FrameGroup[] {
  const kind = (id: string) => (id.startsWith("rail") ? "Page rail" : id.startsWith("island") ? "Island" : id === "alerts" ? "Alerts" : "Toast");
  const groups = new Map<string, FrameRow[]>();
  for (const f of frames) {
    const s = SURFACES.find((x) => x.id === f.surface);
    if (!s) continue;
    const k = kind(s.id);
    // the kind heads the group: the row says what is particular to it
    const name = k === "Island" ? s.id.replace(/^island-/, "") : k === "Page rail" ? s.name.replace(/^page rail · /, "") : s.name.replace(/^(alerts|toast) · /, "");
    groups.set(k, [...(groups.get(k) ?? []), { key: f.key, name: name[0].toUpperCase() + name.slice(1), meta: `${Math.round(f.px.w)}×${Math.round(f.px.h)}`, ...status(f) }]);
  }
  return [...groups].map(([name, rows]) => ({ id: name, name: name === "Island" ? `Island · ${rows.length} states` : name, rows }));
}

/** The zones of a page, one row each: its widget, its span and what its checks found. */
export function zoneGroups(frames: readonly Frame[], title: (widget: string) => string, status: (f: Frame) => { status: ListStatus; found: number }): FrameGroup[] {
  return [{ id: "zones", name: "", rows: frames.map((f) => ({ key: f.key, name: title(f.widget), meta: `${f.span.cols}×${f.span.rows}`, ...(f.placeholder ? { sub: "placeholder: not a widget here" } : {}), ...status(f) })) }];
}

interface FrameListProps {
  /** What the card is: "Surfaces" or "Zones on this page". */
  title: string;
  /** Under the title, a line saying what the rows are. */
  about: string;
  groups: readonly FrameGroup[];
  selected: string;
  onSelect: (key: string) => void;
  /** The way back to the widget list. */
  back: { label: string; onClick: () => void };
  /** Under the list. */
  foot?: string;
  kind: "surfaces" | "zones";
}

/**
 * A canvas's list card, in the place of the widget list where the canvas is not about one widget: Surfaces lists the app's surfaces by kind,
 * Screen the zones of the page shown. Each row has the status shape, the name, and the px or span in mono; a click selects its frame.
 */
export function FrameList({ title, about, groups, selected, onSelect, back, foot, kind }: FrameListProps) {
  const rows = groups.flatMap((g) => g.rows);
  const checked = rows.filter((r) => r.status !== "unchecked").length;
  return (
    <nav aria-label={title} data-qa2-frame-list={kind} className="flex min-h-0 w-64 shrink-0 flex-col rounded-xl border border-ui-subtle bg-ui-panel">
      <div className="px-3 pb-2 pt-3">
        <button type="button" data-qa2-list-back="" title="Back to the widget list (Sizes)" onClick={back.onClick} className="mb-2 inline-flex h-6 items-center gap-1 rounded-ui-sm px-1 text-micro text-ui-2 hover:bg-ui-hover hover:text-ui-1 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ui-accent">
          <ArrowLeft aria-hidden className="h-3.5 w-3.5" strokeWidth={1.5} />
          {back.label}
        </button>
        <p className="flex h-5.5 items-center gap-1.5 px-1 text-micro font-medium uppercase tracking-wider text-ui-3">
          {title}
          <span className="font-ui-mono normal-case text-ui-hint">{rows.length}</span>
          <span className="ml-auto font-ui normal-case tracking-normal">{checked} checked</span>
        </p>
        <p className="px-1 pt-1 text-micro leading-normal text-ui-3">{about}</p>
      </div>
      <div data-qa2-list="" className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {groups.map((g) => (
          <div key={g.id} data-qa2-frame-group={g.id}>
            {g.name && <p className="mt-1.5 flex h-7 items-center px-2 text-micro font-medium text-ui-2">{g.name}</p>}
            {g.rows.map((r) => (
              <button key={r.key} type="button" data-qa2-frame-row={r.key} data-qa2-status={r.status} aria-current={r.key === selected ? "true" : undefined} title={`${r.name} · ${r.sub ?? STATUS_NAME[r.status]}`} onClick={() => onSelect(r.key)} className={cn("flex min-h-7 w-full items-center gap-2 rounded-ui-sm border px-2 text-left text-caption", r.key === selected ? "border-ui-edge bg-ui-raised font-medium text-ui-1" : "border-transparent text-ui-2 hover:bg-ui-hover hover:text-ui-1")}>
                <span className="flex w-3 shrink-0 justify-center">
                  <StatusShape status={r.status} label={STATUS_NAME[r.status]} />
                </span>
                <span className="min-w-0 flex-1 truncate">{r.name}</span>
                {r.found > 0 && <span aria-hidden className="shrink-0 font-ui-mono text-nano text-ui-3">{r.found}</span>}
                <span className="shrink-0 font-ui-mono text-micro text-ui-hint">{r.meta}</span>
              </button>
            ))}
          </div>
        ))}
        {!rows.length && <p className="px-2 pt-3 text-caption text-ui-3">Nothing drawn yet.</p>}
      </div>
      {foot && <p className="border-t border-ui-subtle px-3.5 py-2.5 text-micro leading-normal text-ui-3">{foot}</p>}
    </nav>
  );
}
