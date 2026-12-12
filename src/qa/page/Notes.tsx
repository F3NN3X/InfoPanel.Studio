import { useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FIELD_BOX } from "@/components/ui/field";
import { Menu } from "@/components/ui/menu";
import { cn } from "@/lib/utils";
import type { NotesStoreKind } from "@/qa/data/notes-store";
import type { NoteRow, NoteTarget } from "./note-targets";

/** A note's action: the chrome's small raised button. */
export const ACTION = "inline-flex h-6 disabled:opacity-50 disabled:pointer-events-none items-center whitespace-nowrap rounded-ui-md border border-ui-strong bg-ui-raised px-2 text-micro text-ui-2 hover:border-ui-hover-edge hover:text-ui-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent";

/** What each action says: a store writes; read-only copies the JSON to paste into `notes.json`. */
export const noteLabels = (readOnly: boolean) =>
  readOnly ? { save: "Copy JSON", fixed: "Copy as fixed", open: "Copy as open", remove: "Copy without it" } : { save: "Save", fixed: "Fixed", open: "Reopen", remove: "Delete" };

interface ComposerProps {
  target: NoteTarget;
  /** The note's text so far: its own when it has one. */
  initial: string;
  readOnly: boolean;
  onSave: (text: string) => void;
  onCancel: () => void;
  /** Mark up the frame (4.2): a box dragged on it. Unset: the note has no markup. */
  box?: { has: boolean; drawing: boolean; onToggle: () => void; onClear: () => void };
}

/** A note being written or edited: Ctrl+Enter saves, Esc cancels. */
export function NoteComposer({ target, initial, readOnly, onSave, onCancel, box }: ComposerProps) {
  const [draft, setDraft] = useState(initial);
  const save = () => draft.trim() && onSave(draft);
  return (
    <div data-qa2-composer={`${target.widget} ${target.key}`} className="flex flex-col gap-1.5">
      <textarea
        aria-label={`Note on ${target.label}`}
        autoFocus
        spellCheck
        rows={3}
        value={draft}
        placeholder="What is wrong, or what it should do"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) save();
          else if (e.key === "Escape") onCancel();
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
        className={cn(FIELD_BOX, "h-auto w-full resize-y px-2 py-1 text-caption placeholder:text-ui-3")}
      />
      <span className="flex items-center justify-end gap-1.5">
        {box && (
          <>
            <button type="button" data-qa2-markup-draw-toggle="" aria-pressed={box.drawing} className={cn(ACTION, box.drawing && "border-ui-accent bg-ui-active text-ui-1")} title="Drag a box on the frame to show where; with the box focused, arrows move it and Shift+arrows resize it" onClick={box.onToggle}>
              {box.drawing ? "Done drawing" : box.has ? "Redraw box" : "Draw a box"}
            </button>
            {box.has && (
              <button type="button" data-qa2-markup-clear="" className={ACTION} onClick={box.onClear}>
                Remove box
              </button>
            )}
            <span className="flex-1" />
          </>
        )}
        <Button small variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button small disabled={!draft.trim()} title="Ctrl+Enter" onClick={save}>
          {noteLabels(readOnly).save}
        </Button>
      </span>
    </div>
  );
}

interface NoteBarProps {
  /** The selected frame's note target; unset: none selected. */
  frame?: NoteTarget;
  /** The widget's; unset: no one widget (a screen with nothing selected). */
  widget?: NoteTarget;
  /** The store is loading: nothing to add to yet. */
  disabled?: boolean;
  onNote: (target: NoteTarget) => void;
}

/** Add a note: on the selected frame, or on the widget (`n` takes the first there is). */
export function NoteBar({ frame, widget, disabled, onNote }: NoteBarProps) {
  if (!frame && !widget) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {frame && (
        <button type="button" data-qa2-add-note="frame" disabled={disabled} className={ACTION} title="A note on this frame, filed under its span (n)" onClick={() => onNote(frame)}>
          {`Note on ${frame.label}…`}
        </button>
      )}
      {widget && (
        <button type="button" data-qa2-add-note="widget" disabled={disabled} className={ACTION} title={frame ? "A note on the widget as a whole" : "A note on the widget as a whole (n)"} onClick={() => onNote(widget)}>
          Note on the widget
        </button>
      )}
    </div>
  );
}

interface NoteActionsProps {
  fixed: boolean;
  readOnly: boolean;
  disabled?: boolean;
  onEdit: () => void;
  onToggle: () => void;
  onDelete: () => void;
}

/** A note card's actions: Edit, Fixed or Reopen, Delete. */
export function NoteActions({ fixed, readOnly, disabled, onEdit, onToggle, onDelete }: NoteActionsProps) {
  const label = noteLabels(readOnly);
  return (
    <span className="flex flex-wrap gap-1.5 px-2 pb-2">
      <button type="button" data-qa2-note-action="edit" disabled={disabled} className={ACTION} onClick={onEdit}>
        Edit
      </button>
      <button type="button" data-qa2-note-action={fixed ? "reopen" : "fixed"} disabled={disabled} className={ACTION} onClick={onToggle}>
        {fixed ? label.open : label.fixed}
      </button>
      <button type="button" data-qa2-note-action="delete" disabled={disabled} className={ACTION} onClick={onDelete}>
        {label.remove}
      </button>
    </span>
  );
}

interface AllNotesProps {
  rows: readonly NoteRow[];
  fixed: number;
  readOnly: boolean;
  onPick: (row: NoteRow) => void;
  onClearFixed: () => void;
}

/** Every open note across widgets; a row goes to its widget and frame. Clear fixed removes the fixed ones. */
export function AllNotes({ rows, fixed, readOnly, onPick, onClearFixed }: AllNotesProps) {
  return (
    <>
      {fixed > 0 && (
        <button type="button" data-qa2-clear-fixed={fixed} className={cn(ACTION, "self-start")} onClick={onClearFixed}>
          {readOnly ? `Copy without the ${fixed} fixed` : `Clear ${fixed} fixed`}
        </button>
      )}
      <ul aria-label="All notes" className="-mx-1 flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-1">
        {rows.map((r) => (
          <li key={`${r.widget} ${r.key}`}>
            <button type="button" data-qa2-note-row={`${r.widget} ${r.key}`} onClick={() => onPick(r)} className="flex w-full flex-col gap-0.5 rounded-ui-md border border-ui-subtle bg-ui-panel p-2 text-left hover:border-ui-hover-edge">
              <span className="font-ui-mono text-micro text-ui-2">{r.key === "*" ? `${r.widget} (widget)` : `${r.widget} ${r.key}`}</span>
              <span className="text-caption text-ui-1">{r.text}</span>
              {r.at && <span className="font-ui-mono text-nano text-ui-3">seen at {r.at}</span>}
            </button>
          </li>
        ))}
        {!rows.length && <li className="px-1 text-caption text-ui-3">No open notes on any widget.</li>}
      </ul>
    </>
  );
}

const KEPT: Readonly<Record<NotesStoreKind, string>> = { loading: "Asking the app for its notes…", dev: "Notes are written to src/qa/data/notes.json (npm run dev).", app: "Notes are kept in the app's data folder (qa-notes.json).", "read-only": "Notes are read-only here: an edit copies its JSON." };

interface NotesMenuProps {
  kind: NotesStoreKind;
  onExport: () => void;
  /** Reads a notes file into the store; unset: the store has no import (dev's source is the repo's file). */
  onImport?: (file: File) => void;
}

/** The page's ⋯ menu: Export notes (the store's file as JSON), Import notes (merged in; the app's store only). */
export function NotesMenu({ kind, onExport, onImport }: NotesMenuProps) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Menu.Root>
        <Menu.Trigger aria-label="More" title="More: export and import notes" data-qa2-menu="" className="inline-flex h-7 w-7 items-center justify-center rounded-ui-md text-ui-2 hover:bg-ui-hover hover:text-ui-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent data-popup-open:bg-ui-active">
          <MoreHorizontal aria-hidden className="h-4 w-4" />
        </Menu.Trigger>
        <Menu.Content align="end" className="min-w-60">
          <Menu.Item data-qa2-export="" disabled={kind === "loading"} title="Download the notes as JSON" onClick={onExport}>
            Export notes
          </Menu.Item>
          {onImport && (
            <Menu.Item data-qa2-import="" title="Merge a notes file in: a note it has replaces the one here" onClick={() => input.current?.click()}>
              Import notes…
            </Menu.Item>
          )}
          <Menu.Separator />
          <p className="max-w-64 px-2 py-1 text-micro text-ui-3">{KEPT[kind]}</p>
        </Menu.Content>
      </Menu.Root>
      {onImport && (
        <input
          ref={input}
          type="file"
          accept="application/json,.json"
          hidden
          data-qa2-import-file=""
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) onImport(file);
          }}
        />
      )}
    </>
  );
}
