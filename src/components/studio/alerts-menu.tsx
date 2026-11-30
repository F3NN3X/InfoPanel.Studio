import { Check, MoreHorizontal } from "lucide-react";
import { FOCUS_RING } from "@/components/ui/button";
import { Menu } from "@/components/ui/menu";
import { cn } from "@/lib/utils";

interface AlertsMenuProps {
  /** The master switch (`alerts.enabled`). */
  enabled: boolean;
  onEnabled: (on: boolean) => void;
  /** Muted for now (the runtime state); `canMute` is false while the server is unreachable. */
  muted: boolean;
  canMute: boolean;
  onMute: (on: boolean) => void;
  onDefaults: () => void;
}

/** A row that is on or off: the check shows at the end while it is on. */
function CheckItem({ checked, disabled, onClick, children }: { checked: boolean; disabled?: boolean; onClick: () => void; children: string }) {
  return (
    <Menu.Item role="menuitemcheckbox" aria-checked={checked} disabled={disabled} onClick={onClick}>
      {children}
      <Check className={cn("h-3.5 w-3.5", checked ? "text-ui-accent-text" : "invisible")} aria-hidden />
    </Menu.Item>
  );
}

/** The Alerts bar's ⋯ menu: Alerts on, Mute for 1 h, then Defaults…. The state shows as a chip in the bar while either is set. */
export function AlertsMenu({ enabled, onEnabled, muted, canMute, onMute, onDefaults }: AlertsMenuProps) {
  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label="Alert options"
        title="Alert options"
        className={cn("inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-ui-md text-ui-3 hover:bg-ui-raised hover:text-ui-1 data-popup-open:bg-ui-raised data-popup-open:text-ui-1", FOCUS_RING)}
      >
        <MoreHorizontal className="h-4 w-4" strokeWidth={1.5} />
      </Menu.Trigger>
      <Menu.Content align="end" className="min-w-52">
        <CheckItem checked={enabled} onClick={() => onEnabled(!enabled)}>
          Alerts on
        </CheckItem>
        <CheckItem checked={muted} disabled={!canMute} onClick={() => onMute(!muted)}>
          Mute for 1 h
        </CheckItem>
        <Menu.Separator />
        <Menu.Item onClick={onDefaults}>Defaults…</Menu.Item>
      </Menu.Content>
    </Menu.Root>
  );
}
