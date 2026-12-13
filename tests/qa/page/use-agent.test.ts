import { describe, expect, it, vi } from "vitest";
import { DEFAULT_QA_URL, type Summary } from "@/qa/engine";
import type { RelayPage } from "@/qa/page/relay";
import { commandQueue } from "@/qa/page/use-agent";

// The agent's commands on the page run one at a time, in the order they came, each answered before the next starts: two calls never move
// the page under each other, and a reload (`after`) runs only once its answer is posted.
const summary: Summary = { total: 0, fixed: 0, accepted: 0, byKind: { overflow: 0, bleed: 0, flag: 0, empty: 0, note: 0, unsettled: 0, truncated: 0, tiny: 0, wasted: 0, stacked: 0 }, bySeverity: { error: 0, warn: 0, info: 0 } };

describe("the page's command queue", () => {
  it("runs commands one at a time, answers each, and runs a reload after its answer", async () => {
    const order: string[] = [];
    let release: () => void = () => undefined;
    const reload = vi.fn(() => order.push("reload"));
    const page: RelayPage = {
      url: () => DEFAULT_QA_URL,
      open: vi.fn(async (change) => {
        order.push(`open ${change.w ?? change.data}`);
        if (change.w === "Slow") await new Promise<void>((r) => (release = r));
        return change.data ? { state: { reloading: true }, after: reload } : { state: { w: change.w } };
      }),
      checkVisible: vi.fn(async () => {
        order.push("check");
        return summary;
      }),
      startCheckAll: () => ({ started: true, state: "starting" as const, running: true, done: 0, total: 1 }),
      findings: () => ({ state: {}, findings: [], text: "", all: { state: "idle" as const, running: false, done: 0, total: 0, summary } }),
      shot: () => ({ command: "", frames: [] }),
    };
    const answer = vi.fn(async (id: string) => void order.push(`answer ${id}`));
    const run = commandQueue(() => page, answer);
    const first = run({ id: "1", tool: "qa_open", args: { widget: "Slow" } });
    const second = run({ id: "2", tool: "qa_check", args: {} });
    const third = run({ id: "3", tool: "qa_open", args: { data: "stress" } });
    const bad = run({ id: "4", tool: "qa_nope", args: {} });
    await vi.waitFor(() => expect(order).toEqual(["open Slow"]));
    release();
    await Promise.all([first, second, third, bad]);
    expect(order).toEqual(["open Slow", "answer 1", "check", "answer 2", "open stress", "answer 3", "reload", "answer 4"]);
    expect(answer).toHaveBeenLastCalledWith("4", { ok: false, error: "the page has no tool qa_nope" });
  });

  it("answers a command that waited past its deadline without running it", async () => {
    const open = vi.fn(async () => ({ state: {} }));
    const page = { url: () => DEFAULT_QA_URL, open } as unknown as RelayPage;
    const answer = vi.fn(async () => undefined);
    const run = commandQueue(() => page, answer, () => 1000);
    await run({ id: "late", tool: "qa_open", args: { widget: "Clock" }, expiresAt: 1000 });
    expect(open).not.toHaveBeenCalled();
    expect(answer).toHaveBeenCalledWith("late", { ok: false, error: "the command waited past its deadline behind an earlier one" });
    await run({ id: "due", tool: "qa_open", args: { widget: "Clock" }, expiresAt: 1001 });
    expect(open).toHaveBeenCalledTimes(1);
  });
});
