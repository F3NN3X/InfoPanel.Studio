/**
 * A card's actions in one list, read by both of its menus: the ⋯ button's and the right-click one, so they always
 * offer the same items in the same order (Screens' screen and saved cards, the InfoPanel home's profile cards).
 */
import { Fragment, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Menu } from "@/components/ui/menu";
import { ChevronRight, MoreHorizontal, type LucideIcon } from "lucide-react";
import { FOCUS_RING } from "@/components/ui/button";
import { ContextMenu, type ContextMenuEntry } from "@/components/ui/context-menu";
import { cn } from "@/lib/utils";

export interface CardAction {
  id: string;
  label: string;
  icon: LucideIcon;
  run: () => void;
  disabled?: boolean;
  /** Red, after a separator (Delete, Remove). */
  danger?: boolean;
  /** It hands the cursor to the card's name field (Rename): the ⋯ menu must not take it back on close. */
  focusesField?: boolean;
  /** A disabled row's reason. */
  title?: string;
  /** A separator goes before this row, opening a new group (unless it is the first). */
  startsGroup?: boolean;
  /** Rows of a flyout beside this one ("Show on display ▸"); the row itself then runs nothing. A flyout's rows may have one of their own. */
  submenu?: readonly CardAction[];
}

/** Whether a separator sits before row `i`: the first danger row, or the start of a group. */
const separated = (actions: readonly CardAction[], i: number): boolean => i > 0 && (Boolean(actions[i].startsGroup) || (Boolean(actions[i].danger) && !actions[i - 1].danger));

/** The right-click menu's rows: the same actions, the groups and the danger ones after a separator. */
export function contextEntries(actions: readonly CardAction[]): ContextMenuEntry[] {
  return actions.flatMap((a, i): ContextMenuEntry[] => {
    const row: ContextMenuEntry = { id: a.id, label: a.label, icon: <a.icon />, disabled: a.disabled, danger: a.danger, title: a.title, onSelect: a.run, submenu: a.submenu && contextEntries(a.submenu) };
    return separated(actions, i) ? ["separator", row] : [row];
  });
}

/**
 * A card's right-click menu: the same actions as its ⋯ menu. `onContextMenu` goes on the card (a name field keeps the
 * browser's own menu); `menu` goes inside it, and its clicks never reach the card.
 */
export function useCardContextMenu(actions: readonly CardAction[] | undefined): { onContextMenu?: (e: MouseEvent) => void; menu: ReactNode } {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  if (!actions) return { menu: null };
  return {
    onContextMenu: (e) => {
      if (e.target instanceof HTMLInputElement) return;
      e.preventDefault();
      setAt({ x: e.clientX, y: e.clientY });
    },
    // The menu is portalled, but its clicks still bubble through React: they must not reach the card.
    menu: at && (
      <span className="contents" onClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.stopPropagation()}>
        <ContextMenu x={at.x} y={at.y} entries={contextEntries(actions)} onClose={() => setAt(null)} />
      </span>
    ),
  };
}

/** The ⋯ button and its menu. */
export function CardMenu({ actions, label }: { actions: readonly CardAction[]; label: string }) {
  // Rename hands the cursor to the card's name field: the menu must not take it back.
  const toField = useRef(false);
  return (
    <Menu.Root>
      <Menu.Trigger
        title={label}
        aria-label={label}
        className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-ui-3 hover:bg-ui-active hover:text-ui-1 data-popup-open:bg-ui-active data-popup-open:text-ui-1", FOCUS_RING)}
      >
        <MoreHorizontal className="h-3.5 w-3.5" />
      </Menu.Trigger>
      <Menu.Content
        align="end"
        onClick={(e) => e.stopPropagation()}
        finalFocus={() => {
          const skip = toField.current;
          toField.current = false;
          return !skip;
        }}
      >
        <ActionRows actions={actions} onRun={(a) => (toField.current = Boolean(a.focusesField))} />
      </Menu.Content>
    </Menu.Root>
  );
}

/** One level of the ⋯ menu: its rows, the separators between groups and a flyout for a row with `submenu` (to any depth). */
function ActionRows({ actions, onRun }: { actions: readonly CardAction[]; onRun: (a: CardAction) => void }) {
  return actions.map((a, i) => (
    <Fragment key={a.id}>
      {separated(actions, i) && <Menu.Separator />}
      {a.submenu ? (
        <Menu.SubmenuRoot>
          <Menu.SubmenuTrigger disabled={a.disabled} title={a.title}>
            <ActionLabel action={a} />
            <ChevronRight className="h-3 w-3 text-ui-4" />
          </Menu.SubmenuTrigger>
          <Menu.Content alignOffset={-4} onClick={(e) => e.stopPropagation()}>
            <ActionRows actions={a.submenu} onRun={onRun} />
          </Menu.Content>
        </Menu.SubmenuRoot>
      ) : (
        <Menu.Item
          danger={a.danger}
          disabled={a.disabled}
          title={a.title}
          onClick={() => {
            onRun(a);
            a.run();
          }}
        >
          <ActionLabel action={a} />
        </Menu.Item>
      )}
    </Fragment>
  ));
}

/** A menu row's icon and words. */
function ActionLabel({ action: a }: { action: CardAction }) {
  return (
    <span className="flex items-center gap-2">
      <a.icon className={cn("h-3.5 w-3.5", !a.danger && "text-ui-3")} />
      {a.label}
    </span>
  );
}
