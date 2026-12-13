import { useSyncExternalStore } from "react";
import type { ModuleSettings } from "@/modules/types";
import { clockOf, leftOf, timer, type TimerState } from "@/lib/timer";
import { useNow } from "../time-hooks";
import { PriorityRow } from "../core/PriorityRow";
import { Widget, shell, lowStrip, Num, Bar, Icon, roomy, rowPx, FLUID_BOX, fluidAtMost, fluidOfWidth, fluidRamp, type ShellProps } from "../kit";
import { meta } from "./meta";

export { meta };

export interface TimerProps extends ShellProps {
  look?: ModuleSettings;
  /** The preset buttons, minutes (default 5, 15, 25). */
  presets?: number[];
  /** A pomodoro button (focus and break minutes). */
  pomodoro?: boolean;
  focusMin?: number;
  breakMin?: number;
}

const BTN =
  "flex h-11 max-h-full min-w-0 shrink-0 items-center justify-center gap-1 rounded-full border border-[color:var(--w-track)] px-2.5 text-caption font-semibold tabular-nums hover:bg-[color:var(--w-track)] active:scale-95";
/** The same chip in a 1x1 box (under `NARROW` px wide): 44 px at least each way, with 2 px gaps, so two sit side by side in 90 px. */
const BTN_NARROW =
  "flex h-11 max-h-full min-w-11 shrink-0 items-center justify-center gap-1 rounded-full border border-[color:var(--w-track)] px-1.5 text-caption font-semibold tabular-nums hover:bg-[color:var(--w-track)] active:scale-95";
/** The chip in a one-row strip (a card under 56 px): a touch target the card's height, less its padding, not the 44 px of a taller card. */
const BTN_LOW =
  "flex h-7 shrink-0 items-center justify-center gap-1 rounded-full border border-[color:var(--w-track)] px-2 text-caption font-semibold tabular-nums hover:bg-[color:var(--w-track)] active:scale-95";
const NARROW = 100;
/** A preset tile at 4x4: a touch target, not a chip. */
const TILE =
  "flex h-full min-h-25 min-w-0 flex-col items-center justify-center gap-1 rounded-2xl border border-[color:var(--w-track)] px-2 tabular-nums hover:bg-[color:var(--w-track)] active:scale-95";
/** A preset button's width with its gap, px (a "25m" chip). */
const CHIP_W = 52;
/** The preset chips' and the Pause / Stop buttons' height (`h-11`: a 44 px touch target), px; a button row and its gap are `ROW_H`. */
export const BTN_H = 44;
const ROW_H = 50;
/** The idle hero's size, px, and the room it takes with the gap under it. */
const IDLE_HERO_PX = 48;
const IDLE_HERO_H = IDLE_HERO_PX + 8;

/** The idle hero's size, px: 48, less where the clock text (5 characters, 8 for an hour or more) would not fit `w`. */
export const idleHeroPx = (text: string, w: number): number => (w > 0 ? Math.max(18, Math.min(IDLE_HERO_PX, Math.floor((w - 16) / (text.length * 0.62)))) : IDLE_HERO_PX);

/** "05:00": a duration as the idle hero reads it. */
const heroClock = (ms: number): string => clockOf(ms).replace(/^(\d):/, "0$1:");

/** "14:32": the clock time `minutes` from the minute `at` (minutes since the epoch). */
const endsAt = (at: number, minutes: number): string => new Date((at + minutes) * 60_000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

const useTimer = (): TimerState => useSyncExternalStore(timer.subscribe, timer.getState, timer.getState);

/** The preset buttons that fit `w` × `h`: whole rows only, so none is cut off (all before the box is measured). */
export function presetsThatFit(count: number, w: number, h: number): number {
  if (w <= 0 || h <= 0) return count;
  const narrow = w < NARROW;
  const gap = narrow ? 2 : 6;
  const perRow = Math.max(1, Math.floor((w + gap) / ((narrow ? 44 : CHIP_W - 6) + gap)));
  const rows = Math.max(1, Math.floor((h + gap) / ((narrow ? BTN_H : ROW_H - 6) + gap)));
  return Math.min(count, perRow * rows);
}

/**
 * The running clock's font size as a CSS length: fluid with the card's width (34 px at 220 up to 96 at 500, 26 flat in a tiny box), no more than the
 * width allows and what the box leaves under the Pause / Stop row (a button row and its gap are `ROW_H`) and the caption and bar. Read inside `FLUID_BOX`.
 */
export function runningClockSize(size: string, w: number, h: number): string {
  const tiny = size === "xs" || h < 70;
  return fluidAtMost(18, tiny ? 26 : fluidRamp(34, 220, 96, 500), fluidOfWidth(1 / 4.2, 8 / 4.2), h - (tiny ? ROW_H : rowPx(ROW_H, w, h) + 30));
}

export default function Timer(p: TimerProps) {
  const t = useTimer();
  const presets = p.presets?.length ? p.presets : [5, 15, 25];
  const focus = p.focusMin ?? 25;
  const brk = p.breakMin ?? 5;
  const left = leftOf(t);
  const pct = t.active && t.durationMs > 0 ? (1 - left / t.durationMs) * 100 : 0;
  const minute = Math.floor(useNow(60_000, !t.active) / 60_000);
  const caption = t.paused ? "Paused" : t.pomodoro ? `${t.label} · round ${t.pomodoro.round + 1}` : t.label || "Timer";
  return (
    <Widget {...shell(p)} title={p.title ?? "Timer"} icon="timer" showHeader={p.showHeader} namesItself>
      {({ size, w, h, outerH }) => {
        if (!t.active) {
          const buttons = [...presets.map((m) => ({ key: `m${m}`, label: `${m}m`, run: () => timer.dispatch({ type: "start", minutes: m, label: `${m} min` }) }))];
          if (p.pomodoro) buttons.push({ key: "pomo", label: "Pomodoro", run: () => timer.dispatch({ type: "pomodoro", focusMin: focus, breakMin: brk }) });
          if (roomy(w, h)) {
            // 4x4: touch-sized tiles, two across, each with its end time (and the pomodoro its focus / break lengths)
            const tiles = buttons.slice(0, 2 * Math.max(1, Math.floor((h + 8) / 108)));
            return (
              <div className="flex h-full flex-col justify-center gap-3">
                <div className="grid grid-cols-2 gap-2" style={{ gridAutoRows: `${Math.min(152, Math.max(100, Math.floor((h - 8) / Math.ceil(tiles.length / 2) - 8)))}px` }}>
                  {tiles.map((b, i) => (
                    <button key={b.key} type="button" aria-label={b.key === "pomo" ? "Start pomodoro" : `Start ${b.key.slice(1)} minute timer`} className={i === tiles.length - 1 && tiles.length % 2 ? `${TILE} col-span-2` : TILE} onClick={b.run}>
                      {b.key === "pomo" ? (
                        <>
                          <span className="text-lg font-semibold">Pomodoro</span>
                          <span className="text-micro font-normal text-[color:var(--w-muted)]">{focus} focus / {brk} break</span>
                          <span className="text-micro font-normal text-[color:var(--w-faint)]">ends {endsAt(minute, focus)}</span>
                        </>
                      ) : (
                        <>
                          <Num className="text-4xl font-semibold leading-none">{b.key.slice(1)}</Num>
                          <span className="text-micro font-normal text-[color:var(--w-muted)]">min</span>
                          <span className="text-micro font-normal text-[color:var(--w-faint)]">ends {endsAt(minute, Number(b.key.slice(1)))}</span>
                        </>
                      )}
                    </button>
                  ))}
                </div>
                {t.finished && <span className="truncate text-center text-xs text-[color:var(--w-muted)]">{t.finished.label ? `${t.finished.label} done` : "Done"}</span>}
              </div>
            );
          }
          // The pomodoro chip is about two presets wide.
          // 2x2 and 4x2: the duration the chips will start leads, muted, so the card reads from a distance
          const hero = h >= 140 && w >= 200;
          const heroText = heroClock(t.durationMs > 0 ? t.durationMs : presets[0] * 60_000);
          const fit = presetsThatFit(buttons.length + (p.pomodoro ? 1 : 0), w, hero ? h - IDLE_HERO_H : h) - (p.pomodoro ? 1 : 0);
          const chips = (
            <div className={`flex max-h-full flex-wrap content-center items-center justify-center ${w > 0 && w < NARROW ? "gap-0.5" : "gap-1.5"}`}>
              {buttons.slice(0, Math.max(1, fit)).map((b) => (
                <button key={b.key} type="button" aria-label={b.key === "pomo" ? "Start pomodoro" : `Start ${b.key.slice(1)} minute timer`} className={w > 0 && w < NARROW ? BTN_NARROW : BTN} onClick={b.run}>
                  {b.label}
                </button>
              ))}
            </div>
          );
          return hero ? (
            <div className="flex h-full flex-col items-center justify-center gap-2">
              <Num className="leading-none text-[color:var(--w-muted)]" style={{ fontSize: idleHeroPx(heroText, w) }}>
                {heroText}
              </Num>
              {chips}
            </div>
          ) : lowStrip(outerH) ? (
            // one short grid row: the word, then the chips that fit (the last one going before the word), so the row says what it is where a tui title has no line to sit on
            <div data-part="body" className="flex h-full items-center justify-center">
              <PriorityRow
                gap={6}
                items={[
                  { key: "name", label: p.title ?? "Timer", priority: 1.5, node: <span className="text-micro font-medium uppercase tracking-[0.08em] text-[color:var(--w-muted)]">{p.title ?? "Timer"}</span> },
                  ...buttons.map((b, i) => ({
                    key: b.key,
                    label: b.label,
                    priority: buttons.length - i,
                    node: (
                      <button type="button" aria-label={b.key === "pomo" ? "Start pomodoro" : `Start ${b.key.slice(1)} minute timer`} className={BTN_LOW} onClick={b.run}>
                        {b.label}
                      </button>
                    ),
                  })),
                ]}
              />
            </div>
          ) : (
            <div data-part="body" className="flex h-full flex-col justify-center">{chips}</div>
          );
        }
        if (lowStrip(outerH))
          // one short grid row: the clock first (it never drops), then Pause and Stop, then what the timer is, the last to go
          return (
            <div data-part="body" className="flex h-full items-center justify-center">
              <PriorityRow
                gap={8}
                items={[
                  { key: "clock", label: clockOf(left), priority: 4, alert: true, node: <Num className="text-lead font-semibold leading-none">{clockOf(left)}</Num> },
                  {
                    key: "toggle",
                    label: t.paused ? "Resume" : "Pause",
                    priority: 3,
                    node: (
                      <button type="button" aria-label={t.paused ? "Resume" : "Pause"} className={BTN_LOW} onClick={() => timer.dispatch({ type: t.paused ? "resume" : "pause" })}>
                        <Icon name={t.paused ? "play_arrow" : "pause"} />
                      </button>
                    ),
                  },
                  {
                    key: "stop",
                    label: "Stop",
                    priority: 2,
                    node: (
                      <button type="button" aria-label="Stop" className={BTN_LOW} onClick={() => timer.dispatch({ type: "stop" })}>
                        <Icon name="stop" />
                      </button>
                    ),
                  },
                  { key: "caption", label: caption, priority: 1, node: <span className="text-micro text-[color:var(--w-muted)]">{caption}</span> },
                ]}
              />
            </div>
          );
        const tiny = size === "xs" || h < 70;
        const px = runningClockSize(size, w, h);
        const big = !tiny && roomy(w, h);
        return (
          <div className={`${FLUID_BOX} flex h-full min-w-0 flex-col items-center justify-center gap-1.5`}>
            {!tiny && <span className="max-w-full truncate text-micro text-[color:var(--w-muted)]">{caption}</span>}
            <Num className="leading-none" style={{ fontSize: px }}>
              {clockOf(left)}
            </Num>
            {!tiny && (
              <div className={`w-full ${big ? "" : "max-w-55"}`}>
                <Bar value={pct} className="h-1" />
              </div>
            )}
            {big && (
              <div className="flex items-center gap-3 text-xs text-[color:var(--w-muted)]">
                {!t.paused && <span className="tabular-nums">ends {endsAt(Math.floor(t.endsAt / 60_000), 0)}</span>}
                {t.pomodoro && (
                  <span className="flex gap-1" aria-hidden>
                    {Array.from({ length: Math.max(4, t.pomodoro.round + 1) }, (_, i) => (
                      <i key={i} className="h-2 w-2 rounded-full" style={{ background: i < t.pomodoro!.round ? "var(--w-accent)" : "var(--w-track)", outline: i === t.pomodoro!.round && t.phase === "focus" ? "1px solid var(--w-accent)" : undefined }} />
                    ))}
                  </span>
                )}
              </div>
            )}
            <div className="flex gap-1.5">
              <button type="button" aria-label={t.paused ? "Resume" : "Pause"} className={BTN} style={big ? { height: rowPx(BTN_H, w, h) } : undefined} onClick={() => timer.dispatch({ type: t.paused ? "resume" : "pause" })}>
                <Icon name={t.paused ? "play_arrow" : "pause"} />
              </button>
              <button type="button" aria-label="Stop" className={BTN} style={big ? { height: rowPx(BTN_H, w, h) } : undefined} onClick={() => timer.dispatch({ type: "stop" })}>
                <Icon name="stop" />
              </button>
            </div>
          </div>
        );
      }}
    </Widget>
  );
}
