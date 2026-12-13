import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { cn } from "@/lib/utils";
import { copyText } from "./claude";
import type { FindingGroup } from "./design/fixtures";
import { ACTION } from "./Notes";
import { SEVERITY_DOT } from "./tone";

interface FindingGroupCardProps {
  group: FindingGroup;
  /** The selected frame's key; the size button of that frame reads pressed. */
  selectedFrame: string;
  onSelectFrame: (key: string) => void;
  /** Mark it Accepted ("known, fine here"), with the reason typed (may be empty). */
  onAccept: (group: FindingGroup, reason: string) => void;
  onReopen: (group: FindingGroup) => void;
}

/**
 * One finding for one cause: what is wrong and by how much, the sizes it shows at (each selects its frame), the element by part name with
 * its DOM path under it, copyable, and Accept ("known, fine here") with an optional reason. An accepted one says so and why.
 */
export function FindingGroupCard({ group, selectedFrame, onSelectFrame, onAccept, onReopen }: FindingGroupCardProps) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [copied, setCopied] = useState(false);
  const accepted = group.accepted;
  const finish = (ok: boolean) => {
    if (ok) onAccept(group, reason.trim());
    setAsking(false);
    setReason("");
  };
  return (
    <div data-qa2-group={group.id} data-qa2-accepted={accepted ? "" : undefined} className={cn("flex flex-col gap-1 rounded-ui-md border border-ui-subtle bg-ui-panel p-2", accepted && "opacity-90")}>
      <span className="flex items-center gap-1.5 text-caption font-medium text-ui-1">
        <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", accepted ? "border border-ui-control" : SEVERITY_DOT[group.severity])} />
        {group.title}
        {accepted && (
          <span data-qa2-accepted-chip="" className="ml-auto shrink-0 rounded-full border border-ui-strong px-1.5 text-nano font-medium text-ui-2">
            Accepted
          </span>
        )}
      </span>
      <span className="flex flex-wrap items-center gap-1 text-micro text-ui-3">
        <span>Seen at</span>
        {group.frames.map((f) => (
          <button key={f.key} type="button" data-qa2-group-size={f.key} data-qa2-group-size-accepted={f.accepted ? "" : undefined} aria-pressed={selectedFrame === f.key} title={`Select the ${f.label} frame${f.accepted ? " (accepted there)" : ""}`} onClick={() => onSelectFrame(f.key)} className={cn("rounded-full border px-1.5 font-ui-mono text-micro focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ui-accent", selectedFrame === f.key ? "border-ui-accent bg-ui-active text-ui-1" : "border-ui-subtle text-ui-2 hover:border-ui-hover-edge hover:text-ui-1")}>
            {f.label}
            {f.accepted && <span aria-hidden> ✓</span>}
          </button>
        ))}
      </span>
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
        <span className="flex gap-1.5 pt-1">
          {accepted ? (
            <button type="button" data-qa2-reopen="" className={ACTION} onClick={() => onReopen(group)}>
              Reopen
            </button>
          ) : (
            <button type="button" data-qa2-accept="" title="Known, fine here: it stops counting toward the red dot" className={ACTION} onClick={() => setAsking(true)}>
              Accept…
            </button>
          )}
        </span>
      )}
    </div>
  );
}
