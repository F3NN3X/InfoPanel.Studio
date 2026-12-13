import { describe, expect, it } from "vitest";
import type { Summary } from "@/qa/engine";
import { ACTIVITY_KEPT, activityText, CONNECTED_MS, isConnected, STRIP_MAX, stripOf, withActivity } from "@/qa/page/activity";
import type { Activity } from "@/qa/page/channel";

// The live strip under the context bar: each of the agent's MCP calls as a line, and whether the agent reads as connected.
const counts = (overflow: number, bleed: number, total = overflow + bleed): Summary => ({ total, fixed: 0, accepted: 0, byKind: { overflow, bleed, flag: 0, empty: 0, note: 0, unsettled: 0, truncated: 0, tiny: 0, wasted: 0, stacked: 0 }, bySeverity: { error: overflow + bleed, warn: 0, info: 0 } });
const call = (tool: string, args: Activity["args"], extra: Partial<Activity> = {}): Activity => ({ tool, args, ok: true, at: 0, ...extra });

describe("the live strip", () => {
  it("says each call as an action", () => {
    expect(activityText(call("qa_open", { widget: "NowPlaying", canvas: "screen" }))).toBe("Agent opened NowPlaying · Screen");
    expect(activityText(call("qa_open", { widget: "Clock" }))).toBe("Agent opened Clock");
    expect(activityText(call("qa_open", { layout: "my-default", page: 2 }))).toBe("Agent opened my-default page 2");
    expect(activityText(call("qa_open", { canvas: "free" }))).toBe("Agent moved the page · Free");
    expect(activityText(call("qa_open", { canvas: "surfaces" }))).toBe("Agent moved the page · Surfaces");
    expect(activityText(call("qa_open", { widget: "AppSurfaces" }))).toBe("Agent opened AppSurfaces");
    expect(activityText(call("qa_check", {}, { summary: counts(2, 1) }))).toBe("Agent ran checks · 3 issues");
    expect(activityText(call("qa_check", { scope: "all" }, { summary: counts(1, 0) }))).toBe("Agent checked every widget · 1 issue");
    expect(activityText(call("qa_findings", {}, { summary: counts(0, 0, 4) }))).toBe("Agent read the findings · 4 findings");
    expect(activityText(call("qa_shot", {}))).toBe("Agent asked for the shots command");
    expect(activityText(call("qa_inbox", {}))).toBe("The agent read what you sent");
    expect(activityText(call("qa_resolve", { widget: "Clock", span: "2x1", noteId: "n", message: "m" }))).toBe("Agent proposed Clock 2x1 fixed");
    expect(activityText(call("qa_check", null, { ok: false }))).toBe("Agent ran checks · failed");
  });

  it("reads the agent as connected for 2 minutes after a call, then idle", () => {
    expect(isConnected(null, 1000)).toBe(false);
    expect(isConnected(1000, 1000 + CONNECTED_MS - 1)).toBe(true);
    expect(isConnected(1000, 1000 + CONNECTED_MS)).toBe(false);
  });

  it("shows the newest few, newest first", () => {
    const all = Array.from({ length: 6 }, (_, i) => call("qa_check", {}, { at: i }));
    expect(stripOf(all).map((a) => a.at)).toEqual([5, 4, 3, 2].slice(0, STRIP_MAX));
  });

  it("shows a call as it starts, then its end in its place; Check all as started until it has counts", () => {
    expect(activityText(call("qa_check", {}, { pending: true }))).toBe("Agent ran checks…");
    expect(activityText(call("qa_check", { scope: "all" }))).toBe("Agent started Check all");
    const started = call("qa_open", { widget: "Clock" }, { call: "1", pending: true });
    const kept = withActivity([call("qa_inbox", {}, { call: "0" })], started);
    expect(kept.map((a) => a.pending ?? false)).toEqual([false, true]);
    const ended = withActivity(kept, call("qa_open", { widget: "Clock" }, { call: "1" }));
    expect(ended.map((a) => [a.call, a.pending ?? false])).toEqual([["0", false], ["1", false]]);
    const many = Array.from({ length: ACTIVITY_KEPT + 3 }, (_, i) => call("qa_shot", {}, { call: String(i) })).reduce<Activity[]>(withActivity, []);
    expect(many).toHaveLength(ACTIVITY_KEPT);
  });
});
