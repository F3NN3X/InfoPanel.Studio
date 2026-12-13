import { useState } from "react";
import { ArrowRight, Copy, Bot } from "lucide-react";
import { Button, FOCUS_RING } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { activityText } from "./activity";
import type { Proposal } from "./channel";
import { ProposalBar, useConnected } from "./AgentChannel";
import { copyText } from "./agent";
import { useSends } from "./AgentTab";
import { tagOf } from "./notes-view";
import { noteRowPatch } from "./note-targets";
import type { QaPage } from "./use-qa-page";
import { noteText } from "@/qa/engine";

/** The six MCP tools, each in a line, with how many calls the page has been told of since it opened. */
const TOOLS: readonly (readonly [name: string, what: string])[] = [
  ["qa_inbox", "Reads what you sent, up to 8 unread, and marks it read."],
  ["qa_open", "Opens a widget or layout, with its Panel, Look and data."],
  ["qa_check", "Checks the visible frames, or starts Check all."],
  ["qa_findings", "Lists findings by kind, with Check all's progress."],
  ["qa_shot", "Pictures of up to 8 frames, and the repro command."],
  ["qa_resolve", "Proposes a note as fixed; you confirm it here."],
];

/** The shown sends and actions. */
const RECENT = 5;
const CARD = "flex flex-col overflow-hidden rounded-xl border border-ui-subtle bg-ui-panel";
const LABEL = "text-micro font-medium uppercase tracking-wider text-ui-3";
const hhmm = (at: number) => new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/** How long ago a call was, as the connection card says it: "40 s ago", "3 min ago". */
export function agoText(lastCall: number, now: number): string {
  const s = Math.max(0, Math.round((now - lastCall) / 1000));
  return s < 90 ? `${s} s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
}

const Row = ({ children, last, attr }: { children: React.ReactNode; last?: boolean; attr?: Record<string, string> }) => (
  <li {...attr} className={cn("flex min-h-8.5 items-center gap-3 px-4 py-1", !last && "border-b border-ui-subtle")}>
    {children}
  </li>
);

/** The Agent screen (`view=agent`): the connection, its tools and what was sent on the left; the proposals waiting and the agent's activity on the right. */
export function AgentScreen(q: QaPage) {
  const { agent, catalog, set, url, settle, staleOf, sharesNotes, design, designed, setPageView } = q;
  const connected = useConnected(agent.lastCall);
  const sent = useSends(agent);
  const [copied, setCopied] = useState<"config" | "command" | "">("");
  const on = agent.status === "on";
  const endpoint = `http://${window.location.host}/mcp`;
  const config = JSON.stringify({ mcpServers: { "infopanel-qa": { type: "http", url: endpoint } } }, null, 2);
  const command = `claude mcp add --transport http infopanel-qa ${endpoint}`;
  const titleOf = (id: string) => catalog.find((m) => m.id === id)?.title ?? id;
  const waiting = agent.proposals.length + (designed?.agentCount ?? 0);
  const state = connected ? "Agent connected" : agent.status === "off" ? "Agent not reachable" : agent.status === "checking" ? "Checking the app's server…" : "Agent idle";
  const detail = agent.status === "off" ? "Copy only: the app's server does not answer for the agent here." : agent.lastCall ? `last call ${agoText(agent.lastCall, Date.now())}` : "no call since the server started";
  const copy = async (which: "config" | "command") => {
    setCopied((await copyText(which === "config" ? config : command)) ? which : "");
    setTimeout(() => setCopied(""), 2000);
  };
  const openNote = (p: Proposal) => {
    setPageView("widgets");
    set(noteRowPatch({ widget: p.noteKey.widget, key: p.noteKey.span }, url.canvas));
  };
  return (
    <div data-qa2-view="agent" data-qa2-agent-state={connected ? "connected" : agent.status === "on" ? "idle" : agent.status} className="flex min-h-0 min-w-0 flex-1 gap-2">
      <section aria-label="Connection and tools" className="flex w-110 shrink-0 flex-col gap-2 overflow-y-auto">
        <div data-qa2-connection="" className={cn(CARD, "shrink-0 gap-3 p-4")}>
          <p className="flex items-center">
            <span className={LABEL}>Connection</span>
            <span className="ml-auto text-micro text-ui-3">MCP over HTTP</span>
          </p>
          <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-ui-strong px-2.5 py-0.5 text-caption text-ui-1">
              <span aria-hidden className={cn("h-2 w-2 rounded-full", connected ? "bg-ui-ok" : "bg-ui-active")} />
              {state}
            </span>
            <span className="text-micro text-ui-3">{detail}</span>
          </p>
          <p className="flex items-baseline gap-3 text-caption">
            <span className="w-16 shrink-0 text-ui-3">Endpoint</span>
            <span data-qa2-endpoint="" className="min-w-0 break-all font-ui-mono text-micro text-ui-1">{endpoint}</span>
          </p>
          <div>
            <p className="mb-1.5 text-micro text-ui-3">Add this to your agent's MCP config once:</p>
            <div className="flex items-start gap-2 rounded-ui-md border border-ui-subtle bg-ui-app py-2 pl-3 pr-2">
              <pre data-qa2-mcp-config="" className="min-w-0 flex-1 overflow-x-auto font-ui-mono text-micro leading-normal text-ui-1">{config}</pre>
              <Button small variant="ghost" data-qa2-mcp-config-copy="" icon={<Copy strokeWidth={1.5} />} onClick={() => void copy("config")}>
                {copied === "config" ? "Copied" : "Copy"}
              </Button>
            </div>
          </div>
          <div>
            <p className="mb-1.5 text-micro text-ui-3">Claude Code:</p>
            <div className="flex items-start gap-2 rounded-ui-md border border-ui-subtle bg-ui-app py-2 pl-3 pr-2">
              <code data-qa2-mcp-command="" className="min-w-0 flex-1 break-all font-ui-mono text-micro leading-normal text-ui-1">
                <span aria-hidden className="select-none text-ui-hint">$ </span>
                {command}
              </code>
              <Button small variant="ghost" data-qa2-mcp-copy="" icon={<Copy strokeWidth={1.5} />} onClick={() => void copy("command")}>
                {copied === "command" ? "Copied" : "Copy"}
              </Button>
            </div>
          </div>
          <p className="text-micro leading-normal text-ui-3">Debug mode must be on. Loopback only: no password. The most recent visible QA tab receives the agent's commands, else the app's hidden QA window.</p>
        </div>
        <div data-qa2-tools="" className={cn(CARD, "shrink-0")}>
          <p className="flex h-10 items-center gap-1.5 border-b border-ui-subtle px-4">
            <span className={LABEL}>Tools</span>
            <span className="font-ui-mono text-micro text-ui-hint">{TOOLS.length}</span>
            <span className="ml-auto text-micro text-ui-3">Calls since this page opened</span>
          </p>
          <ul>
            {TOOLS.map(([name, what], i) => (
              <Row key={name} last={i === TOOLS.length - 1} attr={{ "data-qa2-tool": name }}>
                <span className="w-24 shrink-0 font-ui-mono text-micro text-ui-1">{name}</span>
                <span className="min-w-0 flex-1 text-micro text-ui-2">{what}</span>
                <span data-qa2-tool-calls={agent.calls[name] ?? 0} title="Calls since this page opened" className={cn("w-8 shrink-0 text-right font-ui-mono text-micro", agent.calls[name] ? "text-ui-1" : "text-ui-hint")}>{agent.calls[name] ?? 0}</span>
              </Row>
            ))}
          </ul>
        </div>
        <div data-qa2-sent-card="" className={cn(CARD, "shrink-0")}>
          <p className="flex h-10 items-center gap-1.5 border-b border-ui-subtle px-4">
            <span className={LABEL}>Sent</span>
            <span className="font-ui-mono text-micro text-ui-hint">{sent.length}</span>
            <span className="ml-auto text-micro text-ui-3">Read when the agent calls qa_inbox</span>
          </p>
          <ul aria-label="Recent sends">
            {sent
              .slice(-RECENT)
              .reverse()
              .map((item, i, all) => (
                <Row key={item.id} last={i === all.length - 1} attr={{ "data-qa2-recent": item.read ? "read" : "unread" }}>
                  <span className="min-w-0 flex-1 truncate text-micro text-ui-2">{item.text || item.context.split("\n")[0]}</span>
                  <span className="font-ui-mono text-nano text-ui-3">{hhmm(item.at)}</span>
                  <span className={cn("w-14 shrink-0 text-micro", item.read ? "text-ui-ok-text" : "text-ui-3")}>{item.read ? "Read" : "Unread"}</span>
                </Row>
              ))}
            {!sent.length && <li className="px-4 py-2.5 text-micro text-ui-3">{on ? "Nothing sent yet (Shift+C)." : "Sending needs the app's server."}</li>}
          </ul>
        </div>
      </section>
      <main className={cn(CARD, "min-w-0 flex-1")}>
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-ui-subtle px-5">
          <span className={LABEL}>Proposals waiting</span>
          <span data-qa2-waiting={waiting} className="font-ui-mono text-micro text-ui-hint">{waiting}</span>
          <span className="ml-auto text-micro text-ui-3">Confirm only marks the note fixed. Agent never edits notes.</span>
        </header>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-4">
          <ul aria-label="Proposals" className="flex flex-col gap-3">
            {agent.proposals.map((p) => (
              <li key={p.id} data-qa2-agent-proposal={p.id} className="flex flex-col gap-2 rounded-ui-lg border border-ui-strong bg-ui-app p-4">
                <p className="flex items-center gap-2 text-caption">
                  <Bot aria-hidden className="h-3.5 w-3.5 text-ui-2" strokeWidth={1.5} />
                  <span className="font-medium text-ui-1">{titleOf(p.noteKey.widget)}</span>
                  <span className="rounded-ui-sm border border-ui-subtle px-1.5 font-ui-mono text-micro text-ui-1">{tagOf(p.noteKey.span)}</span>
                  <span className="ml-auto font-ui-mono text-micro text-ui-3">{hhmm(p.at)}</span>
                </p>
                <p className="text-micro text-ui-3">
                  Note · <span className="text-ui-2">{noteText(p.note)}</span>
                </p>
                <ProposalBar bare proposal={p} readOnly={!sharesNotes} stale={staleOf(p)} onConfirm={() => void settle(p, "confirm")} onReject={() => void settle(p, "reject")} />
                <button type="button" data-qa2-proposal-open={`${p.noteKey.widget} ${p.noteKey.span}`} className={cn("inline-flex items-center gap-1 self-start rounded-ui-sm px-1.5 py-0.5 text-micro text-ui-2 hover:text-ui-1", FOCUS_RING)} onClick={() => openNote(p)}>
                  Open in QA
                  <ArrowRight aria-hidden className="h-3.5 w-3.5" strokeWidth={1.5} />
                </button>
              </li>
            ))}
            {design.on && designed?.agent}
            {!waiting && <li className="text-caption text-ui-3">Nothing waits. When the agent proposes a note fixed, its proof is here, with Confirm and Reject.</li>}
          </ul>
          <p className="mt-2 flex items-center gap-2">
            <span className={LABEL}>Activity</span>
            <span className="font-ui-mono text-micro text-ui-hint">{agent.activity.length}</span>
          </p>
          <ul aria-label="Activity" className="overflow-hidden rounded-ui-lg border border-ui-subtle">
            {[...agent.activity].reverse().map((a, i, all) => (
              <Row key={a.call ?? `${a.at} ${i}`} last={i === all.length - 1} attr={{ "data-qa2-agent-activity": a.tool }}>
                <span className="w-11 shrink-0 font-ui-mono text-micro text-ui-3">{hhmm(a.at)}</span>
                <span className={cn("min-w-0 flex-1 truncate text-caption", i === 0 ? "text-ui-1" : "text-ui-2")}>{activityText(a)}</span>
                <span className="shrink-0 font-ui-mono text-nano text-ui-hint">{a.tool}</span>
              </Row>
            ))}
            {!agent.activity.length && <li className="px-4 py-2.5 text-caption text-ui-3">No calls since the server started.</li>}
          </ul>
        </div>
      </main>
    </div>
  );
}
