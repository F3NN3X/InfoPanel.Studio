import type { NotesFile } from "@/qa/engine/notes-file";
import notes from "./notes.json";

/**
 * The owner's notes (`notes.json`, tracked), by widget id, then by frame: a span (`2x1`), a view (`view:gauge`) or `*` for the widget
 * as a whole (`notes-file.ts`). `NOTES` is the file as the page was built with it; the notes test keeps every key real.
 */
export const NOTES: Readonly<NotesFile> = notes as NotesFile;

declare global {
  interface Window {
    /** The notes to read in place of the built ones: `report.mjs` passes the repo's file as it is now, which may be newer than the build. */
    __qaNotes?: NotesFile;
  }
}

/** The notes a page starts from: the ones `report.mjs` passed, else the built ones. */
export const startNotes = (): Readonly<NotesFile> => (typeof window !== "undefined" && window.__qaNotes) || NOTES;
