import type { Activity } from "./channel";

/** How long after its last MCP call Claude reads as connected. */
export const CONNECTED_MS = 2 * 60_000;
/** How many of Claude's actions the page keeps (the server tells a page that connects as many), and how many the live strip shows. */
export const ACTIVITY_KEPT = 8;
export const STRIP_MAX = 4;

const CANVAS: Readonly<Record<string, string>> = { sizes: "Sizes", screen: "Screen", free: "Free", surfaces: "Surfaces" };

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** One of Claude's actions as the live strip says it: "Claude opened NowPlaying · Screen", "Claude ran checks · 3 issues". */
export function activityText(a: Pick<Activity, "tool" | "args" | "ok" | "summary" | "pending">): string {
  const args = a.args ?? {};
  const text = (k: string) => (typeof args[k] === "string" ? (args[k] as string) : "");
  const canvas = CANVAS[text("canvas")];
  const issues = a.summary ? a.summary.byKind.overflow + a.summary.byKind.bleed : undefined;
  const counted = issues === undefined ? "" : ` · ${plural(issues, "issue")}`;
  const said = (() => {
    switch (a.tool) {
      case "qa_open": {
        const what = text("widget") || (text("layout") ? `${text("layout")} page ${typeof args.page === "number" ? args.page : 1}` : "");
        return what ? `Claude opened ${what}${canvas && !text("layout") ? ` · ${canvas}` : ""}` : `Claude moved the page${canvas ? ` · ${canvas}` : ""}`;
      }
      case "qa_check":
        if (args.scope === "all") return a.summary ? `Claude checked every widget${counted}` : "Claude started Check all";
        return `Claude ran checks${counted}`;
      case "qa_findings":
        return `Claude read the findings${a.summary ? ` · ${plural(a.summary.total, "finding")}` : ""}`;
      case "qa_shot":
        return "Claude asked for the shots command";
      case "qa_inbox":
        return "Claude read what you sent";
      case "qa_resolve":
        return `Claude proposed ${text("widget")} ${text("span")} fixed`;
      default:
        return `Claude called ${a.tool}`;
    }
  })();
  return a.pending ? `${said}…` : a.ok ? said : `${said} · failed`;
}

/** Whether Claude reads as connected: an MCP call within `CONNECTED_MS`. */
export const isConnected = (lastCall: number | null | undefined, now: number): boolean => typeof lastCall === "number" && now - lastCall < CONNECTED_MS;

/** The activity kept after `a`: a call's end takes its start's place; the newest `ACTIVITY_KEPT`. */
export const withActivity = (kept: readonly Activity[], a: Activity): Activity[] => [...kept.filter((k) => !a.call || k.call !== a.call), a].slice(-ACTIVITY_KEPT);

/** The strip's actions: the newest `STRIP_MAX`, newest first. */
export const stripOf = (activity: readonly Activity[]): Activity[] => activity.slice(-STRIP_MAX).reverse();
