// The engine's copy is the one source (`src/qa/engine/notes-file.ts`); a relative path with its extension, as the Vite config loads this file too.
export * from "../../qa/engine/notes-file.ts";

/** Where the notes live, from the repo's root. The dev server writes this file and no other. */
export const NOTES_PATH = "src/widgets/widget-qa/notes.json";
