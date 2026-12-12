import { useGeneral } from "@/hooks/use-general";
import { hour12Of } from "@/modules/setting-readers";
import type { ModuleSettings } from "@/modules/types";
import { lowStrip, seriesColour, Widget, shell, get, num, hue, pretty, sensorLabel, Num, RingStack, TONES, type ShellProps } from "../kit";
import { packMarks } from "../core/t3-tokens";
import { dayFraction, nextEvent, rangeFraction, secondFraction, untilText, weekFraction, yearFraction } from "./fractions";
import { PriorityRow } from "../core/PriorityRow";
import { useExtras, useNow } from "../time-hooks";
import { meta } from "./meta";

export { meta };

export interface RadialClockStackProps extends ShellProps {
  look?: ModuleSettings;
  span?: "year" | "week";
  /** The sensor key of the third ring; empty = no ring. */
  sensor?: string;
  sensorMin?: number;
  sensorMax?: number;
  /** An outer ring for the second; ticks once a second. */
  showSeconds?: boolean;
  /** The next-event ring, when a calendar is set up. */
  showEvent?: boolean;
  /** How many minutes before an event its ring starts to fill. */
  horizon?: number;
  /** 0 = Sunday, 1 = Monday (default). */
  weekStart?: number;
  clock?: "auto" | "12" | "24";
}

interface RingRow {
  key: string;
  label: string;
  value: string;
  v: number;
  color: string;
}

const pct = (f: number) => `${Math.round(f * 100)}%`;

/** One short grid row: the time's px and the gap between items (the priority row measures the rest). */
const ROW_TIME_PX = 18;
const ROW_GAP = 16;
/** The room (px, estimated) the labels row needs beside the rings and the time: a 1x1 tile has none, and a row squeezed to nothing draws nothing. */
const ROW_MIN_ROOM = 24;

export default function RadialClockStack(p: RadialClockStackProps) {
  const { locale } = useGeneral();
  const calendar = useExtras().calendar;
  const secs = p.showSeconds === true;
  const now = useNow(secs ? 1000 : 60_000);
  const next = nextEvent(now, calendar.events, p.horizon ?? 120);
  const sensor = p.sensor ?? "";
  const span = p.span ?? "year";

  const marks = packMarks(p);
  const rows: RingRow[] = [
    ...(secs ? [{ key: "s", label: "Second", value: String(new Date(now).getSeconds()), v: secondFraction(now) * 100, color: seriesColour(marks, 3, hue(-60)) }] : []),
    { key: "d", label: "Day", value: pct(dayFraction(now)), v: dayFraction(now) * 100, color: "var(--w-accent)" },
    span === "week"
      ? { key: "w", label: "Week", value: pct(weekFraction(now, p.weekStart ?? 1)), v: weekFraction(now, p.weekStart ?? 1) * 100, color: seriesColour(marks, 2, hue(55)) }
      : { key: "y", label: "Year", value: pct(yearFraction(now)), v: yearFraction(now) * 100, color: seriesColour(marks, 2, hue(55)) },
    ...(sensor
      ? [
          {
            key: "x",
            label: sensorLabel(sensor, p.names, pretty(sensor.split(".").pop() ?? sensor)),
            value: get(p.data, sensor, "–"),
            v: rangeFraction(num(get(p.data, sensor)), p.sensorMin ?? 0, p.sensorMax ?? 100) * 100,
            color: seriesColour(marks, 4, hue(130)),
          },
        ]
      : []),
    ...(calendar.configured && p.showEvent !== false ? [{ key: "e", label: "Next", value: untilText(next.minutes), v: next.fraction * 100, color: TONES.warn }] : []),
  ];

  const time = new Date(now).toLocaleTimeString(locale || undefined, { hour: "numeric", minute: "2-digit", hour12: hour12Of(p.clock) });
  const dayPct = dayFraction(now);
  const summary = { label: time, value: pct(dayPct), sub: "of the day", kind: "ring" as const, pct: dayPct * 100 };

  return (
    <Widget {...shell(p)} title={p.title ?? "Rings"} icon="donut_large" showHeader={p.showHeader} compact={(box) => (box.shape === "tile" ? summary : undefined)} studio={summary}>
      {({ w, h, outerH }) => {
        const n = rows.length;
        const step = Math.min(11, 30 / n);
        const thickness = step * 0.6;
        // one short grid row: small rings, the time beside them, then each ring's label and value on the same line; the rings' order
        // is their priority (the first is an alert), so the ones past the width drop from the end
        if (lowStrip(outerH)) {
          return (
            <div className="flex h-full min-w-0 items-center gap-4">
              <RingStack rings={rows.map((r) => ({ v: r.v, color: r.color }))} thickness={thickness} gap={step * 0.4} className="shrink-0" style={{ width: h, height: h }} />
              <Num className="shrink-0 whitespace-nowrap leading-none" weight={600} style={{ fontSize: ROW_TIME_PX }}>
                {time}
              </Num>
              {w - h - 2 * ROW_GAP - time.length * ROW_TIME_PX * 0.6 >= ROW_MIN_ROOM && (
              <PriorityRow
                className="h-full min-w-0 flex-1"
                gap={ROW_GAP}
                items={rows.map((r, i) => ({
                  key: r.key,
                  label: `${r.label} ${r.value}`,
                  priority: rows.length - i,
                  // the first ring's label truncates rather than leave the row empty
                  alert: i === 0,
                  node: (
                    <span className="flex items-center gap-1.5 whitespace-nowrap text-xs">
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: r.color }} />
                      <span className="text-[color:var(--w-muted)]">{r.label}</span>
                      <span className="tabular-nums">{r.value}</span>
                    </span>
                  ),
                }))}
              />
              )}
            </div>
          );
        }
        const side = Math.max(0, Math.min(h, w));
        const legend = w >= h * 1.7 && w - h >= 150;
        const ringSide = legend ? h : side;
        // the time sits in the hole: about 36% of the side across
        const timePx = Math.max(10, Math.min(ringSide * 0.14, (ringSide * 0.36) / (time.length * 0.55)));
        return (
          <div className="flex h-full min-w-0 items-center justify-center gap-4">
            <RingStack rings={rows.map((r) => ({ v: r.v, color: r.color }))} thickness={thickness} gap={step * 0.4} className="shrink-0" style={{ width: ringSide, height: ringSide }}>
              <Num className="whitespace-nowrap leading-none" weight={600} style={{ fontSize: timePx }}>
                {time}
              </Num>
            </RingStack>
            {legend && (
              <ul className="flex min-w-0 flex-col gap-1.5 text-xs">
                {rows.map((r) => (
                  <li key={r.key} className="flex min-w-0 items-center gap-2">
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: r.color }} />
                    <span className="min-w-0 flex-1 truncate text-[color:var(--w-muted)]">{r.label}</span>
                    <span className="shrink-0 tabular-nums">{r.value}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      }}
    </Widget>
  );
}
