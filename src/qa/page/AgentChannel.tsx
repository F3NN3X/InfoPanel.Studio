import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { FIELD_BOX } from "@/components/ui/field";
import { cn } from "@/lib/utils";
import { activityText, isConnected, stripOf } from "./activity";
import { listInbox, sendToInbox, type Activity, type InboxItem, type NoteRef, type Proposal } from "./channel";
import { copyText } from "./agent";
import { ProofPreview } from "./ProofPreview";
import type { Reloaded } from "./watch";

/** A small raised action, as a note card's. */
const ACTION = "inline-flex h-6 disabled:opacity-50 disabled:pointer-events-none items-center whitespace-nowrap rounded-ui-md border border-ui-strong bg-ui-raised px-2 text-micro text-ui-2 hover:border-ui-hover-edge hover:text-ui-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent";
/** How many past sends the composer lists. */
const SENT_SHOWN = 3;

interface SendProps {
  /** The auto context: the Copy for agent block for what is shown, every frame and the repro command. */
  context: string;
  /** The notes in it that hold an anchor, markup or pictures: The agent's `qa_inbox` brings those with the message. */
  notes?: readonly NoteRef[];
  /** The app's server answers for the agent here; off: Copy only. */
  channel: "checking" | "on" | "off";
  onClose: () => void;
  /**
   * Keeps the message as a note on the selected frame (or the widget) as it is sent: a note is what the agent proposes fixed (qa_resolve)
   * and the owner confirms; a message alone has nothing to close. Unset: nothing is selected, or the notes are read-only here.
   */
  keep?: { label: string; held?: boolean; onKeep: (text: string) => Promise<NoteRef | undefined> };
  /** What was sent and the notes it carried: the page keeps which notes went, so a frame's note bubble can say whether the agent read it. */
  onSent?: (item: InboxItem, notes: readonly NoteRef[]) => void;
}

/** The whole text sent or copied: the owner's message, then the context. */
const sendText = (message: string, context: string) => (message.trim() ? `${message.trim()}\n\n${context}` : context);

/**
 * Send to agent (`C`): a message, the auto context under it, Send (to the inbox, which the agent reads with qa_inbox) or Copy instead (the
 * same text), and the past sends with whether the agent has read them. Ctrl+Enter sends, Esc closes.
 */
export function SendToAgent({ context, notes, channel, onClose, keep, onSent }: SendProps) {
  const [message, setMessage] = useState("");
  const [said, setSaid] = useState("");
  const [sent, setSent] = useState<InboxItem[]>([]);
  const [keeping, setKeeping] = useState(true);
  const on = channel === "on";
  useEffect(() => void (on && listInbox().then(setSent, () => undefined)), [on]);
  const send = async () => {
    const text = message.trim();
    let kept: NoteRef | undefined;
    // the frame's own note goes with the send as it is; else the message is kept as one, if asked
    if (keep && (keep.held || (keeping && text))) {
      kept = await keep.onKeep(text);
      if (!kept) return setSaid("Not sent: the note could not be saved.");
    }
    // Agent closes a note with qa_resolve on its widget and key: the message says which
    const told = kept ? `${text}\n\n(${keep?.held ? "About the note" : "Kept as a note"}: widget ${kept.widget}, span ${kept.key}. When it is fixed, propose it with qa_resolve on that widget and span.)`.trim() : text;
    try {
      const refs = kept ? [...(notes ?? []).filter((n) => n.widget !== kept.widget || n.key !== kept.key), kept] : (notes ?? []);
      onSent?.(await sendToInbox(told, context, refs), refs);
    } catch (e) {
      return setSaid(`Not sent: ${(e as Error).message}`);
    }
    setMessage("");
    setSaid(kept ? `${keep?.held ? "Sent with the note on" : "Sent, and kept as a note on"} ${keep?.label} · the agent reads it with qa_inbox` : "Sent · the agent reads it with qa_inbox");
    // the list is only shown: a failure to read it again leaves the send as sent
    listInbox().then(setSent, () => undefined);
  };
  const copy = async () => setSaid((await copyText(sendText(message, context))) ? "Copied: paste it into the agent." : "Copy failed.");
  return (
    <section
      aria-label="Send to agent"
      data-qa2-send={channel}
      className="absolute right-4 top-12 z-40 flex w-[min(34rem,calc(100vw-2rem))] flex-col gap-2 rounded-ui-lg border border-ui-strong bg-ui-raised p-3 shadow-ui-modal"
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
        else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void (on ? send() : copy());
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <h2 className="text-caption font-semibold text-ui-1">Send to agent</h2>
      <textarea aria-label="Message to agent" autoFocus spellCheck rows={3} value={message} placeholder="What should the agent look at?" onChange={(e) => setMessage(e.target.value)} className={cn(FIELD_BOX, "h-auto w-full resize-y px-2 py-1 text-caption")} />
      <pre data-qa2-send-context="" className="max-h-48 overflow-auto whitespace-pre-wrap rounded-ui-md border border-ui-subtle bg-ui-panel p-2 font-ui-mono text-nano text-ui-3">
        {context}
      </pre>
      {keep?.held && on && (
        <p data-qa2-send-held="" className="text-micro text-ui-2">
          Goes with the note on <span className="font-ui-mono text-ui-1">{keep.label}</span>, so the agent can propose it fixed and you confirm it
        </p>
      )}
      {keep && !keep.held && on && (
        <label className="flex items-center gap-2 text-micro text-ui-2">
          <input type="checkbox" data-qa2-send-keep="" checked={keeping} onChange={(e) => setKeeping(e.target.checked)} className="size-3.5 accent-ui-1" />
          <span>
            Keep it as a note on <span className="font-ui-mono text-ui-1">{keep.label}</span>, so the agent can propose it fixed and you confirm it
          </span>
        </label>
      )}
      {channel === "off" && <p className="text-micro text-ui-warn-text">The app's server does not answer for the agent here (it needs InfoPanel Studio running with debug mode on): copy the text instead.</p>}
      <span className="flex items-center justify-end gap-1.5">
        {said && (
          <span role="status" data-qa2-send-said="" className="mr-auto text-micro text-ui-3">
            {said}
          </span>
        )}
        <Button small variant="ghost" onClick={onClose}>
          Close
        </Button>
        <Button small data-qa2-send-copy="" onClick={() => void copy()}>
          Copy instead
        </Button>
        {on && (
          <Button small variant="primary" data-qa2-send-go="" title="Ctrl+Enter" onClick={() => void send()}>
            Send
          </Button>
        )}
      </span>
      {sent.length > 0 && (
        <ul aria-label="Sent" className="flex flex-col gap-1 border-t border-ui-subtle pt-2">
          {sent
            .slice(-SENT_SHOWN)
            .reverse()
            .map((item) => (
              <li key={item.id} data-qa2-sent={item.read ? "read" : "unread"} className="flex items-baseline gap-2 text-micro">
                <span className={cn("shrink-0", item.read ? "text-ui-ok-text" : "text-ui-3")}>{item.read ? "Read" : "Unread"}</span>
                <span className="truncate text-ui-2">{item.text || item.context.split("\n")[0]}</span>
              </li>
            ))}
        </ul>
      )}
    </section>
  );
}

/** Whether the agent reads as connected (an MCP call in the last 2 min), as of now; the clock ticks so it lapses on its own. */
export function useConnected(lastCall: number | null): boolean {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(tick);
  }, []);
  // a call that just came in reads as connected at once
  return isConnected(lastCall, Math.max(now, Date.now()));
}

interface StripProps {
  /** Dev (watch mode): what Vite's last reload of a shown widget's files changed, told in one line. */
  reloaded?: Reloaded;
  activity: readonly Activity[];
  lastCall: number | null;
  /** Every proposal waiting, wherever its note is; a click goes to the note. */
  proposals: readonly Proposal[];
  onProposal: (p: Proposal) => void;
  /** Rejects a proposal from the strip: its note may have no card to carry it (fixed, deleted, or off this page). */
  onReject: (p: Proposal) => void;
  /** Settings' "Agent activity" choice: false hides the connection and the calls; the reload line and the proposals stay. */
  showActivity?: boolean;
}

/**
 * Under the context bar: The agent's last few actions (a call that is still running ends in …), whether it is connected (a call in the last
 * 2 min), and the proposals waiting for the owner, each going to its note. Nothing to show: nothing.
 */
export function LiveStrip({ reloaded, activity, lastCall, proposals, onProposal, onReject, showActivity = true }: StripProps) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(tick);
  }, []);
  // a call that just came in reads as connected at once
  const connected = isConnected(lastCall, Math.max(now, Date.now()));
  // the Settings choice hides the agent's own lines (its connection and its calls); the reload line and the proposals always show
  const agentLines = showActivity && (activity.length > 0 || connected);
  if (!agentLines && !proposals.length && !reloaded) return null;
  return (
    <div aria-label="Agent" data-qa2-strip="" data-qa2-agent={connected ? "connected" : "idle"} className="flex items-center gap-3 border-b border-ui-subtle bg-ui-chrome px-4 py-1 text-micro text-ui-3">
      {showActivity && (
        <span className="flex shrink-0 items-center gap-1.5">
          <span aria-hidden className={cn("h-2 w-2 rounded-full", connected ? "bg-ui-ok" : "bg-ui-active")} />
          {connected ? "Agent connected" : "Agent idle"}
        </span>
      )}
      {(showActivity ? stripOf(activity) : []).map((a, i) => (
        <span key={a.call ?? `${a.at} ${i}`} data-qa2-activity={a.tool} data-qa2-pending={a.pending ? "" : undefined} className={cn("truncate", i === 0 ? "text-ui-1" : "text-ui-3")}>
          {activityText(a)}
        </span>
      ))}
      {reloaded && (
        <span data-qa2-reloaded={reloaded.widget} className="truncate font-ui-mono text-ui-2" title={reloaded.changes.join("\n")}>
          {reloaded.summary}
        </span>
      )}
      {proposals.length > 0 && (
        <span data-qa2-proposals={proposals.length} className="ml-auto flex shrink-0 items-center gap-1.5">
          <span>{proposals.length === 1 ? "1 proposal waits:" : `${proposals.length} proposals wait:`}</span>
          {proposals.slice(0, 3).map((p) => {
            const name = p.noteKey.span === "*" ? p.noteKey.widget : `${p.noteKey.widget} ${p.noteKey.span}`;
            return (
              <span key={p.id} className="flex items-center">
                <button type="button" data-qa2-proposal-go={`${p.noteKey.widget} ${p.noteKey.span}`} className={cn(ACTION, "rounded-r-none")} title={`Agent says fixed: ${p.message}`} onClick={() => onProposal(p)}>
                  {name}
                </button>
                <button type="button" aria-label={`Reject the agent's proposal on ${name}`} data-qa2-proposal-reject={`${p.noteKey.widget} ${p.noteKey.span}`} className={cn(ACTION, "-ml-px rounded-l-none px-1.5")} title={`Reject: ${p.message}`} onClick={() => onReject(p)}>
                  ×
                </button>
              </span>
            );
          })}
          {proposals.length > 3 && <span>{`+${proposals.length - 3}`}</span>}
        </span>
      )}
    </div>
  );
}

interface ProposalProps {
  proposal: Proposal;
  /** Confirm waits: the notes are not the app's store here (read-only, or the repo's under dev), which the server marks. */
  readOnly: boolean;
  /** The note changed after the agent proposed it fixed: only Reject. */
  stale: boolean;
  onConfirm: () => void;
  onReject: () => void;
  /** Drawn on its own (the agent tab), not inside a note's card: no margins. */
  bare?: boolean;
}

/** The agent's proposal on a note's card: what it says, Confirm (the note is marked fixed) and Reject. */
export function ProposalBar({ proposal, readOnly, stale, onConfirm, onReject, bare }: ProposalProps) {
  return (
    <div data-qa2-proposal={proposal.id} data-qa2-stale={stale ? "" : undefined} className={cn("flex flex-col gap-1.5 rounded-ui-md border border-ui-accent/40 bg-ui-active p-2", !bare && "mx-2 mb-2")}>
      <span className="text-caption text-ui-1">Agent says fixed: {proposal.message}</span>
      {proposal.proof && <ProofPreview proof={proposal.proof} />}
      {stale && <span className="text-micro text-ui-warn-text">The note changed after the agent proposed this: reject it, and ask again if it still holds.</span>}
      {readOnly && !stale && <span className="text-micro text-ui-3">Confirm in the app's Widget QA: these notes are not the app's.</span>}
      <span className="flex gap-1.5">
        <button type="button" data-qa2-proposal-action="confirm" disabled={readOnly || stale} className={ACTION} title="Mark the note fixed" onClick={onConfirm}>
          Confirm
        </button>
        <button type="button" data-qa2-proposal-action="reject" className={ACTION} title="Keep the note open" onClick={onReject}>
          Reject
        </button>
      </span>
    </div>
  );
}

/** The tools whose answer is a picture of the frames (`qa_resolve` takes the proof's after pictures). */
const PICTURE_TOOLS = ["qa_shot", "qa_resolve"];

/**
 * In a tab (not the QA window), when the agent asked for a picture: a tab cannot capture one, so the answer has none. A short note says
 * so and where pictures do come from: the desktop app takes them on its own on Windows; elsewhere the repro command writes them. With
 * `repro`, a button copies it. Dismissed, it stays gone until the agent asks again. Only a call since this tab opened counts: one before
 * it went to the QA window, which answered it with the picture. Not shown where the server takes a tab's pictures in the app's hidden
 * window (`windowTakes`: the desktop app on Windows): the answer had them.
 */
export function PictureHint({
  activity,
  inWindow,
  windowTakes = false,
  repro,
  onCopy,
  since,
}: { activity: readonly Activity[]; inWindow: boolean; windowTakes?: boolean; repro?: string; onCopy?: (command: string) => void; since?: number }) {
  const asked = activity.filter((a) => PICTURE_TOOLS.includes(a.tool)).at(-1)?.at ?? 0;
  const [opened] = useState(() => since ?? Date.now());
  const [dismissed, setDismissed] = useState(0);
  if (inWindow || windowTakes || asked < opened || asked <= dismissed) return null;
  return (
    <div role="status" data-qa2-picture-hint="" className="flex items-center gap-3 border-b border-ui-subtle bg-ui-active px-4 py-1 text-micro text-ui-1">
      <span>The agent asked for a picture. This page can't take one: the desktop app takes pictures on its own on Windows; elsewhere, run the repro command.</span>
      {repro && onCopy && (
        <button type="button" data-qa2-picture-copy="" className={ACTION} onClick={() => onCopy(repro)}>
          Copy repro command
        </button>
      )}
      <button type="button" data-qa2-picture-dismiss="" aria-label="Dismiss" className={cn(ACTION, "ml-auto")} onClick={() => setDismissed(asked)}>
        Dismiss
      </button>
    </div>
  );
}
