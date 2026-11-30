import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { moreKey, setMoreOpen, useMoreOpen } from "./inspector/more-rows";
import { SettingSection } from "./setting-card";

/**
 * A closed-by-default group of the rule editor (Timing, Also do, Override defaults): the accordion Theme's Advanced cards use, with
 * one line saying what is inside while it is closed. Open or closed is remembered for the session.
 */
export function AlertFold({ id, title, icon, summary, children }: { id: string; title: string; icon: LucideIcon; summary: string; children: ReactNode }) {
  const key = moreKey("alerts", id);
  const open = useMoreOpen(key);
  return (
    <SettingSection
      id={`alerts-${id}`}
      title={title}
      icon={icon}
      changed={0}
      pill={open ? undefined : <span className="min-w-0 truncate text-caption font-normal text-ui-3">{summary}</span>}
      open={open}
      onToggle={() => setMoreOpen(key, !open)}
    >
      {children}
    </SettingSection>
  );
}
