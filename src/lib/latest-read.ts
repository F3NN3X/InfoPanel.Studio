// What a store on the server holds, read by several parts of the page at once (the packages, the packs, the stored widgets): one answer
// shared by all of them. Reads are numbered, and only the newest counts: an older one that ends after a newer one was asked for, good or
// not, changes nothing, tells nobody, and gives whoever waits for it the newer one's answer. A number does what a queue would without
// making a click wait for a poll that hangs. A failed read keeps the last good answer and says so (`unread`).

/** How long after a list that couldn't be read it is asked for again (`needed`): twice as long each time, up to `RETRY_MAX_MS`. */
export const RETRY_MS = 2000;
export const RETRY_MAX_MS = 10_000;
/** How often a list is read for an entry whose copies wait for the user, who may take weeks: another page may have settled it. */
export const WAITING_POLL_MS = 30_000;
/** How long the server may take to start its answer. A slow one is waited for; none at all (a connection lost without a word) would hold every read that joins it. */
export const ANSWER_MAX_MS = 30_000;
/** How long a read may take in all, for an answer that started and never ends: far more than a slow download needs. */
export const READ_MAX_MS = 300_000;

/** The server gave no word on what was asked: an error of its own, or no network. */
export class Unread extends Error {}
/** `fetch`, given up when no answer has started after `ANSWER_MAX_MS` or it hasn't ended after `READ_MAX_MS`: it then rejects as one without a network does.
 * The answer comes back whole, so the limits end with it. One controller for all of them: an old kiosk's browser has no `AbortSignal.any`. */
export async function fetchInTime(url: string, init: RequestInit): Promise<Response> {
  const read = new AbortController();
  const late = () => read.abort(new DOMException("No answer", "TimeoutError"));
  const dropped = () => read.abort(init.signal?.reason);
  if (init.signal?.aborted) dropped();
  init.signal?.addEventListener("abort", dropped);
  const start = setTimeout(late, ANSWER_MAX_MS);
  const end = setTimeout(late, READ_MAX_MS);
  try {
    const res = await fetch(url, { ...init, signal: read.signal });
    clearTimeout(start);
    return new Response(res.body && (await res.arrayBuffer()), res);
  } finally {
    clearTimeout(start);
    clearTimeout(end);
    init.signal?.removeEventListener("abort", dropped);
  }
}

export interface LatestRead<T> {
  /** The answer, asked for once; after a failure the next call asks again. */
  get(): Promise<T>;
  /** Asks again now. Resolves with the newest answer, or the last good one when that read failed: it never rejects. */
  refresh(): Promise<T>;
  /** `refresh` for a timer: joins a read that is still out, so a server slower than the timer is not asked over and over. */
  poll(): Promise<T>;
  /** The last good answer (`none` before there is one). */
  value(): T;
  /** Whether the newest read failed. */
  unread(): boolean;
  /** While something on the page lacks what the store holds: a list that couldn't be read, whole or in part, is asked for again (`RETRY_MS`),
   * once for all who need it. With `again`, what it lacks is a file of an entry, though the list itself may be whole: the list is asked for
   * at the same rate until the stop, and `again` called after each good read. Returns the stop. */
  needed(again?: () => void): () => void;
  /** Told once the state has changed as a whole: the answer (as far as `told` goes), or `unread`. */
  subscribe(listener: () => void): () => void;
}

/** `ask` gets the signal that gives its request up (`READ_MAX_MS`, or a newer read), and rejects for an answer that says nothing about the store; `told` is the part of an answer whose change the listeners hear of;
 * `partial` is whether an answer names something that can't be read now. */
export function latestRead<T>(ask: (signal: AbortSignal) => Promise<T>, none: T, told: (value: T) => unknown, partial: (value: T) => boolean = () => false): LatestRead<T> {
  let value = none;
  let unread = false;
  let newest = 0;
  let reading = false;
  let answer: Promise<T> | undefined;
  const listeners = new Set<() => void>();
  const state = () => JSON.stringify([unread, told(value)]);

  let needs = 0;
  const lacksFile = new Set<() => void>();
  let wait = RETRY_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The next retry, while there is something to ask again for and someone who needs it. */
  const retry = () => {
    const lacking = unread || partial(value) || lacksFile.size > 0;
    if (!lacking || !needs) {
      clearTimeout(timer);
      timer = undefined;
      wait = RETRY_MS;
    } else if (timer === undefined) {
      timer = setTimeout(() => {
        timer = undefined;
        void poll();
      }, wait);
      wait = Math.min(2 * wait, RETRY_MAX_MS);
    }
  };

  let request: AbortController | undefined;
  const read = (): Promise<T> => {
    const turn = ++newest;
    request?.abort();
    const mine = new AbortController();
    request = mine;
    const settle = (good?: { value: T }): T | Promise<T> => {
      if (turn !== newest) return answer ?? value;
      const before = state();
      if (good) value = good.value;
      unread = !good;
      reading = false;
      if (state() !== before) for (const listener of [...listeners]) listener();
      // after the listeners: one that reads the list gets this answer, and doesn't start the retry
      if (unread && turn === newest) answer = undefined;
      if (good) for (const again of [...lacksFile]) again();
      retry();
      return value;
    };
    reading = true;
    const late = setTimeout(() => mine.abort(), READ_MAX_MS);
    // the read ends with the signal, whatever `ask` still waits for
    const givenUp = new Promise<never>((_, no) => mine.signal.addEventListener("abort", () => no(new Unread())));
    answer = Promise.race([ask(mine.signal), givenUp])
      .finally(() => clearTimeout(late))
      .then(
        (now) => settle({ value: now }),
        () => settle(),
      );
    return answer;
  };
  const poll = () => (reading && answer ? answer : read());

  return {
    get: () => answer ?? read(),
    refresh: read,
    poll,
    value: () => value,
    unread: () => unread,
    needed: (again) => {
      needs++;
      // one of its own for each who calls, so the stop of one leaves the others
      const lacks = again && (() => again());
      if (lacks) lacksFile.add(lacks);
      retry();
      let held = true;
      return () => {
        if (!held) return;
        held = false;
        needs--;
        if (lacks) lacksFile.delete(lacks);
        retry();
      };
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The ids a store's list names as waiting for the user: a change to them was cut short and their copies were kept (sidegrid-server's store_folder.rs). */
export const pendingIds = (res: Response): string[] => (res.headers.get("X-Recovery-Pending") ?? "").split(",").flatMap((id) => id.trim() || []);
