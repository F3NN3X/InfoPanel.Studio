/**
 * The shape of `notes.json` and the edits made to it, pure: the page (`notes.ts`, the inspector) and the dev server's writer
 * (`notes-dev.ts`) share it, so both accept and write the same file. No imports: the Vite config loads this file too.
 */

/** Open: still to do (a note with no status is open). Fixed: done, waiting for the owner to remove it (or Clear fixed). */
export type NoteStatus = "open" | "fixed";
export const NOTE_STATUSES: readonly NoteStatus[] = ["open", "fixed"];

/**
 * A note: its text, or its text, a status and where it was seen (`at`: a screen's zone, see `zoneAt` in agent.ts). An open note with
 * no `at` is written as its text alone, so today's file needs no migration.
 */
export type Note = string | ({ text: string; status?: NoteStatus; at?: string } & NoteExtras) | AcceptedNote;
/** The element a note is about, as the picker (4.1) read it: its part's name, its box in the frame (fractions of it), the computed styles the inspector lists and, under `npm run dev`, its source. */
export interface NoteAnchor {
  part: string;
  box: [number, number, number, number];
  styles: Record<string, string>;
  /** `<repo-relative file>:<line>`, stamped by the dev-only transform (src/qa/data/src-dev.ts). */
  src?: string;
}
/** Markup on the note's frame (4.2): boxes and arrows as fractions of the frame, so they redraw at any zoom. */
export interface NoteMarkup {
  boxes?: { x: number; y: number; w: number; h: number }[];
  arrows?: { x1: number; y1: number; x2: number; y2: number }[];
}
/** The six properties a tweak (4.3) may change, and no others. */
export const TWEAK_PROPERTIES = ["font-size", "font-weight", "padding", "gap", "color", "hidden"] as const;
export type TweakProperty = (typeof TWEAK_PROPERTIES)[number];
/** One property a tweak changes on one part: "value: font-size 14 → 18 px". */
export interface TweakChange {
  part: string;
  property: TweakProperty;
  from: string;
  to: string;
}
/** What a tweak note asks for (V5): the changes, and the frame as it was and as the tweak drew it (image names). */
export interface NoteTweak {
  changes: TweakChange[];
  before?: string;
  after?: string;
}
/** What V3 and V5 add to a note, in one block: where it points, what was drawn on the frame, the pictures it holds. All optional: an older note has none. */
export interface NoteExtras {
  anchor?: NoteAnchor;
  markup?: NoteMarkup;
  /** Reference images (4.4), by the image store's name (a SHA-256), at most `NOTE_IMAGES_MAX`. */
  images?: string[];
  /** The frame with the markup drawn on it, as captured when the note was saved (`path`: how). Markup without it: no image was taken. */
  before?: { hash: string; path: string };
  /** A tweak note's changes and pictures (V5). */
  tweak?: NoteTweak;
}
/** The note's extras, in the order the file writes them. */
export const NOTE_EXTRA_KEYS = ["anchor", "markup", "images", "before", "tweak"] as const;
/** The finding an accepted entry stands for: enough to tell where it was (`frameKey`) and whether it has changed (kind, edge(s), amount). */
export interface AcceptedFinding {
  kind: string;
  frameKey: string;
  evidence?: string;
  edges?: string[];
  /** Per-edge amounts in px (`Finding.amounts`); an entry from before them has only `dx` and `dy`. */
  amounts?: Record<string, number>;
  dx?: number;
  dy?: number;
}
/** A finding marked Accepted ("known, fine here"), under `accept:<findingId>` in its widget's notes; `text` is the reason and may be "". */
export interface AcceptedNote {
  text: string;
  status: "accepted";
  finding: AcceptedFinding;
  at?: string;
}
/**
 * One widget's notes, by frame: a span (`2x1`), a view (`view:gauge`) or `*` for the widget as a whole. A frame holds several notes: the
 * first under the frame's key, each one after it under the key and `~<n>` (`2x1~2`), each with its own text, extras and status.
 */
export type WidgetNotes = Record<string, Note>;
export type NotesFile = Record<string, WidgetNotes>;

/** The dev server's notes endpoint (`notes-dev.ts`); only `npm run dev` answers it. */
export const NOTES_ENDPOINT = "/__qa/notes";
/** Where the notes live, from the repo's root. The dev server writes this file and no other. */
export const NOTES_PATH = "src/qa/data/notes.json";
/** The app server's notes (sidegrid-server `qa_notes.rs`, `<data dir>/qa-notes.json`): GET the file, POST an edit. Debug mode only. */
export const QA_NOTES_ENDPOINT = "/api/qa/notes";
/** The header a write must carry: a cross-site page cannot send it without a preflight, which the endpoint never answers. */
export const NOTES_HEADER = "X-QA-Notes";
/** Longest note text the writer accepts. */
export const NOTE_MAX = 2000;
/** Longest string in an accepted finding (kind, frame key, evidence, an edge), and most edges it names. */
export const FINDING_STR_MAX = 300;
export const FINDING_EDGES_MAX = 4;
/** Longest `at`, widget id, and whole file (in UTF-8 bytes, as written) the writers accept: a store never grows without bound. */
export const AT_MAX = 300;
export const WIDGET_ID_MAX = 64;
export const NOTES_MAX_BYTES = 1024 * 1024;
/** Most reference images a note holds (the image store's `REFERENCES_MAX`), shapes in its markup, styles in its anchor, and longest anchor text. */
export const NOTE_IMAGES_MAX = 4;
export const MARKUP_SHAPES_MAX = 4;
export const ANCHOR_STYLES_MAX = 12;
export const ANCHOR_STR_MAX = 300;
/** Most changes a tweak holds, and longest text in one. */
export const TWEAK_CHANGES_MAX = 24;
export const TWEAK_STR_MAX = 120;

/**
 * A frame a note can name: a span, a view or the widget, with `~<n>` for a second note on it and on (`2x1~2`). Layouts take no notes; a
 * surface is filed as a view (`view:surface-<id>`). `accept:<findingId>` (`<kind>-<8 hex>`, with `~<n>` for a duplicate; `findingId()`,
 * `withIds()` in findings.ts) is no frame but an accepted finding's entry. A file with a `~<n>` note key is refused whole by a checker from
 * before several notes per frame, so an older app or importer never drops those notes.
 */
export const NOTE_KEY = /^((\*|\d+x\d+|view:[\w-]+)(~\d+)?|accept:[a-z]+-[0-9a-f]{8}(~\d+)?)$/;
/** Whether a key is an accepted finding's, not a note's (`NOTE_KEY`'s last form). */
export const isAcceptKey = (key: string): boolean => key.startsWith("accept:");
/** The frame a note's key names, without the `~<n>` of a second note on it: `2x1~2` is on `2x1`. An accepted finding's key is its own. */
export const noteFrameOf = (key: string): string => (isAcceptKey(key) ? key : key.replace(/~\d+$/, ""));
/** Where a new note on `frame` goes: the frame's key when it holds no note, else the first `<frame>~<n>` free (from 2). */
export function freeNoteKey(byKey: Readonly<WidgetNotes> | undefined, frame: string): string {
  if (!byKey || !Object.hasOwn(byKey, frame)) return frame;
  let n = 2;
  while (Object.hasOwn(byKey, `${frame}~${n}`)) n++;
  return `${frame}~${n}`;
}
/** A built-in's id (`CpuMonitor`), or a recipe's as its package names it (`recipe:cpu-card`, recipe.schema.json's `id`). */
const WIDGET_ID = /^([A-Za-z][\w-]*|recipe:[a-z0-9][a-z0-9-]{0,47})$/;
const isWidgetId = (id: string) => id.length <= WIDGET_ID_MAX && WIDGET_ID.test(id);

export const noteText = (n: Note): string => (typeof n === "string" ? n : n.text);
/** A note's status; an accepted entry is no note and reads as open here (a list of notes leaves `accept:` keys out, `isAcceptKey`). */
export const noteStatus = (n: Note): NoteStatus => (typeof n === "string" || n.status === "accepted" ? "open" : (n.status ?? "open"));

export const noteAt = (n: Note): string | undefined => (typeof n === "string" ? undefined : n.at);

/** What V3 added to a note (none for a text or an accepted entry), in the file's order. */
export function noteExtras(n: Note): NoteExtras {
  if (typeof n === "string" || n.status === "accepted") return {};
  const o = n as NoteExtras;
  return Object.fromEntries(NOTE_EXTRA_KEYS.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
}

/** What an edit stores at `key`: a note as `noteOf` writes it, an accepted entry as `{ text, status, finding, at? }`. Text trimmed. */
export function noteFor(key: string, note: Note): Note {
  const text = noteText(note).trim();
  if (isAcceptKey(key) && typeof note !== "string" && "finding" in note) return { text, status: "accepted", finding: note.finding, ...(note.at ? { at: note.at } : {}) };
  return noteOf(text, noteStatus(note), noteAt(note), noteExtras(note));
}

/** A note as the file writes it: an open note is its text alone, a fixed one `{ text, status }`, and `at` or any `extras` make either the object form. */
export function noteOf(text: string, status: NoteStatus, at?: string, extras: NoteExtras = {}): Note {
  const ordered = Object.fromEntries(NOTE_EXTRA_KEYS.filter((k) => extras[k] !== undefined).map((k) => [k, extras[k]]));
  return at || Object.keys(ordered).length ? { text, ...(status === "fixed" ? { status } : {}), ...(at ? { at } : {}), ...ordered } : status === "fixed" ? { text, status } : text;
}

/**
 * An edit to the file: one note set (`note`, whose `at` is written as given: an edit from a gallery frame carries none) or removed
 * (`note: null`), every fixed note cleared, or a batch (`edits`, an import's), checked whole and applied in order, all or nothing.
 */
export type NoteEdit = { module: string; key: string; note: Note | null } | { clear: "fixed" } | { edits: NoteEdit[] };

/**
 * The rules here are ported to sidegrid-server (`qa_notes.rs`) for the app's store; tests/fixtures/qa/notes-rules.json holds the cases both
 * are tested against, so a change to a rule is a change to that file first.
 */

/** What is wrong with an accepted finding (an `accept:` entry's `finding`); none: `undefined`. */
function findingProblem(f: unknown): string | undefined {
  if (!f || typeof f !== "object" || Array.isArray(f)) return "finding is not an object";
  const o = f as Record<string, unknown>;
  const extra = Object.keys(o).filter((k) => !["kind", "frameKey", "evidence", "edges", "amounts", "dx", "dy"].includes(k));
  if (extra.length) return `unknown finding field ${extra.join(", ")}`;
  for (const k of ["kind", "frameKey"]) if (typeof o[k] !== "string" || !o[k]) return `finding ${k} is not text`;
  for (const k of ["kind", "frameKey", "evidence"]) if (typeof o[k] === "string" && (o[k] as string).length > FINDING_STR_MAX) return `finding ${k} longer than ${FINDING_STR_MAX} characters`;
  if (o.evidence !== undefined && typeof o.evidence !== "string") return "finding evidence is not text";
  if (o.edges !== undefined) {
    if (!Array.isArray(o.edges) || o.edges.length > FINDING_EDGES_MAX || o.edges.some((e) => typeof e !== "string" || !e || e.length > FINDING_STR_MAX)) return `finding edges is not up to ${FINDING_EDGES_MAX} edge names`;
  }
  if (o.amounts !== undefined) {
    const a = o.amounts;
    if (!a || typeof a !== "object" || Array.isArray(a) || Object.keys(a).length > FINDING_EDGES_MAX || Object.values(a).some((n) => typeof n !== "number" || !Number.isFinite(n))) return `finding amounts is not up to ${FINDING_EDGES_MAX} finite numbers`;
  }
  for (const k of ["dx", "dy"]) if (o[k] !== undefined && (typeof o[k] !== "number" || !Number.isFinite(o[k]))) return `finding ${k} is not a finite number`;
  return undefined;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isNumber = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const IMAGE_NAME = /^[0-9a-f]{64}$/;

/** Whether `o` has only keys of `known`. */
const only = (o: Record<string, unknown>, known: readonly string[]) => Object.keys(o).every((k) => known.includes(k));

function anchorOk(a: unknown): boolean {
  if (!isObject(a) || !only(a, ["part", "box", "styles", "src"])) return false;
  if (typeof a.part !== "string" || !a.part || a.part.length > ANCHOR_STR_MAX) return false;
  if (!Array.isArray(a.box) || a.box.length !== 4 || !a.box.every(isNumber)) return false;
  if (!isObject(a.styles) || Object.keys(a.styles).length > ANCHOR_STYLES_MAX) return false;
  if (Object.entries(a.styles).some(([k, v]) => k.length > ANCHOR_STR_MAX || typeof v !== "string" || v.length > ANCHOR_STR_MAX)) return false;
  return a.src === undefined || (typeof a.src === "string" && a.src.length <= ANCHOR_STR_MAX);
}

function markupOk(m: unknown): boolean {
  if (!isObject(m) || !only(m, ["boxes", "arrows"])) return false;
  const shapes = (list: unknown, keys: readonly string[]) => list === undefined || (Array.isArray(list) && list.length <= MARKUP_SHAPES_MAX && list.every((s) => isObject(s) && Object.keys(s).length === keys.length && keys.every((k) => isNumber(s[k]))));
  return shapes(m.boxes, ["x", "y", "w", "h"]) && shapes(m.arrows, ["x1", "y1", "x2", "y2"]);
}

/** What is wrong with a note's tweak; none: `undefined`. */
function tweakProblem(t: unknown): string | undefined {
  if (!isObject(t)) return "tweak is not an object";
  const extra = Object.keys(t).filter((k) => !["changes", "before", "after"].includes(k));
  if (extra.length) return `unknown tweak field ${extra.join(", ")}`;
  if (!Array.isArray(t.changes) || !t.changes.length || t.changes.length > TWEAK_CHANGES_MAX) return `tweak changes is not 1 to ${TWEAK_CHANGES_MAX} changes`;
  for (const ch of t.changes as unknown[]) {
    if (!isObject(ch) || Object.keys(ch).length !== 4 || !["part", "property", "from", "to"].every((k) => typeof ch[k] === "string" && (ch[k] as string).length <= TWEAK_STR_MAX)) return `a tweak change is a part, property, from and to, each text of at most ${TWEAK_STR_MAX} characters`;
    if (!TWEAK_PROPERTIES.includes(ch.property as TweakProperty)) return `tweak property ${JSON.stringify(ch.property)} is not one of ${TWEAK_PROPERTIES.join(", ")}`;
  }
  for (const k of ["before", "after"]) if (t[k] !== undefined && (typeof t[k] !== "string" || !IMAGE_NAME.test(t[k] as string))) return `tweak ${k} is not an image name`;
  return undefined;
}

/** What is wrong with a note's V3 and V5 fields (`NoteExtras`); none: `undefined`. */
function extrasProblem(o: Record<string, unknown>): string | undefined {
  if (o.anchor !== undefined && !anchorOk(o.anchor)) return "anchor is not { part, box, styles, src? }";
  if (o.markup !== undefined && !markupOk(o.markup)) return "markup is not boxes and arrows as fractions of the frame";
  if (o.images !== undefined && !(Array.isArray(o.images) && o.images.length <= NOTE_IMAGES_MAX && o.images.every((h) => typeof h === "string" && IMAGE_NAME.test(h)))) return `images is not up to ${NOTE_IMAGES_MAX} image names`;
  const b = o.before;
  if (b !== undefined && !(isObject(b) && only(b, ["hash", "path"]) && typeof b.hash === "string" && IMAGE_NAME.test(b.hash) && typeof b.path === "string" && !!b.path && b.path.length <= ANCHOR_STR_MAX)) return "before is not { hash, path }";
  return o.tweak === undefined ? undefined : tweakProblem(o.tweak);
}

/** What is wrong with one note, filed under `key`; none: `undefined`. An `accept:` key takes an accepted entry only, and only it does. */
function noteProblem(n: unknown, key: string): string | undefined {
  const accept = isAcceptKey(key);
  const value = typeof n === "string" ? n : n && typeof n === "object" && !Array.isArray(n) ? (n as { text?: unknown }).text : undefined;
  if (typeof value !== "string" || (!accept && !value.trim())) return "no text";
  if (value.length > NOTE_MAX) return `longer than ${NOTE_MAX} characters`;
  if (accept && typeof n === "string") return "an accepted finding is not a note";
  if (typeof n === "object") {
    const extra = Object.keys(n as object).filter((k) => k !== "text" && k !== "status" && k !== "at" && !(accept ? k === "finding" : (NOTE_EXTRA_KEYS as readonly string[]).includes(k)));
    if (extra.length) return `unknown field ${extra.join(", ")}`;
    const status = (n as { status?: unknown }).status;
    if (accept && status !== "accepted") return "an accepted finding's status is accepted";
    if (!accept && status !== undefined && !NOTE_STATUSES.includes(status as NoteStatus)) return `status ${JSON.stringify(status)} is not open or fixed`;
    const at = (n as { at?: unknown }).at;
    if (at !== undefined && typeof at !== "string") return "at is not text";
    if (typeof at === "string" && at.length > AT_MAX) return `at longer than ${AT_MAX} characters`;
    if (accept) return findingProblem((n as { finding?: unknown }).finding);
    return extrasProblem(n as Record<string, unknown>);
  }
  return undefined;
}

/** What is wrong with a notes file's shape: widget ids, frame keys and notes; none: []. Whether an id is a real widget is notes.test.ts's. */
export function notesProblems(file: unknown): string[] {
  if (!file || typeof file !== "object" || Array.isArray(file)) return ["not an object of widgets"];
  return Object.entries(file as Record<string, unknown>).flatMap(([id, byKey]) => {
    if (!isWidgetId(id)) return [`${id}: not a widget id`];
    if (!byKey || typeof byKey !== "object" || Array.isArray(byKey)) return [`${id}: not an object of frames`];
    return Object.entries(byKey as Record<string, unknown>).flatMap(([key, n]) => {
      if (!NOTE_KEY.test(key)) return [`${id} ${key}: not a span, a view or *`];
      const problem = noteProblem(n, key);
      return problem ? [`${id} ${key}: ${problem}`] : [];
    });
  });
}

/** What is wrong with an edit before it is applied; none: `undefined`. */
export function editProblem(edit: unknown, inBatch = false): string | undefined {
  if (!edit || typeof edit !== "object") return "not an edit";
  const e = edit as Record<string, unknown>;
  if (Object.hasOwn(e, "clear")) return e.clear === "fixed" ? undefined : "clear takes only fixed";
  if (Object.hasOwn(e, "edits")) {
    if (inBatch) return "a batch inside a batch";
    if (!Array.isArray(e.edits)) return "edits is not a list";
    const at = e.edits.findIndex((one) => editProblem(one, true) !== undefined);
    return at < 0 ? undefined : `edit ${at + 1}: ${editProblem(e.edits[at], true)}`;
  }
  if (typeof e.module !== "string" || !isWidgetId(e.module)) return "no widget id";
  if (typeof e.key !== "string" || !NOTE_KEY.test(e.key)) return `${String(e.key)}: not a span, a view or *`;
  return e.note === null ? undefined : noteProblem(e.note, e.key);
}

/** The file after an edit; a widget left with no notes leaves the file. Keys keep their order; a new one goes last. */
export function applyNoteEdit(file: NotesFile, edit: NoteEdit): NotesFile {
  if (Object.hasOwn(edit, "clear"))
    return Object.fromEntries(
      Object.entries(file)
        .map(([id, byKey]) => [id, Object.fromEntries(Object.entries(byKey).filter(([, n]) => noteStatus(n) !== "fixed"))] as const)
        .filter(([, byKey]) => Object.keys(byKey).length > 0)
    );
  if (Object.hasOwn(edit, "edits")) return (edit as { edits: NoteEdit[] }).edits.reduce(applyNoteEdit, file);
  const { module, key, note } = edit as Extract<NoteEdit, { module: string }>;
  const has = Object.hasOwn(file, module);
  const byKey = { ...(has ? file[module] : {}) };
  if (note === null) delete byKey[key];
  else byKey[key] = noteFor(key, note);
  if (!Object.keys(byKey).length) return Object.fromEntries(Object.entries(file).filter(([id]) => id !== module));
  return has ? Object.fromEntries(Object.entries(file).map(([id, v]) => [id, id === module ? byKey : v])) : { ...file, [module]: byKey };
}

/** The file as written: two-space JSON and a final line end, as it is checked in. */
export const notesJson = (file: NotesFile, eol = "\n"): string => `${JSON.stringify(file, null, 2)}\n`.replace(/\n/g, eol);

/** What is wrong with a file of `bytes` (UTF-8, as written); none: `undefined`. The writers answer it with 409. */
export const sizeProblem = (bytes: number): string | undefined => (bytes > NOTES_MAX_BYTES ? `the notes would be ${bytes} bytes, over ${NOTES_MAX_BYTES}` : undefined);

/** Where a note written on a frame was seen: the canvas, the frame's px, the Panel and, on a screen, the layout's name, page and own grid. */
export interface SeenOn {
  canvas: "sizes" | "screen" | "free" | "surfaces";
  px: { w: number; h: number };
  panel: { width: number; height: number; cols: number; rows: number };
  screen?: { name: string; page: number; grid: { cols: number; rows: number } };
}

/**
 * A note's `at`, the one rule for it: on a screen `MyDefault 1920x550 p1 · 475x87 px`, with `· cells <c>x<r>` only when the Panel's grid
 * is not the layout's own; on Free `Free 1920x550 · 360x228 px`; on Sizes none (the span says it all, and an `at` there is dropped).
 */
export function noteWhere(s: SeenOn): string | undefined {
  const px = `${Math.round(s.px.w)}x${Math.round(s.px.h)} px`;
  const size = `${s.panel.width}x${s.panel.height}`;
  if (s.canvas === "free") return `Free ${size} · ${px}`;
  if (s.canvas !== "screen" || !s.screen) return undefined;
  const { name, page, grid } = s.screen;
  const cells = grid.cols !== s.panel.cols || grid.rows !== s.panel.rows ? ` · cells ${s.panel.cols}x${s.panel.rows}` : "";
  return `${name} ${size} p${page} · ${px}${cells}`;
}

/**
 * A note as written. From a frame (`seen`, the Note bar or `n` on a Screen, Free or Sizes frame) its `at` is that frame's (`noteWhere`:
 * Sizes has none); from a finding's card, or the widget with no frame, the `at` it had stays: a text edit never moves where it was seen.
 * `extras` (the V3 fields) replace the note's own; unset, a note keeps what it had.
 */
export function writtenNote(text: string, status: NoteStatus, was: Note | undefined, seen?: SeenOn, extras?: NoteExtras): Note {
  const at = seen ? noteWhere(seen) : was && noteAt(was);
  // the V3 fields stay as they were unless the edit brings its own (`{}` clears them)
  return { text, status, ...(at ? { at } : {}), ...(extras ?? (was ? noteExtras(was) : {})) };
}

/** Where an export carries its images (base64 by image name): not a widget id, so an older importer refuses the file instead of dropping them. */
export const EXPORT_IMAGES_KEY = "$images";

/** Every image the notes hold (reference images and before images), once each. */
export function noteImageNames(file: Readonly<NotesFile>): string[] {
  const names = Object.values(file).flatMap((byKey) => Object.values(byKey).flatMap((n) => [...(noteExtras(n).images ?? []), ...(noteExtras(n).before ? [noteExtras(n).before!.hash] : []), ...[noteExtras(n).tweak?.before, noteExtras(n).tweak?.after].filter((h): h is string => !!h)]));
  return [...new Set(names)];
}

/** An export: the notes and, when they hold images, those images (`images`: base64 by name) under `EXPORT_IMAGES_KEY`. */
export const exportFile = (file: Readonly<NotesFile>, images: Readonly<Record<string, string>>): Record<string, unknown> => (Object.keys(images).length ? { ...file, [EXPORT_IMAGES_KEY]: images } : { ...file });

/**
 * A file read for import, split into its notes and its images: only an image some note holds is taken, and one that is not base64 text
 * by a valid name is a problem. A file with no images key is notes alone.
 */
export function splitExport(read: unknown): { notes: unknown; images: Record<string, string>; problem?: string } {
  if (!isObject(read) || !Object.hasOwn(read, EXPORT_IMAGES_KEY)) return { notes: read, images: {} };
  const { [EXPORT_IMAGES_KEY]: carried, ...notes } = read;
  if (!isObject(carried) || Object.entries(carried).some(([name, data]) => !IMAGE_NAME.test(name) || typeof data !== "string")) return { notes, images: {}, problem: `${EXPORT_IMAGES_KEY} is not base64 text by image name` };
  const held = new Set(notesProblems(notes).length ? [] : noteImageNames(notes as NotesFile));
  return { notes, images: Object.fromEntries(Object.entries(carried).filter(([name]) => held.has(name))) as Record<string, string> };
}

/** What an import does: the edits that bring it in, and how many notes it adds, replaces (the imported text wins) and finds the same. */
export interface NotesImport {
  edits: NoteEdit[];
  added: number;
  replaced: number;
  same: number;
}

/** An imported notes file (checked with `notesProblems` first) merged into `current`: a note not there is added, one that differs replaces it. */
export function importEdits(current: Readonly<NotesFile>, imported: Readonly<NotesFile>): NotesImport {
  const out: NotesImport = { edits: [], added: 0, replaced: 0, same: 0 };
  const written = (key: string, n: Note) => JSON.stringify(noteFor(key, n));
  for (const [module, byKey] of Object.entries(imported))
    for (const [key, note] of Object.entries(byKey)) {
      const was = Object.hasOwn(current, module) && Object.hasOwn(current[module], key) ? current[module][key] : undefined;
      if (was !== undefined && written(key, was) === written(key, note)) {
        out.same++;
        continue;
      }
      out[was === undefined ? "added" : "replaced"]++;
      out.edits.push({ module, key, note });
    }
  return out;
}
