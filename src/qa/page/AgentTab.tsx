import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { FIELD_BOX } from "@/components/ui/field";
import { cn } from "@/lib/utils";
import { activityText } from "./activity";
import { listInbox, sendToInbox, type InboxItem, type Proposal } from "./channel";
import { contextText, copyText, reproCommand } from "./agent";
import { refsWithExtras } from "./note-extras";
import { threadOf } from "./thread";
import { ProposalBar, useConnected } from "./AgentChannel";
import { ACTION } from "./Notes";
import { noteRowPatch } from "./note-targets";
import type { QaPage } from "./use-qa-page";

/** What the owner sent, newest last: read when the channel is on, and again as the proposals and the activity change (Agent reading one is an action), and when `tick` changes (a send of the page's own). */
export function useSends(agent: Pick<QaPage["agent"], "status" | "activity" | "proposals">, tick = 0): InboxItem[] {
  const [sent, setSent] = useState<InboxItem[]>([]);
  const on = agent.status === "on";
  useEffect(() => void (on && listInbox().then(setSent, () => undefined)), [on, agent.activity.length, agent.proposals.length, tick]);
  return sent;
}

const hhmm = (at: number) => new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/**
 * The agent tab as a thread: what you sent (and whether the agent read it), what the agent did and what it proposed, in time order, the newest
 * last; the proposals keep their proof and Confirm and Reject. Under it a composer sends to the agent as Send to agent does (the page's context
 * goes with the message), or copies the text when the app's server does not answer for the agent.
 */
export function AgentTab(q: QaPage) {
  const { agent, set, url, settle, staleOf, sharesNotes, design } = q;
  const connected = useConnected(agent.lastCall);
  const [tick, setTick] = useState(0);
  const sent = useSends(agent, tick);
  const [text, setText] = useState("");
  const [said, setSaid] = useState("");
  const on = agent.status === "on";
  const name = (p: Proposal) => (p.noteKey.span === "*" ? p.noteKey.widget : `${p.noteKey.widget} ${p.noteKey.span}`);
  const thread = threadOf(sent, agent.activity, agent.proposals);
  const context = () => contextText(q.agentContext(), reproCommand(q.reproState()));
  const send = async () => {
    const message = text.trim();
    if (!message) return;
    try {
      const refs = refsWithExtras(q.findings, q.notesFile);
      const item = await sendToInbox(message, context(), refs);
      q.onSent(item, refs);
    } catch (e) {
      return setSaid(`Not sent: ${(e as Error).message}`);
    }
    setText("");
    setSaid("Sent · the agent reads it with qa_inbox");
    setTick((n) => n + 1);
  };
  const copy = async () => setSaid((await copyText(`${text.trim()}\n\n${context()}`.trim())) ? "Copied: paste it into the agent." : "Copy failed.");
  return (
    <section aria-label="Agent" data-qa2-agent-tab="" className="flex min-h-0 flex-1 flex-col">
      <header className="flex shrink-0 items-center gap-2 px-3 pb-1 pt-3">
        <h2 className="text-body font-semibold text-ui-1">Agent</h2>
        <span className="flex items-center gap-1.5 text-micro text-ui-2">
          <span aria-hidden className={cn("h-2 w-2 rounded-full", connected ? "bg-ui-ok" : "bg-ui-active")} />
          {connected ? "connected · via MCP" : agent.status === "off" ? "not reachable: Copy only" : "idle"}
        </span>
      </header>
      <ol aria-label="Thread" data-qa2-thread={thread.length} className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3">
        {thread.map((t) =>
          t.kind === "sent" ? (
            <li key={t.id} data-qa2-thread-entry="sent" data-qa2-recent={t.item.read ? "read" : "unread"} className="ml-6 flex flex-col gap-0.5 self-end rounded-ui-lg rounded-br-ui-sm border border-ui-strong bg-ui-raised px-2.5 py-1.5 text-caption text-ui-1">
              <span className="whitespace-pre-wrap break-words">{t.item.text || t.item.context.split("\n")[0]}</span>
              <span className="flex items-center justify-end gap-1.5 font-ui-mono text-nano text-ui-3">
                {hhmm(t.at)}
                <span className={t.item.read ? "text-ui-ok-text" : undefined}>{t.item.read ? "Read" : "Unread"}</span>
              </span>
            </li>
          ) : t.kind === "activity" ? (
            <li key={t.id} data-qa2-thread-entry="activity" data-qa2-agent-activity={t.activity.tool} className="mr-6 flex items-baseline gap-2 text-micro text-ui-2">
              <span className="shrink-0 font-ui-mono text-nano text-ui-3">{hhmm(t.at)}</span>
              <span className="min-w-0">{activityText(t.activity)}</span>
            </li>
          ) : (
            <li key={t.id} data-qa2-thread-entry="proposal" data-qa2-agent-proposal={t.proposal.id} className="mr-3 flex flex-col gap-1.5 rounded-ui-lg border border-ui-subtle bg-ui-panel p-3">
              <span className="flex items-center gap-2 text-micro text-ui-3">
                <span className="font-ui-mono uppercase">Proposal</span>
                <span className="font-ui-mono text-ui-1">{name(t.proposal)}</span>
                <span className="ml-auto text-ui-warn-text">waits</span>
              </span>
              <ProposalBar bare proposal={t.proposal} readOnly={!sharesNotes} stale={staleOf(t.proposal)} onConfirm={() => void settle(t.proposal, "confirm")} onReject={() => void settle(t.proposal, "reject")} />
              <button type="button" data-qa2-proposal-open={`${t.proposal.noteKey.widget} ${t.proposal.noteKey.span}`} className={cn(ACTION, "self-start")} onClick={() => set(noteRowPatch({ widget: t.proposal.noteKey.widget, key: t.proposal.noteKey.span }, url.canvas))}>
                Show the note
              </button>
            </li>
          )
        )}
        {design.on && q.designed?.agent}
        {!thread.length && !design.on && <li className="text-caption text-ui-3">{on ? "Nothing yet. Write to the agent below, or when it proposes a note fixed its proof is here, with Confirm and Reject." : "Sending needs the app's server. Write below and copy the text instead."}</li>}
      </ol>
      <form
        data-qa2-agent-composer=""
        className="flex shrink-0 flex-col gap-1.5 border-t border-ui-subtle p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void (on ? send() : copy());
        }}
      >
        <textarea aria-label="Message to the agent" spellCheck rows={2} value={text} placeholder="Write to the agent about what this page shows" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.ctrlKey || e.metaKey) && (e.preventDefault(), void (on ? send() : copy()))} className={cn(FIELD_BOX, "h-auto w-full resize-none px-2 py-1 text-caption")} />
        <span className="flex flex-wrap items-center gap-1.5">
          {said && (
            <span role="status" data-qa2-agent-composer-said="" className="min-w-0 text-micro text-ui-3">
              {said}
            </span>
          )}
          <span className="ml-auto flex gap-1.5">
            <Button small type="button" data-qa2-agent-composer-copy="" disabled={!text.trim()} onClick={() => void copy()}>
              Copy instead
            </Button>
            {on && (
              <Button small variant="primary" type="submit" data-qa2-agent-composer-send="" disabled={!text.trim()} title="Ctrl+Enter">
                Send
              </Button>
            )}
          </span>
        </span>
      </form>
    </section>
  );
}
