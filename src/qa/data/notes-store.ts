import { applyNoteEdit, NOTES_ENDPOINT, NOTES_HEADER, notesJson, notesProblems, QA_NOTES_ENDPOINT, type NoteEdit, type NotesFile } from "@/qa/engine/notes-file";
import { startNotes } from "./notes";

/**
 * Where the `?qa` page keeps notes. Dev (`npm run dev`): the repo's `notes.json`, through the Vite writer (`notes-dev.ts`). App (a build
 * the app's server serves in debug mode): `<data dir>/qa-notes.json`, through sidegrid-server (`qa_notes.rs`), so an author with no repo keeps
 * notes too. Read-only: a build with neither (another server, an old app), which shows the built notes and copies an edit's JSON.
 * Loading: a build until the app's server answers; it shows no notes and takes no edit, so the built ones never flash and go.
 */
export type NotesStoreKind = "loading" | "dev" | "app" | "read-only";

/** An edit, or one made from the notes as they are when its turn comes (a toggle reads the text then, not when it was clicked). */
export type NotesWrite = NoteEdit | ((notes: Readonly<NotesFile>) => NoteEdit | undefined);

export interface NotesStore {
  kind(): NotesStoreKind;
  /** The notes now: the same object until the next change (`useSyncExternalStore` reads it). Loading: none. */
  get(): Readonly<NotesFile>;
  /** Why the app's server's notes could not be read (a file broken by hand, not JSON); "": none. */
  problem(): string;
  subscribe(fn: () => void): () => void;
  /**
   * Finds the store: dev at once; a build asks the app's server, and is read-only when it does not answer with a notes file. A load that
   * did not reach the app's store is tried again on the next call (the page calls it on focus).
   */
  load(): Promise<NotesStoreKind>;
  /** Writes an edit, one at a time in the order asked, and takes the file the store wrote back; read-only and loading throw. */
  write(edit: NotesWrite): Promise<Readonly<NotesFile>>;
  /** Takes the file the app's server wrote another way (a proposal of the agent's, which the owner confirmed); the app's store only. */
  adopt(file: Readonly<NotesFile>): void;
}

export interface NotesStoreOptions {
  /** `import.meta.env.DEV`: the Vite writer is there. */
  dev: boolean;
  /** The built `notes.json`: dev's content, and read-only's. */
  initial: Readonly<NotesFile>;
  fetch?: typeof fetch;
}

const NONE: Readonly<NotesFile> = {};

export function createNotesStore({ dev, initial, fetch: get = (...a) => fetch(...a) }: NotesStoreOptions): NotesStore {
  let kind: NotesStoreKind = dev ? "dev" : "loading";
  let notes = dev ? initial : NONE;
  let problem = "";
  let loading: Promise<NotesStoreKind> | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();
  const tell = () => {
    for (const fn of listeners) fn();
  };
  const settle = (next: NotesStoreKind, file: Readonly<NotesFile>, why: string) => {
    if (next === kind && file === notes && why === problem) return;
    [kind, notes, problem] = [next, file, why];
    tell();
  };
  const ask = async (): Promise<NotesStoreKind> => {
    try {
      const res = await get(QA_NOTES_ENDPOINT, { headers: { [NOTES_HEADER]: "1" }, cache: "no-store" });
      // 404: no notes route (debug off, an older app); 409 and 500: the file is there but broken, which the owner must hear of
      if (!res.ok) settle("read-only", initial, res.status === 404 ? "" : (await res.text()) || `the server answered ${res.status}`);
      else {
        const file: unknown = await res.json();
        const broken = notesProblems(file);
        if (broken.length) settle("read-only", initial, `the server's notes are not a notes file (${broken[0]})`);
        else settle("app", file as NotesFile, "");
      }
    } catch {
      // no server, or not one that keeps notes (a page that answers HTML): read-only
      settle("read-only", initial, "");
    }
    return kind;
  };
  const write = async (edit: NotesWrite): Promise<Readonly<NotesFile>> => {
    if (kind === "read-only" || kind === "loading") throw new Error(kind === "loading" ? "the notes are still loading" : "these notes are read-only here: copy the JSON instead");
    const made = typeof edit === "function" ? edit(notes) : edit;
    if (!made) return notes;
    const res = await get(kind === "dev" ? NOTES_ENDPOINT : QA_NOTES_ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json", [NOTES_HEADER]: "1" }, body: JSON.stringify(made) });
    if (!res.ok) throw new Error((await res.text()) || `the server answered ${res.status}`);
    notes = (await res.json()) as NotesFile;
    tell();
    return notes;
  };
  return {
    kind: () => kind,
    get: () => notes,
    problem: () => problem,
    subscribe: (fn) => (listeners.add(fn), () => void listeners.delete(fn)),
    load() {
      if (dev) return Promise.resolve(kind);
      loading ??= ask().then((k) => {
        // only the app's store is kept; anything else asks again next time
        if (k !== "app") loading = undefined;
        return k;
      });
      return loading;
    },
    adopt(file) {
      if (kind !== "app" || notesProblems(file).length) return;
      notes = file;
      tell();
    },
    write(edit) {
      // one write at a time: each answer is the file after it, so none lands out of order
      const done = queue.then(() => write(edit));
      queue = done.catch(() => undefined);
      return done;
    },
  };
}

/** The page's store. */
export const notesStore: NotesStore = createNotesStore({ dev: import.meta.env.DEV, initial: startNotes() });

export const loadNotes = (): Promise<NotesStoreKind> => notesStore.load();
export const writeNote = (edit: NotesWrite): Promise<Readonly<NotesFile>> => notesStore.write(edit);
export const subscribe = (fn: () => void): (() => void) => notesStore.subscribe(fn);

/** What read-only copies in place of a write: the edited widget's notes as a fragment of `notes.json`, or the whole file after Clear fixed. */
export function editJson(notes: Readonly<NotesFile>, edit: NoteEdit): string {
  const next = applyNoteEdit(notes, edit);
  if (!("module" in edit)) return notesJson(next);
  return JSON.stringify({ [edit.module]: next[edit.module] ?? {} }, null, 2);
}
