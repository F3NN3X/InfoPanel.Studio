import type { ModuleSettings } from "@/modules/types";
import { Widget, shell, Num, fitRows, roomy, useIpTag, type ShellProps } from "../kit";
import { useNow } from "../time-hooks";
import { CalendarNav } from "./CalendarNav";
import { todayOf } from "./date";
import { meta } from "./meta";

export { meta };

const M = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const W = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export interface CalendarProps extends ShellProps {
  look?: ModuleSettings;
  /** 0 = Sunday, 1 = Monday (default). */
  weekStart?: number;
}

// Today's pill: the card's text on its accent (`--w-accent-on`: white or near-black, whichever reads by contrast). A lightness cut-off
// put white on orange and violet accents at about 3:1.
const TODAY = { background: "var(--w-accent)", color: "var(--w-accent-on)" };

/** The weekday letters' row at 4x4, px. */
const HEAD_H = 20;

/** The 2x2 layout's day line and the gap under it, px: the month grid takes the rest. */
const DAY_LINE_H = 56;

/** Whether the month grid fits the 2x2 layout under its day line: the weekday letters and six weeks (the longest month, so it does not change with the month) at 18 px rows. */
export const monthFits = (h: number): boolean => fitRows(h - DAY_LINE_H, 18, 2) >= 7;

/** A 2x2 tile (200 to 240px square) draws the day and the week itself; the summary views keep every other tile, however large the Summary card setting makes it. */
export const drawsOwnTile = (w: number, h: number): boolean => w >= 200 && h >= 200 && w < 240 && h < 240;

/** The seven days of the week holding `date`, the week starting on `weekStart` (0 = Sunday). */
export const weekOf = (date: Date, weekStart: number): Date[] => {
  const back = (date.getDay() - weekStart + 7) % 7;
  return Array.from({ length: 7 }, (_, i) => new Date(date.getFullYear(), date.getMonth(), date.getDate() - back + i));
};

/** The standard layout, or the one the zone's Look or Layout pick names (`meta.layouts`). */
export default function Calendar(p: CalendarProps) {
  return p.lookLayout === "grid-nav" ? <CalendarNav {...p} /> : <MonthCalendar {...p} />;
}

function MonthCalendar(p: CalendarProps) {
  const { day, month: mon, year: yr } = todayOf(useNow(60_000));
  const date = new Date(yr, mon - 1, day);
  const ws = p.weekStart ?? 1;
  const first = (new Date(yr, mon - 1, 1).getDay() - ws + 7) % 7;
  const len = new Date(yr, mon, 0).getDate();
  const cells: (number | null)[] = [...Array(Number.isFinite(first) ? first : 0).fill(null), ...Array.from({ length: Number.isFinite(len) ? len : 0 }, (_, i) => i + 1)];
  const week = Math.ceil((date.getTime() - new Date(yr, 0, 1).getTime()) / 864e5 / 7);
  const tag = useIpTag();
  const weeks = Math.ceil(cells.length / 7);
  return (
    <Widget {...shell(p)} title={p.title} showHeader={false} compact={(box) =>
      // a 2x2 draws the day and the week itself (below); smaller tiles keep the summary
      drawsOwnTile(box.w, box.h) ? undefined : { label: W[date.getDay()], value: day, sub: `${M[mon - 1]} ${yr}`, kind: "value" as const, icon: "calendar_today" }
    }>
      {({ size, w, h }) => {
        // 4x4: rows are sized from the cell (28 to 52px) so the month fills the box
        const room = roomy(w, h);
        const rowH = Math.min(52, Math.max(28, Math.floor((h - 24 - HEAD_H - weeks * 2) / weeks)));
        const weekStrip = (
            <div className="grid min-w-0 grid-cols-7 gap-0.5 text-center">
              {weekOf(date, ws).map((x) => (
                <div key={x.getTime()} className="flex min-w-0 flex-col items-center gap-0.5">
                  {h >= 40 && <span className="text-micro font-medium leading-3 text-[color:var(--w-faint)]">{W[x.getDay()][0]}</span>}
                  <span
                    className={`flex h-6 w-full max-w-8 items-center justify-center rounded-md text-micro tabular-nums ${x.getDate() === day ? "font-semibold text-w-ink" : "text-[color:var(--w-fg)]"}`}
                    style={x.getDate() === day ? TODAY : undefined}
                  >
                    {x.getDate()}
                  </span>
                </div>
              ))}
            </div>
        );
        const monthGrid = (
          <div className={room ? "grid min-h-0 grid-cols-7 gap-0.5 text-center text-micro" : "grid min-h-0 flex-1 grid-cols-7 gap-0.5 text-center text-micro"} style={room ? { gridTemplateRows: `${HEAD_H}px repeat(${weeks}, ${rowH}px)`, alignContent: "start", containerType: "inline-size" } : { gridAutoRows: "minmax(0,1fr)", maxHeight: "21rem" }}>
            {Array.from({ length: 7 }, (_, i) => (
              <span key={`h${i}`} className="text-micro font-medium text-[color:var(--w-faint)]">
                {W[(i + ws) % 7][0]}
              </span>
            ))}
            {cells.map((c, i) => (
              <span
                key={i}
                className={`flex items-center justify-center rounded-md tabular-nums ${c === day ? "font-semibold text-w-ink" : c ? "text-[color:var(--w-fg)]" : ""}`}
                style={c === day ? (room ? { ...TODAY, height: `min(${rowH - 4}px, calc(100cqw / 7 - 2px))`, aspectRatio: "1", alignSelf: "center", justifySelf: "center" } : TODAY) : undefined}
              >
                {c ?? ""}
              </span>
            ))}
          </div>
        );
        // 2x2: the weekday and month with the day right-aligned beside them; under them the month where it fits (a 2x7), else the week
        if (!room && w > 0 && w < 300 && h >= 140)
          return (
            <div className="flex h-full min-w-0 flex-col gap-3">
              <div className="flex min-w-0 items-start justify-between gap-2">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate text-sm font-medium" style={{ color: "color-mix(in oklab, var(--w-accent) 60%, var(--w-fg))" }}>{W[date.getDay()]}</span>
                  <span className="truncate text-xs text-[color:var(--w-muted)]">{M[mon - 1]} {yr} · W{week}</span>
                </div>
                <Num className="shrink-0 text-[44px] font-semibold leading-none tracking-tight">{day}</Num>
              </div>
              {monthFits(h) ? monthGrid : weekStrip}
            </div>
          );
        return h > 0 && h < 120 ? (
          <div className="flex h-full min-w-0 items-center gap-4">
            {w > 300 && (
              <div className="flex shrink-0 flex-col leading-none">
                <span className="text-micro font-medium" style={{ color: "color-mix(in oklab, var(--w-accent) 60%, var(--w-fg))" }}>{W[date.getDay()]}</span>
                <Num className="text-3xl font-semibold leading-none tracking-tight">{day}</Num>
                <span className="mt-0.5 whitespace-nowrap text-micro text-[color:var(--w-muted)]">
                  {M[mon - 1]} · W{week}
                </span>
              </div>
            )}
            <div className="min-w-0 flex-1">{weekStrip}</div>
          </div>
        ) : (
        <div data-part="body" className="flex h-full gap-5">
          {(size === "lg" || w > 420) && (
            <div className={`flex shrink-0 flex-col ${room ? "gap-4" : "justify-between"}`}>
              <div className="flex flex-col gap-0.5">
                <span {...tag("date", { kind: "clock", format: "dddd" })} className="text-sm font-medium" style={{ color: "color-mix(in oklab, var(--w-accent) 60%, var(--w-fg))" }}>{W[date.getDay()]}</span>
                {room && <span className="text-sm text-[color:var(--w-muted)]">{M[mon - 1]} {yr} · W{week}</span>}
              </div>
              <Num ip={tag("date", { kind: "clock", format: "%d" })} className={`${room ? "text-[64px]" : "text-7xl"} font-semibold leading-none tracking-tight`}>{day}</Num>
              {!room && (
                <span className="text-sm text-[color:var(--w-muted)]">
                  {M[mon - 1]} {yr} · W{week}
                </span>
              )}
            </div>
          )}
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <span {...tag("date", { kind: "clock", format: "MMMM" })} className="text-xs font-semibold text-[color:var(--w-fg)]">{M[mon - 1]}</span>
            {monthGrid}
          </div>
        </div>
        );
      }}
    </Widget>
  );
}
