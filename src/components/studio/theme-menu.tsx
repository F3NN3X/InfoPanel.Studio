import { useEffect, useState } from "react";
import { ChevronRight, FileArchive, FolderOpen, MoreHorizontal } from "lucide-react";
import { FOCUS_RING } from "@/components/ui/button";
import { Menu } from "@/components/ui/menu";
import { cn } from "@/lib/utils";
import { ThemeApplyScreens, type ThemeApplyScreensProps } from "./theme-look-card";
import { ThemeNameInput } from "./theme-name-input";

/** What Ctrl K can ask the menu for (its items that open something). */
export type ThemeMenuRequest = { what: "import" | "save" | "apply"; seq: number };

export interface ThemeMenuProps {
  /** Save as new theme: the name field offers `saveName`, Enter saves. */
  saveName: string;
  onSave: (name: string) => void;
  /** Update ‹name›: a saved theme with changes. */
  update?: { name: string; text: string; onUpdate: () => void };
  /** Reset to ‹name› and its sub-text; none without a theme to go back to. */
  reset?: { name: string; text: string; onReset: () => void };
  /** Import a pack: packs are off on this server, or the folder / zip picker. */
  importOff: boolean;
  onImport: (what: "folder" | "zip") => void;
  /** Saved themes only. */
  onRename?: (name: string) => void;
  onDuplicate?: () => void;
  onDelete?: () => void;
  /** Apply to other screens…: the screen's theme and the other screens (a screen-level theme with other screens). */
  apply?: Pick<ThemeApplyScreensProps, "name" | "screens" | "onApply">;
  /** Lock all / Unlock all at Screen level. */
  lock?: { on: boolean; screen: string; onToggle: () => void };
  request?: ThemeMenuRequest;
}

type Mode = "menu" | "save" | "rename" | "apply";

/**
 * The header's ⋯ menu: Import a pack, Save as new theme, Update ‹name›, Reset to the theme, Rename, Duplicate, Apply to
 * other screens…, Lock all and Delete. The ones that ask for something (a name, the screens) swap the ⋯ for that field or
 * popover until it is done.
 */
export function ThemeMenu({ saveName, onSave, update, reset, importOff, onImport, onRename, onDuplicate, onDelete, apply, lock, request }: ThemeMenuProps) {
  const [mode, setMode] = useState<Mode>("menu");
  const [open, setOpen] = useState(false);
  // Ctrl K: Import a pack opens the menu on it; Save as new theme and Apply to other screens… open their own field.
  useEffect(() => {
    if (!request) return;
    if (request.what === "import") setOpen(true);
    else if (request.what === "save") setMode("save");
    else if (apply) setMode("apply");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request?.seq]);
  if (mode === "save" || (mode === "rename" && onRename))
    return (
      <div className="flex w-56 items-center">
        <ThemeNameInput
          initial={mode === "save" ? saveName : ""}
          label="Theme name"
          onDone={(n) => {
            setMode("menu");
            if (n) (mode === "save" ? onSave : onRename!)(n);
          }}
        />
      </div>
    );
  if (mode === "apply" && apply) return <ThemeApplyScreens {...apply} defaultOpen onOpenChange={(o) => !o && setMode("menu")} />;
  return (
    <Menu.Root open={open} onOpenChange={setOpen}>
      <Menu.Trigger
        aria-label="Theme actions"
        title="Theme actions"
        className={cn("inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-ui-md text-ui-3 hover:bg-ui-raised hover:text-ui-1 data-popup-open:bg-ui-raised data-popup-open:text-ui-1", FOCUS_RING)}
      >
        <MoreHorizontal className="h-4 w-4" strokeWidth={1.5} />
      </Menu.Trigger>
      <Menu.Content sideOffset={4} align="end" className="w-70">
        <Menu.SubmenuRoot>
          <Menu.SubmenuTrigger disabled={importOff} title={importOff ? "Packs are turned off on this server" : undefined}>
            <span className="flex-1">Import a pack</span>
            <ChevronRight className="h-3 w-3 text-ui-4" />
          </Menu.SubmenuTrigger>
          <Menu.Content alignOffset={-4}>
            <Menu.Item onClick={() => onImport("folder")}>
              <span className="flex items-center gap-2">
                <FolderOpen className="h-4 w-4 text-ui-hint" aria-hidden />
                Import a folder
              </span>
            </Menu.Item>
            <Menu.Item onClick={() => onImport("zip")}>
              <span className="flex items-center gap-2">
                <FileArchive className="h-4 w-4 text-ui-hint" aria-hidden />
                Import a zip
              </span>
            </Menu.Item>
          </Menu.Content>
        </Menu.SubmenuRoot>
        <Menu.Separator />
        <Menu.Item onClick={() => setMode("save")}>Save as new theme</Menu.Item>
        {update && (
          <Menu.Item className="h-auto flex-col items-start gap-0.5 py-1.5" onClick={update.onUpdate}>
            <span>Update {update.name}</span>
            <span className="text-caption leading-snug text-ui-3">{update.text}</span>
          </Menu.Item>
        )}
        <Menu.Item className="h-auto flex-col items-start gap-0.5 py-1.5" disabled={!reset} onClick={reset?.onReset}>
          <span>Reset to {reset ? reset.name : "a theme"}</span>
          <span className="text-caption leading-snug text-ui-3">{reset?.text ?? "This was not applied from a theme. Save it first."}</span>
        </Menu.Item>
        <Menu.Separator />
        <Menu.Item disabled={!onRename} onClick={() => setMode("rename")}>
          Rename
        </Menu.Item>
        <Menu.Item disabled={!onDuplicate} onClick={onDuplicate}>
          Duplicate
        </Menu.Item>
        {apply && <Menu.Item onClick={() => setMode("apply")}>Apply to other screens…</Menu.Item>}
        {lock && (
          <Menu.Item onClick={lock.onToggle}>
            {lock.on ? "Unlock all" : "Lock all"}
            <span className="text-caption text-ui-3">{lock.on ? `Unlock every section of ${lock.screen}` : `Force every section on ${lock.screen}`}</span>
          </Menu.Item>
        )}
        {onDelete && (
          <>
            <Menu.Separator />
            <Menu.Item danger onClick={onDelete}>
              Delete
            </Menu.Item>
          </>
        )}
      </Menu.Content>
    </Menu.Root>
  );
}
