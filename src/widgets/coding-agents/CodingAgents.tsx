import { useSyncExternalStore } from "react";
import { MotionRow } from "@/looks/motion-render";
import { AGENT_IDS, AGENT_NAMES, bySalience, modelLabel, planView, sessionStatus, shortTokens, type AgentId, type AgentSession, type Agents } from "@/lib/agents";
import { extras } from "@/lib/extras";
import { useNow } from "@/components/widgets/hooks";
import { PulseDot } from "@/components/pulse-dot";
import { Empty, Widget, fitRows, lowStrip, shell, useSkin, type ShellProps, type SkinContext } from "../kit";
import { PriorityRow, type PriorityRowItem } from "../core/PriorityRow";
import { packMarks } from "../core/t3-tokens";
import { BarLimits, RingLimits, barDensity, densityH, ringLayout, type Density, type LimitStyle, type Percent, type PlanEntry, type RingLayout } from "./limits";
import { Breakdown, breakdownH, breakdownOf, tokensToday } from "./breakdown";
import { LimitsView, SummaryView } from "./summary";
import { CARD_GAP, CARD_H, SessionCards } from "./cards";
import { BARS_H, DailyBars, HEADER_H, Heatmap, HistoryHeader, dayKey, heatmapFit, heatmapWeeks, type HeatFit, type HistoryStyle } from "./history";
import { meta } from "./meta";
import { agentColour } from "./colours";

export { meta };

export { resetText } from "./limits";



export type AgentFilter = "both" | AgentId;

export interface CodingAgentsProps extends ShellProps {
  /** The layout: everything, the summary (limits, today, sessions), the limits alone, or a card per session (P8). */
  view?: "full" | "summary" | "limits" | "sessions";
  /** Which agents to show; default both. */
  agents?: AgentFilter;
  /** The plan's 5-hour and weekly use; default on. */
  showPlan?: boolean;
  /** The sessions list; default on. */
  showSessions?: boolean;
  /** Tokens today and the daily graph; default on. */
  showUsage?: boolean;
  /** The limits as bars (default) or rings. */
  limitStyle?: LimitStyle;
  /** The limits as used (default) or left. */
  percent?: Percent;
  /** This week's tokens by model and project, and today's by type; default on. */
  showBreakdown?: boolean;
  /** Tokens per day as bars (default) or a weekday heatmap. */
  history?: HistoryStyle;
}

/** The state's dot colour: the agent's own while it works or is done, amber while it waits, red on an error. */
const STATE_COLOR = { waiting: "var(--w-warn)", error: "var(--w-crit)", idle: "var(--w-faint)" } as const;
const dotColor = (sk: Pick<SkinContext, "series">, s: AgentSession) => (s.state === "waiting" || s.state === "error" || s.state === "idle" ? STATE_COLOR[s.state] : agentColour(sk, s.agent));

const useAgents = (): Agents => useSyncExternalStore(extras.subscribe, () => extras.getState().agents, () => extras.getState().agents);

/** The agents the widget shows, with what each has to show. */
export function shownAgents(a: Agents, filter: AgentFilter): AgentId[] {
  const ids = filter === "both" ? AGENT_IDS : [filter];
  return ids.filter((id) => a.plan[id] || a.usage[id] || a.sessions.some((s) => s.agent === id));
}

/** A session's cost: "$0.42", "$3.10", "$12" from ten dollars up; empty for none. */
export function costText(cost: number | undefined): string {
  const cents = Math.round((cost ?? 0) * 100) / 100;
  if (!(cents > 0)) return "";
  return cents >= 10 ? `$${Math.round(cents)}` : `$${cents.toFixed(2)}`;
}

/** Past this width the model shows after the context; the cost from COST_W on. The context always shows (from 220). */
const MODEL_W = 420;
const COST_W = 260;

export function SessionRow({ s, now, width }: { s: AgentSession; now: number; width: number }) {
  const sk = useSkin();
  const color = dotColor(sk, s);
  const wide = width >= 220;
  const cost = width >= COST_W ? costText(s.cost) : "";
  return (
    <MotionRow as="li" rowKey={s.key} className="flex min-w-0 items-center gap-2 text-xs">
      <PulseDot color={color} pulse={s.state === "working"} label={s.state} className="h-2 w-2 shrink-0 rounded-full" />
      <span className="max-w-[45%] shrink-0 truncate text-[color:var(--w-fg)]">{s.project || AGENT_NAMES[s.agent]}</span>
      <span className="min-w-0 flex-1 truncate text-micro" style={{ color: s.state === "waiting" ? STATE_COLOR.waiting : "var(--w-muted)" }}>
        {sessionStatus(s, now)}
      </span>
      {wide && s.context !== undefined && <span className="shrink-0 tabular-nums text-micro text-[color:var(--w-faint)]">{Math.round(s.context)}% ctx</span>}
      {wide && width >= MODEL_W && s.model && <span className="max-w-[28%] shrink-0 truncate text-micro text-[color:var(--w-muted)]">{modelLabel(s.model)}</span>}
      {wide && cost && <span className="shrink-0 tabular-nums text-micro text-[color:var(--w-muted)]">{cost}</span>}
    </MotionRow>
  );
}

const GAP = 12;
const SESSION_H = 18;

type LimitsFit = { kind: "rings"; layout: RingLayout } | { kind: "bars"; density: Density; h: number };
/** The limits in `w` × `room`: rings when asked and big enough, else the roomiest bars. */
function fitLimits(style: LimitStyle, n: number, w: number, room: number): LimitsFit | null {
  const rings = style === "rings" ? ringLayout(n, w, room) : null;
  if (rings) return { kind: "rings", layout: rings };
  const density = barDensity(n, room);
  return density ? { kind: "bars", density, h: densityH(density, n) } : null;
}
const limitsH = (f: LimitsFit) => (f.kind === "rings" ? f.layout.h : f.h);

/** Most project rows in the breakdown, and the width the by-type line needs. */
const MAX_PROJECT_ROWS = 3;
const TOKENS_W = 260;

/** The breakdown in `room` px: as many project rows (down to one) as fit, with the by-type line when there is room for it; null when not even one row fits. */
export function fitBreakdown(room: number, withTokens: boolean, withModels = true): { rows: number; withTokens: boolean; h: number } | null {
  for (let rows = MAX_PROJECT_ROWS; rows >= 1; rows--) {
    for (const t of withTokens ? [true, false] : [false]) {
      if (breakdownH(rows, t, withModels) <= room) return { rows, withTokens: t, h: breakdownH(rows, t, withModels) };
    }
  }
  return null;
}

/**
 * Whether a cell the shell would give the summary card draws the widget's own body instead, unless the summary is forced on: a one-line
 * strip 200 px and wider (the limits and the state on one line, `StripLine`), and any other box from 140×120 (a 1x4, a 1x7, a 3x3 strip),
 * where the body fits the limits, the sessions and the daily bars; a 1x1 keeps the summary card. The sessions view needs one whole card.
 */
export function wantsBody(box: { shape: string; w: number; h: number }, compactView: ShellProps["compactView"], view?: CodingAgentsProps["view"]): boolean {
  if (compactView === "on" || (view === "sessions" && !cardFits(box.h))) return false;
  return lowStrip(box.h) ? box.w >= 200 : box.w >= 140 && box.h >= 120;
}

/** The sessions view's head and the card's padding around its cards, px. */
const CARDS_CHROME_H = 44;

/** Whether one session card fits a card `outerH` tall. */
const cardFits = (outerH: number): boolean => Math.floor((outerH - CARDS_CHROME_H) / CARD_H) > 0;

/** One line for a low strip: each agent's 5h and weekly use, and the sessions' state; the state stays, the second agent goes first. */
function StripLine({ plans, percent, now, headline, waiting, marks }: { plans: PlanEntry[]; percent: Percent; now: number; headline: string; waiting: boolean; marks: Pick<SkinContext, "series"> }) {
  const pct = (w: PlanEntry[1]["fiveHour"], at: number) => (w ? `${Math.round(percent === "left" ? 100 - planView(w, at, now).used : planView(w, at, now).used)}%` : "");
  const items: PriorityRowItem[] = [
    ...plans.map(([id, plan], i) => {
      const five = pct(plan.fiveHour, plan.at);
      const week = pct(plan.sevenDay, plan.at);
      return {
        key: id,
        label: `${AGENT_NAMES[id]} ${[five && `5h ${five}`, week && `1w ${week}`].filter(Boolean).join(" ")}`,
        priority: 2 - i,
        node: (
          <span className="flex shrink-0 items-baseline gap-1.5 whitespace-nowrap text-xs">
            <span className="font-semibold" style={{ color: agentColour(marks, id) }}>{AGENT_NAMES[id]}</span>
            {five && <span className="tabular-nums text-[color:var(--w-fg)]">{five}</span>}
            {week && <span className="tabular-nums text-[color:var(--w-muted)]">{week}</span>}
          </span>
        ),
      };
    }),
    {
      key: "state",
      label: headline,
      priority: 3,
      alert: true,
      node: <span className="truncate text-xs" style={{ color: waiting ? STATE_COLOR.waiting : "var(--w-muted)" }}>{headline}</span>,
    },
  ];
  return (
    <div className="flex h-full min-w-0 items-center">
      <PriorityRow className="min-w-0 flex-1" gap={14} items={items} />
    </div>
  );
}

export default function CodingAgents(p: CodingAgentsProps) {
  return <CodingAgentsView {...p} all={useAgents()} />;
}

/** The widget over a given agents state (the default export reads the live one). */
export function CodingAgentsView({ all, ...p }: CodingAgentsProps & { all: Agents }) {
  const now = useNow(5000).getTime();
  const filter = p.agents ?? "both";
  const ids = shownAgents(all, filter);
  const sessions = all.sessions.filter((s) => ids.includes(s.agent)).sort(bySalience);
  const showPlan = p.showPlan ?? true;
  const showSessions = p.showSessions ?? true;
  const showUsage = p.showUsage ?? true;
  const limitStyle = p.limitStyle ?? "bars";
  const percent = p.percent ?? "used";
  const showBreakdown = p.showBreakdown ?? true;
  const history = p.history ?? "bars";
  const plans: PlanEntry[] = ids.flatMap((id) => (all.plan[id] ? [[id, all.plan[id]] as const] : []));
  const active = sessions.filter((s) => s.state === "working" || s.state === "waiting");
  const today = ids.reduce((sum, id) => sum + (all.usage[id]?.today ?? 0), 0);
  // The daily totals of the shown agents, added up by day.
  const byDay = new Map<string, number>();
  for (const id of ids) for (const d of all.usage[id]?.days ?? []) byDay.set(d.day, (byDay.get(d.day) ?? 0) + d.total);
  const daily = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => v);
  const weeks = heatmapWeeks(byDay, new Date(now));
  const week = weeks[weeks.length - 1].reduce((sum, c) => sum + c.v, 0);
  const todayKey = dayKey(new Date(now));
  // outside the card's skin context: the Look's series from its T3 values
  const marks = packMarks(p);
  const color = agentColour(marks, ids[0] ?? "claude");
  const waiting = sessions.filter((s) => s.state === "waiting").length;
  const headline = waiting ? `${waiting} waiting` : active.length ? `${active.length} working` : "idle";
  const topPlan = plans[0]?.[1];
  const top = topPlan?.fiveHour && planView(topPlan.fiveHour, topPlan.at, now);
  const shownPct = (used: number) => Math.round(percent === "left" ? 100 - used : used);
  const usages = ids.map((id) => all.usage[id]);
  const bd = showBreakdown ? breakdownOf(usages) : null;
  const tokens = tokensToday(usages, todayKey);

  return (
    <Widget
      {...shell(p)}
      title={p.title ?? "Coding agents"}
      icon="smart_toy"
      studio={{ label: "Agents", value: String(active.length), unit: "active", sub: `${shortTokens(today)} tokens today`, rows: sessions.slice(0, 4).map((s) => ({ n: s.project, v: sessionStatus(s, now), dot: true })) }}
      compact={(box) => (wantsBody(box, p.compactView, p.view) ? undefined : { label: "Agents", value: top ? `${shownPct(top.used)}%` : String(active.length), unit: top ? `5h ${percent}` : "active", sub: headline, icon: "smart_toy" })}
    >
      {({ w: w0, h: h0, cls }) => {
        // An unmeasured box (0, server render) lays out as a roomy one.
        const w = w0 || 400;
        const h = h0 || 300;
        if (ids.length === 0) return <Empty icon="smart_toy" label="No agent connected yet" />;
        if (cls === "low-strip") return <StripLine plans={plans} percent={percent} now={now} headline={headline} waiting={waiting > 0} marks={marks} />;
        if (p.view === "summary") return <SummaryView plans={plans} ids={ids} usage={all.usage} sessions={sessions} percent={percent} now={now} todayKey={todayKey} h={h} dot={(s) => dotColor(marks, s)} />;
        if (p.view === "sessions")
          return sessions.length ? <SessionCards sessions={sessions} rows={Math.max(1, Math.floor((h - 20) / (CARD_H + CARD_GAP)))} /> : <Empty icon="smart_toy" label="No sessions running" />;
        if (p.view === "limits") return plans.length ? <LimitsView plans={plans} percent={percent} now={now} h={h} /> : <Empty icon="smart_toy" label="No plan limits yet" />;
        const hasHistory = showUsage && byDay.size > 0;
        const n = showPlan ? plans.length : 0;

        // A wide box puts the heatmap in a column of its own on the right.
        let side: HeatFit | null = null;
        if (hasHistory && history === "heatmap" && w >= 400 && w >= h * 1.4) {
          const fit = heatmapFit(weeks.length, w * 0.45, h - 2 * HEADER_H - 12, 22);
          if (fit && w - Math.max(fit.w, 150) - 2 * GAP >= 200) side = fit;
        }
        const mainW = side ? w - Math.max(side.w, 150) - 2 * GAP : w;
        const wide = mainW >= 220;
        // A wide, short box lists the sessions beside the limits instead of under them; from 420 px so a 3x3 strip (475×133 on a
        // 1920x550/12x12 panel) keeps its sessions rather than dropping them for the daily bars.
        const split = n > 0 && showSessions && sessions.length > 0 && mainW >= 420 && mainW >= h * 1.8;
        const limitsW = split ? Math.round(Math.min(mainW * 0.5, 420)) : mainW;

        // Under the rest: the heatmap when it fits in half the height, else the daily bars.
        let bottom: { fit: HeatFit | null; h: number } | null = null;
        if (hasHistory && !side) {
          const fit = history === "heatmap" ? heatmapFit(weeks.length, w, Math.min(h / 2 - HEADER_H - 6, 7 * 12 + 12), 12) : null;
          bottom = fit ? { fit, h: HEADER_H + 6 + fit.h } : { fit: null, h: BARS_H };
        }

        // The limits come first: they drop the history, then the sessions' reserve, before they drop themselves.
        const sessionsMin = showSessions && !split ? SESSION_H : 0;
        let limits: LimitsFit | null = null;
        if (n > 0) {
          for (const [hist, sess] of [
            [bottom, sessionsMin],
            [bottom, 0],
            [null, 0],
          ] as const) {
            let room = h - (hist ? hist.h + GAP : 0) - (sess ? sess + GAP : 0);
            // Rings stop at 60 % of the height while there are sessions to list.
            if (limitStyle === "rings" && sess) room = Math.min(room, h * 0.6);
            limits = fitLimits(limitStyle, n, limitsW, room);
            if (limits) {
              bottom = hist;
              break;
            }
          }
        }
        if (bottom && h - (limits ? limitsH(limits) + GAP : 0) < bottom.h) bottom = null;
        const room0 = h - (limits && !split ? limitsH(limits) + GAP : 0) - (bottom ? bottom.h + GAP : 0);

        // The breakdown goes last: in the heatmap's column when there is one, else under the sessions once they keep two rows.
        const reserve = showSessions && !split ? Math.max(1, Math.min(sessions.length, 2)) : 0;
        const sessionsReserve = reserve ? reserve * SESSION_H + (reserve - 1) * 8 + GAP : 0;
        const sideW = side ? Math.max(side.w, 150) : 0;
        // The side column drops its "this week" footer for the breakdown, which has the total in its header.
        const rowH = Math.max(limits ? limitsH(limits) : 0, SESSION_H);
        const avail = side ? h - HEADER_H - side.h - 12 : split ? h - rowH - GAP - (bottom ? bottom.h + GAP : 0) : room0 - sessionsReserve;
        const breakdown = bd ? fitBreakdown(avail, (side ? sideW : mainW) >= TOKENS_W && tokens !== null, bd.models.length > 0) : null;
        // Beside the limits the sessions keep the row's height; the breakdown goes under that row.
        const room = side || !breakdown ? room0 : split ? Math.min(room0, rowH) : room0 - breakdown.h - GAP;
        const rows = showSessions && room >= SESSION_H ? Math.min(sessions.length, fitRows(room, SESSION_H, 8)) : 0;
        const sessionsW = split ? mainW - limitsW - 2 * GAP : mainW;

        const limitsEl =
          limits?.kind === "rings" ? (
            <RingLimits plans={plans} layout={limits.layout} percent={percent} now={now} />
          ) : limits?.kind === "bars" ? (
            <BarLimits plans={plans} density={limits.density} percent={percent} now={now} wide={limitsW >= 220} />
          ) : null;
        const sessionsEl =
          showSessions &&
          (rows > 0 && sessions.length > 0 ? (
            <ul className="flex min-h-0 min-w-0 flex-col gap-2 overflow-hidden" style={split ? { flex: 1 } : undefined}>
              {sessions.slice(0, rows).map((s) => (
                <SessionRow key={s.key} s={s} now={now} width={sessionsW} />
              ))}
            </ul>
          ) : (
            sessions.length === 0 && room >= SESSION_H && <div className="truncate text-xs text-[color:var(--w-faint)]">No sessions running</div>
          ));

        const main = (
          <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col" style={{ gap: GAP }}>
            {split ? (
              <div className="flex min-h-0 min-w-0 items-start" style={{ gap: 2 * GAP }}>
                <div className="shrink-0" style={{ width: limitsW }}>
                  {limitsEl}
                </div>
                {sessionsEl}
              </div>
            ) : (
              <>
                {limitsEl}
                {sessionsEl}
              </>
            )}
            {bd && breakdown && !side && <Breakdown data={bd} rows={breakdown.rows} tokens={breakdown.withTokens ? tokens : null} />}
            {bottom && (
              <div className="mt-auto flex shrink-0 flex-col gap-1.5">
                <HistoryHeader today={today} week={week} wide={wide} />
                {bottom.fit ? <Heatmap weeks={weeks} fit={bottom.fit} color={color} todayKey={todayKey} /> : <DailyBars values={daily} color={color} />}
              </div>
            )}
          </div>
        );
        if (!side) return main;
        return (
          <div className="flex h-full min-h-0" style={{ gap: 2 * GAP }}>
            {main}
            <div className="flex shrink-0 flex-col gap-1.5" style={{ width: Math.max(side.w, 150) }}>
              <HistoryHeader today={today} week={week} wide={false} />
              <Heatmap weeks={weeks} fit={side} color={color} todayKey={todayKey} />
              {bd && breakdown ? (
                <Breakdown data={bd} rows={breakdown.rows} tokens={breakdown.withTokens ? tokens : null} />
              ) : (
                <span className="truncate text-micro tabular-nums text-[color:var(--w-faint)]" style={{ height: HEADER_H }}>
                  <span className="text-[color:var(--w-muted)]">{shortTokens(week)}</span> this week
                </span>
              )}
            </div>
          </div>
        );
      }}
    </Widget>
  );
}
