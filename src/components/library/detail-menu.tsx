/**
 * The detail pane's ⋯ menu: the kind's secondary actions (Add to canvas, Duplicate, Optimize, Export…, Rename, Delete…) and,
 * where the item can go, Remove from library. The primary action stays a button beside it.
 */
import { Ellipsis, Trash2 } from "lucide-react";
import { Menu } from "@/components/ui/menu";
import type { DetailAction } from "./library-detail";

interface DetailMenuProps {
  actions: DetailAction[];
  /** Remove from library, for an item that can be removed. */
  onRemove?: () => void;
}

export function DetailMenu({ actions, onRemove }: DetailMenuProps) {
  if (actions.length === 0 && !onRemove) return null;
  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label="More actions"
        className="grid h-(--ui-h-field) w-8 shrink-0 place-items-center rounded-ui-md border border-ui-default text-ui-2 hover:bg-ui-hover hover:text-ui-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent data-popup-open:bg-ui-active"
      >
        <Ellipsis className="h-4 w-4" aria-hidden />
      </Menu.Trigger>
      <Menu.Content align="end" sideOffset={6}>
        {actions.map((a) => (
          <Menu.Item key={a.label} disabled={a.disabled} title={a.title} onClick={a.run}>
            <span className="flex items-center gap-2">
              <a.icon className="h-4 w-4 text-ui-3" strokeWidth={1.75} aria-hidden />
              {a.label}
            </span>
          </Menu.Item>
        ))}
        {onRemove && (
          <>
            {actions.length > 0 && <Menu.Separator />}
            <Menu.Item danger onClick={onRemove}>
              <span className="flex items-center gap-2">
                <Trash2 className="h-4 w-4" strokeWidth={1.75} aria-hidden />
                Remove from library
              </span>
            </Menu.Item>
          </>
        )}
      </Menu.Content>
    </Menu.Root>
  );
}
