import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** The notice's words for the installed themes: in Browse, and over the strip on Customise. */
export const THEMES_UNREAD = "Couldn't read your installed themes, so these may be out of date, or some missing.";

interface UnreadNoticeProps {
  /** What couldn't be read, and what the list on show is then. */
  children: ReactNode;
  onRetry: () => void;
  className?: string;
}

/** Over a list the server couldn't give just now (a store's folder it can't read, no network): the last one stays on show, and this says so. */
export function UnreadNotice({ children, onRetry, className }: UnreadNoticeProps) {
  return (
    <p role="status" data-unread className={cn("flex flex-wrap items-center gap-3 text-caption text-ui-3", className)}>
      {children}
      <Button small onClick={onRetry}>
        Try again
      </Button>
    </p>
  );
}
