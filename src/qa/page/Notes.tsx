import { useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FIELD_BOX } from "@/components/ui/field";
import { Menu } from "@/components/ui/menu";
import { cn } from "@/lib/utils";
import { imagesIn, keepReference } from "@/qa/capture/reference";
import type { NotesStoreKind } from "@/qa/data/notes-store";
import { NOTE_IMAGES_MAX } from "@/qa/engine/notes-file";
import type { NoteRow, NoteTarget } from "./note-targets";
import { ReferenceImages } from "./NoteImages";

/** A note's action: the chrome's small raised button. */
export const ACTION = "inline-flex h-6 disabled:opacity-50 disabled:pointer-events-none items-center whitespace-nowrap rounded-ui-md border border-ui-strong bg-ui-raised px-2 text-micro text-ui-2 hover:border-ui-hover-edge hover:text-ui-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent";

/** What each action says: a store writes; read-only copies the JSON to paste into `notes.json`. */
export const noteLabels = (readOnly: boolean) =>
  readOnly ? { save: "Copy JSON", fixed: "Copy as fixed", open: "Copy as open", remove: "Copy without it" } : { save: "Save", fixed: "Fixed", open: "Reopen", remove: "Delete" };

/** A markup tool on the note's frame (4.2): whether something is drawn with it, whether a drag draws it now, and the two buttons. */
export interface ToolControl {
  has: boolean;
  drawing: boolean;
  onToggle: () => void;
  onClear: () => void;
}

/** What a saved note holds besides its text: the reference images, and whether it stays anchored to the picked element. */
export interface Held {
  images: string[];
  anchored: boolean;
}

interface ComposerProps {
  target: NoteTarget;
  /** The note's text so far: its own when it has one. */
  initial: string;
  readOnly: boolean;
  onSave: (text: string, held: Held) => void;
  onCancel: () => void;
  /** Mark up the frame (4.2): a box and an arrow dragged on it. Unset: the note has no markup. */
  box?: ToolControl;
  arrow?: ToolControl;
  /** The element the note is anchored to (4.1), by its part's name: the owner can take it off. */
  anchor?: string;
  /** The reference images the note starts with (4.4); unset: this page has no image store to keep any in. */
  images?: readonly string[];
  /** Saving is under way (a capture takes a moment). */
  busy?: boolean;
}

const drawButton = (tool: ToolControl, attr: string, clear: string, [draw, redraw, done, remove]: readonly [string, string, string, string], title: string) => (
  <>
    <button type="button" {...{ [`data-qa2-markup-${attr}`]: "" }} aria-pressed={tool.drawing} className={cn(ACTION, tool.drawing && "border-ui-accent bg-ui-active text-ui-1")} title={title} onClick={tool.onToggle}>
      {tool.drawing ? done : tool.has ? redraw : draw}
    </button>
    {tool.has && (
      <button type="button" {...{ [`data-qa2-markup-${clear}`]: "" }} className={ACTION} onClick={tool.onClear}>
        {remove}
      </button>
    )}
  </>
);

/** A note being written or edited: Ctrl+Enter saves, Esc cancels. A picture pasted or dropped on it, or added with its button, is kept as a reference image. */
export function NoteComposer({ target, initial, readOnly, onSave, onCancel, box, arrow, anchor, images: startImages, busy }: ComposerProps) {
  const [draft, setDraft] = useState(initial);
  const [images, setImages] = useState<string[]>([...(startImages ?? [])]);
  const [anchored, setAnchored] = useState(true);
  const [problem, setProblem] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const save = () => draft.trim() && !busy && onSave(draft, { images, anchored: !!anchor && anchored });
  const add = async (files: File[]) => {
    const pictures = imagesIn(files);
    if (!startImages || !pictures.length) return;
    const room = NOTE_IMAGES_MAX - images.length;
    setProblem(room <= 0 ? `A note holds at most ${NOTE_IMAGES_MAX} images: remove one first.` : pictures.length > room ? `Only ${room} of the ${pictures.length} pictures fit: a note holds at most ${NOTE_IMAGES_MAX}.` : "");
    try {
      const kept: string[] = [];
      for (const picture of pictures.slice(0, Math.max(0, room))) kept.push(await keepReference(picture));
      setImages((now) => [...new Set([...now, ...kept])]);
    } catch (e) {
      setProblem(`Not kept: ${(e as Error).message}`);
    }
  };
  return (
    <div
      data-qa2-composer={`${target.widget} ${target.key}`}
      className="flex flex-col gap-1.5"
      onDragOver={(e) => startImages && e.dataTransfer.types.includes("Files") && e.preventDefault()}
      onDrop={(e) => {
        if (!startImages || !imagesIn(e.dataTransfer.files).length) return;
        e.preventDefault();
        void add([...e.dataTransfer.files]);
      }}
    >
      <textarea
        aria-label={`Note on ${target.label}`}
        autoFocus
        spellCheck
        rows={3}
        value={draft}
        placeholder="What is wrong, or what it should do"
        onChange={(e) => setDraft(e.target.value)}
        onPaste={(e) => {
          if (!startImages || !imagesIn(e.clipboardData.files).length) return;
          e.preventDefault();
          void add([...e.clipboardData.files]);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) save();
          else if (e.key === "Escape") onCancel();
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
        className={cn(FIELD_BOX, "h-auto w-full resize-y px-2 py-1 text-caption placeholder:text-ui-3")}
      />
      {anchor && (
        <span data-qa2-anchor={anchored ? anchor : undefined} className="flex items-center gap-1.5 text-micro text-ui-2">
          {anchored ? `Anchored to ${anchor}` : "Not anchored to the picked element"}
          <button type="button" data-qa2-anchor-toggle="" className={ACTION} onClick={() => setAnchored((on) => !on)}>
            {anchored ? "Remove anchor" : "Anchor it"}
          </button>
        </span>
      )}
      {startImages && <ReferenceImages hashes={images} onRemove={(hash) => setImages((now) => now.filter((h) => h !== hash))} />}
      {problem && (
        <p role="alert" data-qa2-image-problem="" className="text-micro text-ui-warn-text">
          {problem}
        </p>
      )}
      <span className="flex flex-wrap items-center justify-end gap-1.5">
        {box && drawButton(box, "draw-toggle", "clear", ["Draw a box", "Redraw box", "Done drawing", "Remove box"], "Drag a box on the frame to show where; with the box focused, arrows move it and Shift+arrows resize it")}
        {arrow && drawButton(arrow, "arrow-toggle", "arrow-clear", ["Draw an arrow", "Redraw arrow", "Done drawing", "Remove arrow"], "Drag an arrow on the frame; with the arrow focused, arrow keys move it and Shift+arrow keys move its head")}
        {startImages && (
          <>
            <button type="button" data-qa2-image-add="" disabled={images.length >= NOTE_IMAGES_MAX} className={ACTION} title="Paste or drop a picture on the note, or choose one: a sketch, another app's screenshot" onClick={() => picker.current?.click()}>
              Add image…
            </button>
            <input
              ref={picker}
              type="file"
              accept="image/*"
              multiple
              hidden
              data-qa2-image-file=""
              onChange={(e) => {
                const files = [...(e.target.files ?? [])];
                e.target.value = "";
                void add(files);
              }}
            />
          </>
        )}
        <span className="flex-1" />
        <Button small variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button small disabled={!draft.trim() || busy} title="Ctrl+Enter" onClick={save}>
          {busy ? "Saving…" : noteLabels(readOnly).save}
        </Button>
      </span>
    </div>
  );
}

interface NoteBarProps {
  /** The selected frame's note target; unset: none selected. */
  frame?: NoteTarget;
  /** Another note on that frame, beside the one it holds; unset: it holds none. */
  another?: NoteTarget;
  /** The widget's; unset: no one widget (a screen with nothing selected). */
  widget?: NoteTarget;
  /** The store is loading: nothing to add to yet. */
  disabled?: boolean;
  onNote: (target: NoteTarget) => void;
}

/** Add a note: on the selected frame (another beside the one it holds), or on the widget (`n` takes the first there is). */
export function NoteBar({ frame, another, widget, disabled, onNote }: NoteBarProps) {
  if (!frame && !widget) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {frame && (
        <button type="button" data-qa2-add-note="frame" disabled={disabled} className={ACTION} title="A note on this frame, filed under its span (n)" onClick={() => onNote(frame)}>
          {`Note on ${frame.label}…`}
        </button>
      )}
      {another && (
        <button type="button" data-qa2-add-note="another" disabled={disabled} className={ACTION} title="Another note on this frame, beside the one it holds" onClick={() => onNote(another)}>
          Another note…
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

export const KEPT: Readonly<Record<NotesStoreKind, string>> = { loading: "Asking the app for its notes…", dev: "Notes are written to src/qa/data/notes.json (npm run dev).", app: "Notes are kept in the app's data folder (qa-notes.json).", "read-only": "Notes are read-only here: an edit copies its JSON." };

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
        <Menu.Trigger aria-label="More" title="More: export and import notes" data-qa2-menu="" className="inline-flex h-8 w-8 items-center justify-center rounded-ui-md text-ui-2 hover:bg-ui-hover hover:text-ui-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent data-popup-open:bg-ui-active">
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
