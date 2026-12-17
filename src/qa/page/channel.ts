import { NOTES_HEADER } from "@/qa/engine/notes-file";
import type { Note, NotesFile, Summary } from "@/qa/engine";
import { isQaWindow } from "@/qa/capture/host";
import type { Proof } from "@/qa/capture/proof";

/**
 * The page's side of the app's the agent channel (sidegrid-server qa_channel.rs): the inbox, the proposals, and the event stream that carries
 * The agent's commands, the activity feed and the proposals as they change. Every request carries the notes' header (`X-QA-Notes: 1`), so
 * the stream is read with `fetch`, not an EventSource, which cannot send one. Under `npm run dev` Vite forwards `/api` to the app's server
 * on 3922 (vite.config.ts), so the channel is there when that server runs in debug mode; otherwise the page offers Copy only.
 */

/** One item the owner sent. */
export interface InboxItem {
  id: string;
  text: string;
  context: string;
  at: number;
  read: boolean;
}

/** Agent asking for a note to be marked fixed, with the note as it was then; the owner confirms or rejects it. */
export interface Proposal {
  id: string;
  noteKey: { widget: string; span: string; noteId: string };
  note: Note;
  message: string;
  at: number;
  /** What the page gave as proof when it arrived (after images by hash, the diff), or why there is none; comes a moment after it. */
  proof?: Proof | { none: string };
}

/** One MCP call, as the live strip tells it: `pending` as it starts, then its end in its place (the same `call`). */
export interface Activity {
  call?: string;
  pending?: boolean;
  tool: string;
  args: Readonly<Record<string, unknown>> | null;
  ok: boolean;
  at: number;
  summary?: Summary;
}

/** A tool call relayed to the page; past `expiresAt` (ms) the server has given up on it. */
export interface Command {
  id: string;
  tool: string;
  args: Readonly<Record<string, unknown>>;
  expiresAt?: number;
}

export type ChannelEvent =
  | { type: "hello"; proposals: Proposal[]; activity: Activity[]; lastCall: number | null; windowCapture?: boolean }
  | ({ type: "activity" } & Activity)
  | { type: "proposals"; proposals: Proposal[] }
  | { type: "proof"; id: string; proof: NonNullable<Proposal["proof"]> }
  | ({ type: "command" } & Command);

const BASE = "/api/qa";
const HEADERS = { [NOTES_HEADER]: "1" };
const JSON_HEADERS = { ...HEADERS, "Content-Type": "application/json" };

async function ask<T>(path: string, init: RequestInit = {}, get: typeof fetch = fetch): Promise<T> {
  const res = await get(`${BASE}/${path}`, { cache: "no-store", ...init, headers: init.body ? JSON_HEADERS : HEADERS });
  if (!res.ok) throw new Error((await res.text()) || `the server answered ${res.status}`);
  return (res.status === 204 ? undefined : await res.json()) as T;
}

/** Whether the app's server answers for the agent here (debug mode on, a server that has the channel). */
export const probeChannel = (get: typeof fetch = fetch): Promise<boolean> =>
  ask<{ items: InboxItem[] }>("inbox", {}, get).then(
    (r) => Array.isArray(r?.items),
    () => false
  );

export const listInbox = (): Promise<InboxItem[]> => ask<{ items: InboxItem[] }>("inbox").then((r) => r.items);

/** A note an inbox item is about: `qa_inbox` reads its anchor, markup and pictures from the app's store when the agent asks. */
export interface NoteRef {
  widget: string;
  key: string;
}

export const sendToInbox = (text: string, context: string, notes: readonly NoteRef[] = []): Promise<InboxItem> => ask("inbox", { method: "POST", body: JSON.stringify({ text, context, ...(notes.length ? { notes } : {}) }) });

/** Confirms (the note is marked fixed) or rejects a proposal: the proposals left, and the notes file a confirm wrote. */
export const settleProposal = (id: string, action: "confirm" | "reject"): Promise<{ proposals: Proposal[]; notes?: NotesFile }> => ask("proposals", { method: "POST", body: JSON.stringify({ id, action }) });

/** The page's answer to a command. */
export const postResult = (id: string, outcome: { ok: true; result: unknown } | { ok: false; error: string }): Promise<void> =>
  ask("results", { method: "POST", body: JSON.stringify({ id, ...outcome }) });

/** The largest result the server takes (sidegrid-server qa_channel.rs `RESULT_MAX_BYTES`). */
export const RESULT_MAX_BYTES = 2 * 1024 * 1024;

/**
 * Answers a command, whatever happens: a result that does not serialize, is over `RESULT_MAX_BYTES` or is refused is answered as an error
 * instead, so the agent hears why rather than waiting out the server's timeout.
 */
export async function answerCommand(id: string, outcome: { ok: true; result: unknown } | { ok: false; error: string }, post = postResult): Promise<void> {
  const fail = (error: string) => post(id, { ok: false, error }).catch(() => undefined);
  if (!outcome.ok) return fail(outcome.error);
  let bytes: number;
  try {
    bytes = new TextEncoder().encode(JSON.stringify({ id, ...outcome })).length;
  } catch (e) {
    return fail(`the page's result does not serialize: ${(e as Error).message}`);
  }
  if (bytes > RESULT_MAX_BYTES) return fail(`the page's result is too large (${bytes} bytes, over ${RESULT_MAX_BYTES}): narrow it (qa_findings kinds)`);
  try {
    await post(id, outcome);
  } catch (e) {
    await fail(`the server refused the page's result: ${(e as Error).message}`);
  }
}

/** The whole events in `buffer` (SSE: `data:` lines, a blank line after each; comments skipped) and what is left of it. */
export function readEvents(buffer: string): { events: unknown[]; rest: string } {
  const blocks = buffer.replace(/\r\n/g, "\n").split("\n\n");
  const rest = blocks.pop() ?? "";
  const events = blocks.flatMap((block) => {
    const data = block
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).replace(/^ /, ""))
      .join("\n");
    if (!data) return [];
    try {
      return [JSON.parse(data) as unknown];
    } catch {
      return [];
    }
  });
  return { events, rest };
}

/** How long to wait before the next try after `tries` failed ones: 1 s, doubling, at most 30 s. */
export const backoff = (tries: number): number => Math.min(30_000, 1000 * 2 ** tries);

/**
 * Holds the page's event stream open: each event to `on`, `onState` told when it opens and closes, reconnecting with `backoff` after the
 * server goes away. Returns the stop.
 */
export function openChannel(on: (e: ChannelEvent) => void, onState: (open: boolean) => void, get: typeof fetch = fetch): () => void {
  let stopped = false;
  let tries = 0;
  let abort: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = async () => {
    abort = new AbortController();
    try {
      // the desktop app's Widget QA window says so: a capture goes to it first (sidegrid-server qa_channel.rs)
      const res = await get(`${BASE}/events${isQaWindow() ? "?role=window" : ""}`, { headers: HEADERS, cache: "no-store", signal: abort.signal });
      if (!res.ok || !res.body) throw new Error(`the server answered ${res.status}`);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      onState(true);
      tries = 0;
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const read = readEvents(buffer + value);
        buffer = read.rest;
        for (const e of read.events) on(e as ChannelEvent);
      }
    } catch {
      // gone, refused or stopped: tried again below unless stopped
    }
    onState(false);
    if (!stopped) timer = setTimeout(() => void run(), backoff(tries++));
  };
  void run();
  return () => {
    stopped = true;
    clearTimeout(timer);
    abort?.abort();
  };
}
