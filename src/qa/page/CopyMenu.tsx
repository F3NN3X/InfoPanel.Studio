import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Copy } from "lucide-react";
import { FOCUS_RING } from "@/components/ui/button";
import { Menu } from "@/components/ui/menu";
import { cn } from "@/lib/utils";

interface CopyMenuProps {
  /** What this widget (or page) shows, as text for the agent: the click's default. */
  onCopyWidget: () => Promise<boolean>;
  /** Everything the page holds (Check all's results and the notes), by widget. */
  onCopyAll: () => Promise<boolean>;
  /** Is there anything held to copy? Not: "Everything" is off, with its reason as its title (it would copy a header and a zero). */
  hasAll: boolean;
  /** The menu starts open (a design scene). */
  openOnStart?: boolean;
}

/**
 * The one Copy button (it folds Copy for agent and Copy all): a click copies "This widget", the default; the arrow opens "This widget"
 * and "Everything". The button says Copied or Copy failed for a moment after either.
 */
export function CopyMenu({ onCopyWidget, onCopyAll, hasAll, openOnStart }: CopyMenuProps) {
  const [copied, setCopied] = useState<boolean>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const run = (copy: () => Promise<boolean>) =>
    void copy().then((ok) => {
      setCopied(ok);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(undefined), 1500);
    });
  const item = "flex-col items-start justify-center gap-0 h-auto py-1.5";
  return (
    <span className="inline-flex" role="group" aria-label="Copy">
      <span className="sr-only" role="status" aria-live="polite">
        {copied === undefined ? "" : copied ? "Copied" : "Copy failed"}
      </span>
      <button type="button" data-qa2-copy="" aria-label="Copy" title="Copy what this widget shows as text for the agent" className={cn("inline-flex h-8 items-center justify-center gap-1.5 rounded-l-ui-md text-caption text-ui-2 hover:bg-ui-hover hover:text-ui-1", FOCUS_RING, copied === undefined ? "w-8" : "px-2")} onClick={() => run(onCopyWidget)}>
        {copied ? <Check aria-hidden className="h-4 w-4" strokeWidth={1.5} /> : <Copy aria-hidden className="h-4 w-4" strokeWidth={1.5} />}
        {copied === undefined ? null : copied ? "Copied" : "Copy failed"}
      </button>
      <Menu.Root defaultOpen={openOnStart}>
        <Menu.Trigger aria-label="Copy options" title="Copy options: this widget or everything" data-qa2-copy-menu="" className={cn("inline-flex h-8 w-5 items-center justify-center rounded-r-ui-md text-ui-3 hover:bg-ui-hover hover:text-ui-1 data-popup-open:bg-ui-active", FOCUS_RING)}>
          <ChevronDown aria-hidden className="h-3.5 w-3.5" strokeWidth={1.5} />
        </Menu.Trigger>
        <Menu.Content align="end" className="min-w-64">
          <Menu.Item data-qa2-copy-widget="" className={item} onClick={() => run(onCopyWidget)}>
            <span className="text-ui-1">This widget</span>
            <span className="text-micro text-ui-3">What is shown now. The default.</span>
          </Menu.Item>
          <Menu.Item data-qa2-copy-all="" className={item} disabled={!hasAll} title={hasAll ? undefined : "Nothing checked or noted yet: Check all first"} onClick={() => run(onCopyAll)}>
            <span className="text-ui-1">Everything</span>
            <span className="text-micro text-ui-3">Every finding and note the page holds, by widget.</span>
          </Menu.Item>
        </Menu.Content>
      </Menu.Root>
    </span>
  );
}
