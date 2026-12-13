import { type CSSProperties, useLayoutEffect, useState } from "react";
import { useGeneral } from "@/hooks/use-general";
import { localeHour12 } from "@/lib/general";
import { hour12Of } from "@/modules/setting-readers";
import type { ModuleSettings } from "@/modules/types";
import { Widget, shell, get, num, rows, fmt, fmtDate, mix, ChartAxis, ChartYAxis, type ShellProps } from "../kit";
import { allDayTitles, hourMarks, nowFraction, placeEvents, railWindow, type RailEvent, type RailWindow } from "./layout";
import { forecastDay, weatherBand, type BandPoint } from "./weather-band";
import { useExtras, useInStudio, useNow } from "../time-hooks";
import { DayBoard } from "./DayBoard";
import { meta } from "./meta";

export { meta };

export interface DayPlannerProps extends ShellProps {
  look?: ModuleSettings;
  /** Hours the rail covers, from the hour before now. */
  hours?: number;
  orientation?: "auto" | "vertical" | "horizontal";
  showWeather?: boolean;
  /** Yr container slug; empty = the first. */
  location?: string;
  units?: "C" | "F";
  clock?: "auto" | "12" | "24";
}

const RAIN = "#38bdf8";

interface Weather {
  band: BandPoint[] | null;
  /** Whether a weather source exists at all. */
  present: boolean;
}

function weatherOf(d: ShellProps["data"], location: string | undefined, win: RailWindow, now: number): Weather {
  const slug = location || Object.keys(d || {}).map((k) => k.match(/^plugins\.yr-weather-plugin\.([^.]+)\.temp$/)?.[1]).find(Boolean);
  if (!slug) return { band: null, present: false };
  const base = `plugins.yr-weather-plugin.${slug}`;
  const days = rows(get(d, `${base}.forecast`)).flatMap(([date, , range, mm]) => {
    const day = forecastDay(date ?? "", range ?? "", mm ?? "");
    return day ? [day] : [];
  });
  return { band: weatherBand(win, now, { temp: num(get(d, `${base}.temp`)), rain: num(get(d, `${base}.rain`)), days }), present: true };
}

const hourLabel = (hour: number, h12: boolean) => (h12 ? `${hour % 12 || 12}${hour < 12 ? "a" : "p"}` : String(hour).padStart(2, "0"));

/** The label of a midnight mark: the weekday. */
const dayName = (at: number) => fmtDate(new Date(at), "weekday");

/** The time rail, or the `board` layout the zone's Look or Layout pick names (`meta.layouts`). */
export default function DayPlanner(p: DayPlannerProps) {
  return p.lookLayout === "board" ? <DayBoard {...p} /> : <TimeRail {...p} />;
}

function TimeRail(p: DayPlannerProps) {
  const { locale } = useGeneral();
  const studio = useInStudio();
  const calendar = useExtras().calendar;
  const now = useNow(60_000);
  // the rail's height, measured: a horizontal rail's event draws the lines its lane holds (a 2-row zone's lane holds the title, not
  // the time under it); unmeasured (a server render), every event draws as before
  const [rail, setRail] = useState<HTMLDivElement | null>(null);
  const [railH, setRailH] = useState<number>();
  useLayoutEffect(() => {
    if (!rail) return;
    // read before the first paint, so a 2-row rail never draws a time line it then drops
    setRailH(rail.clientHeight);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setRailH(rail.clientHeight));
    ro.observe(rail);
    return () => ro.disconnect();
  }, [rail]);
  const win = railWindow(now, p.hours ?? 12);
  const events: RailEvent[] = calendar.events;
  const placed = placeEvents(events, win);
  const allDay = allDayTitles(events, win);
  const weather = p.showWeather === false ? { band: null, present: true } : weatherOf(p.data, p.location, win, now);
  const h12 = hour12Of(p.clock) ?? localeHour12(locale);
  const timeText = (ms: number) => new Date(ms).toLocaleTimeString(locale || undefined, { hour: "numeric", minute: "2-digit", hour12: h12 });
  const nowAt = nowFraction(now, win);
  const upcoming = events.filter((e) => !e.allDay && e.end > now).sort((a, b) => a.start - b.start)[0];
  const summary = { label: "Next", value: upcoming ? timeText(upcoming.start) : "–", sub: upcoming ? upcoming.title : calendar.configured ? "Nothing planned" : "No calendar", icon: "timeline", kind: "text" as const, idle: upcoming ? undefined : calendar.configured ? "No events today" : "No calendar" };

  const hints = studio
    ? [!calendar.configured && "No calendar yet. Add an ICS link under Settings › Connections.", p.showWeather !== false && !weather.present && "No weather: add the Yr weather plugin."].filter((x): x is string => !!x)
    : [];
  const temps = weather.band?.map((b) => b.temp) ?? [];
  const lo = Math.min(...temps);
  const hi = Math.max(...temps);
  const unit = (c: number) => fmt(p.units === "F" ? (c * 9) / 5 + 32 : c, 0);

  return (
    <Widget {...shell(p)} title={p.title ?? "Day planner"} icon="timeline" showHeader={p.showHeader} compact={(box) => (box.shape === "tile" ? summary : undefined)} studio={summary}>
      {({ w, h }) => {
        const horizontal = p.orientation === "horizontal" || ((p.orientation ?? "auto") === "auto" && w >= h * 1.5);
        const head = (allDay.length > 0 ? 20 : 0) + (hints.length > 0 && h >= 90 ? 30 : 0) + (weather.band && h >= 100 ? 18 : 0);
        // a vertical rail starts 8px down so the first hour label is not cut by the top edge
        const railLen = horizontal ? w - 4 : h - head - 12;
        const marks = hourMarks(win, Math.max(2, Math.floor(railLen / (horizontal ? 34 : 24))), now);
        // The rail axis: `along` is the time (0-1), laid out down or across.
        const along = (f: number) => `${f * 100}%`;
        const box = (from: number, to: number, lane: number, lanes: number): CSSProperties =>
          horizontal
            ? { left: along(from), width: along(to - from), top: `${(lane / lanes) * 100}%`, height: `${100 / lanes}%` }
            : { top: along(from), height: along(to - from), left: `${(lane / lanes) * 100}%`, width: `${100 / lanes}%` };
        const point = (a: number, across: number) => (horizontal ? `${a * 100},${100 - across}` : `${across},${a * 100}`);
        const span = hi - lo || 1;
        // The hour labels, one axis for both orientations: down the left of the plot, or along the bottom under it.
        const axisTicks = marks.map((m) => ({ at: m.fraction * 100, label: m.hour === 0 && m.day >= 1 ? dayName(m.at) : hourLabel(m.hour, h12) }));
        const frac = (at: number) => (at - win.start) / (win.end - win.start);
        return (
          <div data-part="body" className="flex h-full min-h-0 min-w-0 flex-col gap-1">
            {allDay.length > 0 && <div className="truncate text-micro leading-5 text-[color:var(--w-muted)]">All day · {allDay.join(", ")}</div>}
            {hints.length > 0 && h >= 90 && <div className="line-clamp-2 text-micro leading-3.5 text-[color:var(--w-faint)]">{hints.join(" ")}</div>}
            {weather.band && h >= 100 && (
              <div className="flex items-center gap-2 text-micro leading-4.5 text-[color:var(--w-muted)]">
                <span className="tabular-nums">
                  {unit(lo)}° to {unit(hi)}°{p.units === "F" ? "F" : "C"}
                </span>
                <span data-theme-data="rain" className="inline-block h-1.5 w-3 rounded-sm" style={{ background: RAIN, opacity: 0.7 }} />
                <span>rain</span>
              </div>
            )}
            <div className={`flex min-h-0 flex-1 ${horizontal ? "flex-col" : "flex-row pt-2"}`}>
              {!horizontal && <ChartYAxis ticks={axisTicks} className="w-7" />}
              <div ref={setRail} className="relative min-h-0 min-w-0 flex-1 overflow-hidden rounded-md" style={{ background: "var(--w-track)" }}>
                {weather.band && (
                  <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden>
                    <polygon
                      points={`${point(frac(weather.band[0].at), 0)} ${weather.band.map((b) => point(frac(b.at), 20 + ((b.temp - lo) / span) * 55)).join(" ")} ${point(frac(weather.band[weather.band.length - 1].at), 0)}`}
                      fill="var(--w-accent)"
                      opacity={0.14}
                    />
                    <polyline points={weather.band.map((b) => point(frac(b.at), 20 + ((b.temp - lo) / span) * 55)).join(" ")} fill="none" stroke="var(--w-accent)" strokeWidth={1.5} opacity={0.55} vectorEffect="non-scaling-stroke" />
                    {weather.band.map((b) =>
                      b.rain > 0.02 ? (
                        <polygon key={b.at} points={`${point(frac(b.at) - 0.5 / (weather.band!.length - 1), 100)} ${point(frac(b.at) + 0.5 / (weather.band!.length - 1), 100)} ${point(frac(b.at) + 0.5 / (weather.band!.length - 1), 100 - b.rain * 22)} ${point(frac(b.at) - 0.5 / (weather.band!.length - 1), 100 - b.rain * 22)}`} fill={RAIN} opacity={0.45} shapeRendering="crispEdges" />
                      ) : null
                    )}
                  </svg>
                )}
                {marks.map((m) => (
                  <span key={m.at} className="absolute" style={horizontal ? { left: along(m.fraction), top: 0, bottom: 0, width: 1, background: m.hour === 0 && m.day >= 1 ? "var(--w-faint)" : "var(--w-track)" } : { top: along(m.fraction), left: 0, right: 0, height: 1, background: m.hour === 0 && m.day >= 1 ? "var(--w-faint)" : "var(--w-track)" }} />
                ))}
                {placed.map(({ event, from, to, lane, lanes }) => {
                  const len = (to - from) * railLen;
                  // a 14 px line each, inside the event's 1 px edge
                  const timed = !horizontal || railH === undefined || railH / lanes - 2 >= 28;
                  return (
                    <div key={event.id} className="absolute p-px" style={box(from, to, lane, lanes)} title={`${event.title} · ${timeText(event.start)}`}>
                      <div className="h-full w-full overflow-hidden rounded-5 px-1.5 text-micro leading-3.5" style={{ background: mix(30, "var(--w-track)"), borderLeft: "3px solid var(--w-accent)", color: "var(--w-fg)" }}>
                        {(!horizontal || len >= 44) && <div className={horizontal ? "truncate" : len >= 28 ? "line-clamp-2" : "truncate"}>{event.title}</div>}
                        {timed && len >= (horizontal ? 70 : 40) && <div className="truncate text-micro text-[color:var(--w-muted)]">{timeText(event.start)}</div>}
                      </div>
                    </div>
                  );
                })}
                {nowAt !== null && (
                  <span className="absolute" style={{ ...(horizontal ? { left: along(nowAt), top: 0, bottom: 0, width: 2 } : { top: along(nowAt), left: 0, right: 0, height: 2 }), background: "var(--w-accent)", boxShadow: "0 0 6px var(--w-accent)" }} />
                )}
                {calendar.configured && placed.length === 0 && allDay.length === 0 && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-[color:var(--w-muted)]">Nothing planned</div>
                )}
              </div>
              {horizontal && <ChartAxis ticks={axisTicks} centred className="mt-1 shrink-0" />}
            </div>
          </div>
        );
      }}
    </Widget>
  );
}
