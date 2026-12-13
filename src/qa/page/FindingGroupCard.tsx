import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { cn } from "@/lib/utils";
import { copyText } from "./agent";
import type { FindingGroup } from "./design/fixtures";
import { ACTION } from "./Notes";
import { StatusShape } from "./StatusShape";

interface FindingGroupCardProps {
  group: FindingGroup;
  /** What the group's kind is called ("Cut text", "Theme flag"). */
  kind: string;
  /** The selected frame's key; the size tag of that frame reads pressed. */
  selectedFrame: string;
  /** This cause is the selected finding: its element is boxed on the frame. */
  selected: boolean;
  /** The card was clicked: it becomes the selected finding. */
  onSelect: (group: FindingGroup) => void;
  onSelectFrame: (key: string) => void;
  /** Writes a note on the cause's frame. */
  onNote: (group: FindingGroup) => void;
  onSend: () => void;
  /** Mark it Accepted ("known, fine here"), with the reason typed (may be empty). */
  onAccept: (group: FindingGroup, reason: string) => void;
  onReopen: (group: FindingGroup) => void;
  /** Free: this cause was not there at the size checked before this one. */
  isNew?: boolean;
}

/**
 * One finding for one cause: its kind and where, what is wrong and by how much, the element by part name with its DOM path in an inset
 * (copyable), the sizes it is seen at (each selects its frame), and Note, Accept here ("known, fine here", with an optional reason) and
 * Send to agent. An accepted one says so and why.
 */
export function FindingGroupCard({ group, kind, selectedFrame, selected, onSelect, onSelectFrame, onNote, onSend, onAccept, onReopen, isNew }: FindingGroupCardProps) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [copied, setCopied] = useState(false);
  const accepted = group.accepted;
  const here = group.frames.find((f) => f.key === selectedFrame) ?? group.frames[0];
  const finish = (ok: boolean) => {
    if (ok) onAccept(group, reason.trim());
    setAsking(false);
    setReason("");
  };
  return (
    <div data-qa2-group={group.id} data-qa2-accepted={accepted ? "" : undefined} aria-current={selected ? "true" : undefined} className={cn("flex flex-col gap-1.5 rounded-ui-lg border bg-ui-panel p-3", selected ? "border-ui-accent" : "border-ui-subtle", accepted && "opacity-90")}>
      <button type="button" data-qa2-group-select={group.id} title="Box this element on its frame" onClick={() => onSelect(group)} className="-m-1 flex flex-col items-start gap-1 rounded-ui-md p-1 text-left focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ui-accent">
        <span className="flex w-full items-center gap-1.5 text-micro text-ui-2">
          <StatusShape status={accepted ? "unchecked" : group.severity === "error" ? "error" : group.severity === "warn" ? "warn" : "note"} />
          <b className="font-medium text-ui-1">{kind}</b>
          {isNew && <span data-qa2-new="" className="rounded-full border border-ui-warn px-1.5 text-nano font-medium text-ui-warn-text">new</span>}
          {here && <span className="font-ui-mono text-ui-3">· {here.label.replace("x", "×")}</span>}
          {accepted && (
            <span data-qa2-accepted-chip="" className="ml-auto shrink-0 rounded-full border border-ui-strong px-1.5 text-nano font-medium text-ui-2">
              Accepted
            </span>
          )}
        </span>
        <span className="text-body font-medium leading-snug text-ui-1">{group.title}</span>
        {group.detail && <span className="text-micro leading-snug text-ui-3">{group.detail}</span>}
      </button>
      <div className="flex flex-col gap-1 rounded-ui-md border border-ui-subtle bg-ui-app px-2 py-1.5">
        <span data-qa2-part={group.part.name} className="font-ui-mono text-micro text-ui-1">
          {group.part.name}
        </span>
        {!group.part.named && <span className="text-nano text-ui-warn-text">This element has no part name; it is named by its nearest named ancestor and its tag.</span>}
        {group.part.domPath && (
          <span className="flex items-start gap-1">
            <span className="min-w-0 flex-1 break-all font-ui-mono text-nano text-ui-3">{group.part.domPath}</span>
            <button
              type="button"
              aria-label="Copy the DOM path"
              title="Copy the DOM path"
              data-qa2-copy-path=""
              onClick={() =>
                void copyText(group.part.domPath).then((ok) => {
                  setCopied(ok);
                  setTimeout(() => setCopied(false), 1500);
                })
              }
              className="grid h-4 w-4 shrink-0 place-items-center rounded-ui-sm text-ui-3 hover:text-ui-1 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ui-accent"
            >
              {copied ? <Check aria-hidden className="h-3 w-3" /> : <Copy aria-hidden className="h-3 w-3" />}
            </button>
          </span>
        )}
      </div>
      <span className="flex flex-wrap items-center gap-1 text-micro text-ui-3">
        <span>seen at</span>
        {group.frames.map((f) => (
          <button key={f.key} type="button" data-qa2-group-size={f.key} data-qa2-group-size-accepted={f.accepted ? "" : undefined} aria-pressed={selectedFrame === f.key} title={`Select the ${f.label} frame${f.accepted ? " (accepted there)" : ""}`} onClick={() => onSelectFrame(f.key)} className={cn("rounded-ui-sm border px-1.5 font-ui-mono text-micro focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ui-accent", selectedFrame === f.key ? "border-ui-accent bg-ui-active text-ui-1" : "border-ui-subtle bg-ui-app text-ui-2 hover:border-ui-hover-edge hover:text-ui-1")}>
            {f.label}
            {f.accepted && <span aria-hidden> ✓</span>}
          </button>
        ))}
      </span>
      {accepted && <span data-qa2-accept-reason="" className="text-micro text-ui-2">{accepted.reason || "No reason given."}</span>}
      {asking ? (
        <span className="flex flex-col gap-1.5 pt-1">
          <input
            autoFocus
            aria-label="Why it is fine here (optional)"
            placeholder="Why it is fine here (optional)"
            value={reason}
            data-qa2-accept-reason-input=""
            onChange={(e) => setReason(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") finish(true);
              else if (e.key === "Escape") finish(false);
              else return;
              e.preventDefault();
              e.stopPropagation();
            }}
            className="h-6 w-full rounded-ui-sm border border-ui-strong bg-ui-raised px-2 text-micro text-ui-1 placeholder:text-ui-3 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ui-accent"
          />
          <span className="flex gap-1.5">
            <button type="button" data-qa2-accept-confirm="" className={ACTION} onClick={() => finish(true)}>
              Accept
            </button>
            <button type="button" className={ACTION} onClick={() => finish(false)}>
              Cancel
            </button>
          </span>
        </span>
      ) : (
        <span className="flex flex-wrap gap-1.5 pt-0.5">
          <button type="button" data-qa2-group-note={group.id} title="A note on this frame, with what is wrong" className={ACTION} onClick={() => onNote(group)}>
            Note
          </button>
          {accepted ? (
            <button type="button" data-qa2-reopen="" className={ACTION} onClick={() => onReopen(group)}>
              Reopen
            </button>
          ) : (
            <button type="button" data-qa2-accept="" title="Known, fine here: it stops counting toward the red dot" className={ACTION} onClick={() => setAsking(true)}>
              Accept here
            </button>
          )}
          <button type="button" data-qa2-group-send={group.id} title="Send what this page shows to the agent" className={ACTION} onClick={onSend}>
            Send to agent
          </button>
        </span>
      )}
    </div>
  );
}
