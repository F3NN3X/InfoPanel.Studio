import { useCallback, useEffect, useRef, useState } from "react";
import { setWindowCapture } from "@/qa/capture/host";
import { withActivity } from "./activity";
import { answerCommand, backoff, openChannel, probeChannel, type Activity, type ChannelEvent, type Command, type Proposal } from "./channel";
import { dispatch, type RelayPage } from "./relay";

/** The agent channel as the page sees it. */
export interface AgentChannel {
  /** checking: asking the app's server; on: it answers for the agent; off: it does not (no app, debug mode off), so Copy only. */
  status: "checking" | "on" | "off";
  /** The event stream is open. */
  live: boolean;
  activity: readonly Activity[];
  /** The last MCP call, ms; null: none since the server started. */
  lastCall: number | null;
  proposals: readonly Proposal[];
  /** The MCP calls that ended since this page opened, by tool: the page counts what it is told, so it knows no more than that. */
  calls: Readonly<Record<string, number>>;
  /** Takes a settled proposal away. Only that one: the stream may have named newer ones before the answer to the settle came. */
  dropProposal: (id: string) => void;
}

/**
 * Runs commands one at a time, in the order they came: two calls never move the page under each other. Each is answered (its result, or
 * why not) before the next starts; then its `after` (a reload) runs. One whose deadline passed while it waited is not run: the server has
 * told the agent it failed, so the page does not move for it.
 */
export function commandQueue(page: () => RelayPage, answer = answerCommand, now = Date.now): (command: Command) => Promise<void> {
  let queue: Promise<void> = Promise.resolve();
  return (command) => {
    queue = queue.then(async () => {
      if (command.expiresAt !== undefined && now() >= command.expiresAt) return answer(command.id, { ok: false, error: "the command waited past its deadline behind an earlier one" });
      try {
        const { result, after } = await dispatch(command, page());
        await answer(command.id, { ok: true, result });
        after?.();
      } catch (e) {
        await answer(command.id, { ok: false, error: (e as Error).message || String(e) });
      }
    });
    return queue;
  };
}

/**
 * Holds the page's side of the channel: asks whether the app's server has it (again, with a backoff, while it does not), then keeps its
 * event stream open, runs each command on the page (`dispatch` on `page()`, the page as it is now) and answers it, and keeps the activity
 * and the proposals.
 */
export function useAgentChannel(page: () => RelayPage, enabled = true): AgentChannel {
  const [status, setStatus] = useState<AgentChannel["status"]>(enabled ? "checking" : "off");
  const [live, setLive] = useState(false);
  const [activity, setActivity] = useState<readonly Activity[]>([]);
  const [lastCall, setLastCall] = useState<number | null>(null);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [calls, setCalls] = useState<Readonly<Record<string, number>>>({});
  const pageNow = useRef(page);
  pageNow.current = page;
  useEffect(() => {
    // an embedded page (a Compare column) never asks, so it is never the page that receives the agent's commands
    if (!enabled) return;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const probe = async () => {
      const on = await probeChannel();
      if (stopped) return;
      setStatus((was) => (on ? "on" : was === "on" ? "on" : "off"));
      if (!on) timer = setTimeout(() => void probe(), backoff(tries++));
    };
    void probe();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, []);
  useEffect(() => {
    if (!enabled || status !== "on") return;
    const run = commandQueue(() => pageNow.current());
    const on = (e: ChannelEvent) => {
      if (e.type === "hello") {
        // a tab of the desktop app has its pictures taken in the app's Widget QA window
        setWindowCapture(e.windowCapture === true);
        setProposals(e.proposals);
        setActivity(e.activity);
        setLastCall(e.lastCall);
      } else if (e.type === "activity") {
        const { type: _, ...a } = e;
        setActivity((was) => withActivity(was, a));
        setLastCall(a.at);
        // a call is told as it starts (pending) and again as it ends: counted once, at its end
        if (!a.pending) setCalls((was) => ({ ...was, [a.tool]: (was[a.tool] ?? 0) + 1 }));
      } else if (e.type === "proposals") setProposals(e.proposals);
      else if (e.type === "proof") setProposals((was) => was.map((p) => (p.id === e.id ? { ...p, proof: e.proof } : p)));
      else if (e.type === "command") void run(e);
    };
    return openChannel(on, setLive);
  }, [status]);
  const dropProposal = useCallback((id: string) => setProposals((was) => was.filter((p) => p.id !== id)), []);
  return { status, live, activity, lastCall, proposals, calls, dropProposal };
}
