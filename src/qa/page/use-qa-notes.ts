import { useEffect, useState, useSyncExternalStore } from "react";
import { exportImages, importImages } from "@/qa/capture/images";
import { editJson, loadNotes, notesStore, writeNote, type NotesWrite } from "@/qa/data/notes-store";
import { importEdits, type NotesFile } from "@/qa/engine";
import { exportFile, noteImageNames, notesJson, notesProblems, splitExport } from "@/qa/engine/notes-file";
import { copyText } from "./claude";

/** The notes store as the page holds it: the file, its kind, the notice line, the write (`commit`), and Export and Import. */
export function useQaNotes() {
  // the notes: the store's (dev: the repo's file; app: the data folder's; read-only: the built file), live. A load that did not reach
  // the app's store is tried again when the page is focused.
  const notesFile = useSyncExternalStore(notesStore.subscribe, notesStore.get);
  const notesKind = useSyncExternalStore(notesStore.subscribe, notesStore.kind);
  const notesProblem = useSyncExternalStore(notesStore.subscribe, notesStore.problem);
  const readOnly = notesKind === "read-only";
  const loadingNotes = notesKind === "loading";
  useEffect(() => {
    void loadNotes();
    const again = () => void loadNotes();
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, []);
  const [notice, setNotice] = useState("");
  // notes: a store writes the edit; read-only copies the JSON to paste into notes.json
  const commit = async (write: NotesWrite, done: string): Promise<boolean> => {
    if (notesStore.kind() === "read-only") {
      const edit = typeof write === "function" ? write(notesStore.get()) : write;
      if (!edit) return true;
      const ok = await copyText(editJson(notesStore.get(), edit));
      setNotice(!ok ? "Copy failed." : "edits" in edit ? "Copied notes.json with the change: paste it over src/qa/data/notes.json." : !("module" in edit) ? "Copied notes.json without the fixed notes: paste it over src/qa/data/notes.json." : `Copied ${edit.module}'s notes as JSON: paste them over its entry in src/qa/data/notes.json.`);
      return ok;
    }
    try {
      await writeNote(write);
      setNotice(done);
      return true;
    } catch (e) {
      setNotice(`Not saved: ${(e as Error).message}`);
      return false;
    }
  };
  const exportNotes = async () => {
    const file = notesStore.get();
    // the pictures the notes hold go with them (base64, under one key); one the store no longer has is left out
    const names = noteImageNames(file);
    const images = names.length ? await exportImages(names) : {};
    const missing = names.length - Object.keys(images).length;
    const href = URL.createObjectURL(new Blob([notesJson(exportFile(file, images) as NotesFile)], { type: "application/json" }));
    Object.assign(document.createElement("a"), { href, download: notesKind === "dev" ? "notes.json" : "qa-notes.json" }).click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
    if (missing) setNotice(`Exported. ${missing} of the notes' ${names.length} images are no longer in the store and are left out.`);
  };
  const importNotes = async (file: File) => {
    let read: unknown;
    try {
      read = JSON.parse(await file.text());
    } catch {
      return setNotice(`Not imported: ${file.name} is not JSON.`);
    }
    const { notes: carried, images, problem } = splitExport(read);
    if (problem) return setNotice(`Not imported: ${problem}.`);
    const problems = notesProblems(carried);
    if (problems.length) return setNotice(`Not imported: ${problems[0]}.`);
    const merge = importEdits(notesStore.get(), carried as NotesFile);
    try {
      // the images first, so no note is written that holds one the store lacks; then one batch: the store takes all of it or none
      if (merge.edits.length) await importImages(images);
      if (merge.edits.length) await writeNote({ edits: merge.edits });
    } catch (e) {
      return setNotice(`Not imported: ${(e as Error).message}`);
    }
    setNotice(`Imported ${file.name}: ${merge.added} added, ${merge.replaced} replaced (the imported text wins), ${merge.same} the same.`);
  };
  return { notesFile, notesKind, notesProblem, readOnly, loadingNotes, notice, setNotice, commit, exportNotes, importNotes };
}

// a note's status and `at` are read when its write's turn comes, so a write queued behind another never undoes it
export const noteIn = (file: Readonly<NotesFile>, widget: string, key: string) => (Object.hasOwn(file, widget) && Object.hasOwn(file[widget], key) ? file[widget][key] : undefined);
