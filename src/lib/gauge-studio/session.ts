/**
 * The Gauges view's editor, kept while the page is closed (spec §10: no blocking dialog on a mode
 * switch). The page unmounts with the rail, so the open editor and its working copy live here, like the
 * inspector's hand-opened sections, and returning to Gauges restores them with their undo history.
 */
import type { LibraryItem } from "@/lib/library";
import type { EditorOpen } from "./open";

export interface EditorSlot {
  id: number;
  open: EditorOpen;
}

/**
 * What a draft's writes need to outlive the editor component (a rail switch unmounts it while a write is
 * pending or in flight): the queue the writes run in. Which item they go to is the working copy's `origin`.
 */
export interface DraftState {
  /** The item a profile gauge was last saved as; it has no working copy to say so. */
  id: string | null;
  queue: Promise<boolean>;
  /** Discard draft was chosen: nothing more is written. */
  discarded: boolean;
  /** Saved on purpose: it is no draft any more, so nothing discards it. */
  kept: boolean;
}

let slot: EditorSlot | null = null;
const drafts = new Map<number, DraftState>();
let copy: { id: number; value: unknown } | null = null;
let last = 0;
const watching = new Set<() => void>();
const changed = () => {
  for (const fn of watching) fn();
};

/** Calls `fn` after each change of the open editor or its working copy, until the returned function is called. */
export function watchSession(fn: () => void): () => void {
  watching.add(fn);
  return () => void watching.delete(fn);
}

/** The editor left open, if any. */
export const sessionEditor = (): EditorSlot | null => slot;

/** A new editor replaces the one before it, and its working copy. */
export function openSession(open: EditorOpen): EditorSlot {
  slot = { id: ++last, open };
  copy = null;
  drafts.clear();
  changed();
  return slot;
}

/** Back to the browse page: nothing is kept. */
export function closeSession(): void {
  slot = null;
  copy = null;
  drafts.clear();
  changed();
}

/** Whether editor `id` is still the open one: false once it was closed or replaced, true while only the page is away. */
export const sessionOpen = (id: number): boolean => slot?.id === id;

/** The draft state of editor `id`, made on first use. */
export function sessionDraft(id: number): DraftState {
  let d = drafts.get(id);
  if (!d) drafts.set(id, (d = { id: null, queue: Promise.resolve(true), discarded: false, kept: false }));
  return d;
}

/** The working copy of editor `id`, as it was last kept. */
export const sessionCopy = <T,>(id: number): T | undefined => (copy?.id === id ? (copy.value as T) : undefined);

/** The text of the working copy, its undo history included, or "": the uploads it names (new frames) are in use though nothing saved says so. */
export const openCopyText = (): string => (copy ? JSON.stringify(copy.value) : "");

/** Keeps the working copy of editor `id` (ignored once that editor is closed). */
export function keepCopy(id: number, value: unknown): void {
  if (slot?.id === id) copy = { id, value };
}

/** Changes the working copy of editor `id`, with its page there or away (ignored once that editor is closed). */
export function changeCopy<T>(id: number, change: (value: T) => T): void {
  if (copy?.id !== id) return;
  copy = { id, value: change(copy.value as T) };
  changed();
}

const saves = new Set<(item?: LibraryItem) => void>();

/** Calls `fn` after each change an editor made to the library (with what it wrote), whichever page asked for it, until the returned function is called. */
export function watchSaves(fn: (item?: LibraryItem) => void): () => void {
  saves.add(fn);
  return () => void saves.delete(fn);
}

export function noteSave(item?: LibraryItem): void {
  for (const fn of saves) fn(item);
}
