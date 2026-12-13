import type { ModuleSettings } from "@/modules/types";
import { MotionRow } from "@/looks/motion-render";
import { entryText } from "../entries";
import { Widget, shell, num, roomy, Chip, Empty, Metric, STATUS_INK, type ShellProps } from "../kit";
import { meta, P } from "./meta";
import { NotificationsFeed } from "./NotificationsFeed";

export { meta };

export interface NotificationsProps extends ShellProps {
  look?: ModuleSettings;
  /** The history list (default true). */
  showHistory?: boolean;
  /** Max history lines, 1-200 (default 50). */
  maxLines?: number;
}

interface Line {
  time: string;
  type: string;
  message: string;
}

/** Error and Warning keep their semantic colours; every other type is neutral. */
const typeTone = (type: string): "warn" | "crit" | undefined => (type === "Error" ? "crit" : type === "Warning" ? "warn" : undefined);
const typeColor = (type: string): string | undefined => {
  const tone = typeTone(type);
  return tone && STATUS_INK[tone];
};
/** The card's status ink as a class (`--w-warn` / `--w-crit`, index.css), for text a Look's chip rule may recolour. */
const TONE_TEXT = { warn: "text-w-warn", crit: "text-w-crit" } as const;

/** The standard layout, or the `feed` one the zone's Look or Layout pick names (`meta.layouts`). */
export default function Notifications(p: NotificationsProps) {
  return p.lookLayout === "feed" ? <NotificationsFeed {...p} /> : <NotificationsList {...p} />;
}

function NotificationsList(p: NotificationsProps) {
  const k = (id: string) => entryText(p.data, P, id);
  const count = num(k("notification-count"));
  const hasCount = Number.isFinite(count);
  const last = k("last-notification");
  const status = k("status");
  const max = Math.max(1, Math.round(Number(p.maxLines) || 50));
  // "time, type, message" per line
  const lines: Line[] = (k("notification-history") ?? "")
    .split("\n")
    .filter((l) => l.trim() !== "")
    .slice(0, max)
    .map((l) => {
      const [time, type, ...rest] = l.split(", ");
      return { time, type: type ?? "", message: rest.join(", ") };
    });
  const showHistory = (p.showHistory ?? true) && lines.length > 0;
  const tally = (type: string, noun: string) => {
    const n = lines.filter((l) => l.type === type).length;
    return n > 0 ? `${n} ${noun}${n === 1 ? "" : "s"}` : "";
  };
  const summary = [tally("Error", "error"), tally("Warning", "warning")].filter(Boolean).join(" · ") || `${lines.length} recent`;
  const worst = lines.some((l) => l.type === "Error") ? "crit" : lines.some((l) => l.type === "Warning") ? "warn" : "ok";
  return (
    <Widget
      {...shell(p)}
      title={p.title ?? "Notifications"}
      icon="notifications"
      right={hasCount ? <Chip>{Math.round(count)}</Chip> : undefined}
      compact={(box) =>
        // a 2x1 tile hides the compact sub line, which would lose the status: lay out the title and the status instead
        box.shape === "tile" && box.w >= 200 ? undefined : { label: "Notifications", value: hasCount ? Math.round(count) : "–", sub: last ?? status ?? "", t: hasCount && count > 0 ? worst : "ok", kind: "value", icon: "notifications" }
      }
      studio={{ label: "Notifications", value: hasCount ? Math.round(count) : "–", sub: last ?? status ?? "", rows: lines.map((l) => ({ n: l.message, v: l.time })) }}
    >
      {({ size, w, h }) => {
        if (last === undefined && !hasCount && !status) return <Empty icon="notifications" label="No notifications" />;
        if (size === "xs")
          return (
            <div className="flex h-full min-w-0 flex-col justify-center gap-0.5">
              <Metric label={h === 0 || h >= 56 ? "Notifications" : undefined} value={hasCount ? Math.round(count) : "–"} scale={h === 0 || h >= 56 ? "lg" : "md"} sub={h === 0 || h >= 72 ? last : undefined} />
              {status && (h === 0 || h >= 88) && <div className="truncate text-micro text-[color:var(--w-faint)]">{status}</div>}
            </div>
          );
        // the history shows the lines that fit (no scroll container); before the first measurement (h = 0) all of them
        // At 4x4 few lines get roomy rows and many pack tight, under a row of counts by type.
        const room = roomy(w, h);
        const rowH = room ? Math.min(30, Math.max(20, Math.floor((h - 120) / Math.max(lines.length, 5)))) : size === "lg" ? 26 : 20;
        const fit = h > 0 ? Math.max(1, Math.floor((h - (room ? 120 : 72)) / rowH)) : lines.length;
        // The lines that show share the height the history has (up to 40px each), so a few lines don't crowd the top.
        const pitch = room ? Math.min(40, Math.max(rowH, Math.floor((h - 120) / Math.max(1, Math.min(fit, lines.length))))) : rowH;
        const counts = room && showHistory ? [...lines.reduce((m, l) => m.set(l.type, (m.get(l.type) ?? 0) + 1), new Map<string, number>())] : [];
        const text = size === "lg" ? "text-sm" : "text-xs";
        return (
          <div data-part="body" className="flex h-full min-h-0 flex-col">
            {/* with the history shown, its first line is the latest notification: the headline is the summary instead of a copy of it */}
            {showHistory ? (
              <div title={summary} className={`truncate font-medium ${size === "lg" ? "text-base" : "text-sm"}`} style={{ color: typeColor(worst === "crit" ? "Error" : worst === "warn" ? "Warning" : "") ?? "var(--w-fg)" }}>{summary}</div>
            ) : (
              last && <div title={last} className={`font-medium text-[color:var(--w-fg)] ${size === "lg" ? "line-clamp-2 break-words text-base" : "truncate text-sm"}`}>{last}</div>
            )}
            {status && <div className="mt-1 truncate text-xs text-[color:var(--w-faint)]">{status}</div>}
            {counts.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {counts.map(([type, n]) => {
                  const tone = typeTone(type);
                  // the count's tone is a class, never an inline colour: a pack that paints its chips (`[data-part="chip"]`, its ground
                  // and text) sets the text for the ground it paints, and an inline style would keep the card's ink over it (Field Kit's
                  // dark chips on its cream card: its darker warning ink at 2.4:1)
                  return (
                    <Chip key={type} className={tone ? "" : "text-[color:var(--w-muted)]"}>
                      <span className={`tabular-nums ${tone ? TONE_TEXT[tone] : ""}`}>{n}</span>
                      {type || "Other"}
                    </Chip>
                  );
                })}
              </div>
            )}
            {showHistory && (
              <div className="mt-3 min-h-0 flex-1 space-y-1 overflow-hidden border-t border-[color:var(--w-track)] pt-3">
                {lines.slice(0, fit).map((l, i) => {
                  const c = typeColor(l.type);
                  return (
                    <MotionRow as="div" rowKey={`${l.time} ${l.message}`} key={i} className={`flex ${room ? "items-center" : "items-baseline"} gap-2 ${text}`} style={room ? { minHeight: pitch - 4 } : undefined}>
                      <span className="shrink-0 font-mono tabular-nums text-[color:var(--w-muted)]">{l.time}</span>
                      <span
                        className="shrink-0 rounded px-1.5 py-px text-micro tracking-wider text-[color:var(--w-muted)]"
                        style={{ background: c ? `color-mix(in oklab, ${c} 14%, transparent)` : "var(--w-track)", ...(c ? { color: c } : null) }}
                      >
                        {l.type}
                      </span>
                      <span className="min-w-0 truncate text-[color:var(--w-muted)]" title={l.message}>
                        {l.message}
                      </span>
                    </MotionRow>
                  );
                })}
              </div>
            )}
          </div>
        );
      }}
    </Widget>
  );
}
