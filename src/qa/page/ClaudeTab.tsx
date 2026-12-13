import { useEffect, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { activityText } from "./activity";
import { listInbox, type InboxItem, type Proposal } from "./channel";
import { ProposalBar, useConnected } from "./ClaudeChannel";
import { ACTION } from "./Notes";
import { noteRowPatch } from "./note-targets";
import type { QaPage } from "./use-qa-page";

/** How many past sends and actions the tab lists. */
const RECENT = 5;

const Title = ({ children, count }: { children: ReactNode; count?: number }) => (
  <h3 className="flex items-baseline gap-1.5 text-micro font-medium uppercase tracking-wide text-ui-3">
    {children}
    {count !== undefined && <span className="font-ui-mono normal-case tracking-normal">{count}</span>}
  </h3>
);

/** What the owner sent, newest last: read when the channel is on, and again as the proposals and the activity change (Claude reading one is an action). */
export function useSends(claude: Pick<QaPage["claude"], "status" | "activity" | "proposals">): InboxItem[] {
  const [sent, setSent] = useState<InboxItem[]>([]);
  const on = claude.status === "on";
  useEffect(() => void (on && listInbox().then(setSent, () => undefined)), [on, claude.activity.length, claude.proposals.length]);
  return sent;
}

/** The Claude tab: the proposals waiting (each with its proof and Confirm and Reject), what was sent and whether Claude read it, and what Claude did lately. */
export function ClaudeTab(q: QaPage) {
  const { claude, set, url, settle, staleOf, sharesNotes, design } = q;
  const connected = useConnected(claude.lastCall);
  const sent = useSends(claude);
  const on = claude.status === "on";
  const name = (p: Proposal) => (p.noteKey.span === "*" ? p.noteKey.widget : `${p.noteKey.widget} ${p.noteKey.span}`);
  return (
    <section aria-label="Claude" data-qa2-claude-tab="" className="flex flex-col gap-3 p-3">
      <header className="flex items-center gap-2">
        <h2 className="text-body font-semibold text-ui-1">Claude</h2>
        <span className="flex items-center gap-1.5 text-micro text-ui-2">
          <span aria-hidden className={cn("h-2 w-2 rounded-full", connected ? "bg-ui-ok" : "bg-ui-active")} />
          {connected ? "connected · via MCP" : claude.status === "off" ? "not reachable: Copy only" : "idle"}
        </span>
      </header>
      <Title count={claude.proposals.length + (q.designed?.claudeCount ?? 0)}>Proposals</Title>
      <ul className="flex flex-col gap-2">
        {claude.proposals.map((p, i) => (
          <li key={p.id} data-qa2-claude-proposal={p.id} className="flex flex-col gap-1.5 rounded-ui-lg border border-ui-subtle bg-ui-panel p-3">
            <span className="flex items-center gap-2 text-micro text-ui-3">
              <span className="font-ui-mono uppercase">{`Proposal ${i + 1} of ${claude.proposals.length}`}</span>
              <span className="ml-auto text-ui-warn-text">waits</span>
            </span>
            <span className="font-ui-mono text-micro text-ui-1">{name(p)}</span>
            <ProposalBar bare proposal={p} readOnly={!sharesNotes} stale={staleOf(p)} onConfirm={() => void settle(p, "confirm")} onReject={() => void settle(p, "reject")} />
            <button type="button" data-qa2-proposal-open={`${p.noteKey.widget} ${p.noteKey.span}`} className={cn(ACTION, "self-start")} onClick={() => set(noteRowPatch({ widget: p.noteKey.widget, key: p.noteKey.span }, url.canvas))}>
              Show the note
            </button>
          </li>
        ))}
        {design.on && q.designed?.claude}
        {!claude.proposals.length && !design.on && <li className="text-caption text-ui-3">Nothing waits. When Claude proposes a note fixed, its proof is here, with Confirm and Reject.</li>}
      </ul>
      <Title count={sent.length}>Sent to Claude</Title>
      <ul aria-label="Recent sends" className="flex flex-col gap-1">
        {sent
          .slice(-RECENT)
          .reverse()
          .map((item) => (
            <li key={item.id} data-qa2-recent={item.read ? "read" : "unread"} className="flex items-baseline gap-2 text-micro">
              <span className={cn("shrink-0", item.read ? "text-ui-ok-text" : "text-ui-3")}>{item.read ? "Read" : "Unread"}</span>
              <span className="truncate text-ui-2">{item.text || item.context.split("\n")[0]}</span>
            </li>
          ))}
        {!sent.length && <li className="text-caption text-ui-3">{on ? "Nothing sent yet (Shift+C)." : "Sending needs the app's server."}</li>}
      </ul>
      <Title count={claude.activity.length}>Activity</Title>
      <ul aria-label="Activity" className="flex flex-col gap-1">
        {[...claude.activity].reverse().map((a, i) => (
          <li key={a.call ?? `${a.at} ${i}`} data-qa2-claude-activity={a.tool} className={cn("text-micro", i === 0 ? "text-ui-1" : "text-ui-3")}>
            {activityText(a)}
          </li>
        ))}
        {!claude.activity.length && <li className="text-caption text-ui-3">No calls since the server started.</li>}
      </ul>
    </section>
  );
}
