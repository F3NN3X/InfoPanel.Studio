/**
 * The page's event streams over one connection (the server's `/events/mux`, events_mux.rs). A browser keeps at most 6 HTTP/1.1
 * connections open to one server and each EventSource holds one for its life, so a page with six streams (a touch kiosk: config,
 * extras, control, devices, Stream Deck, touch) could start no other request: icons, a package's script, its data. `openEvents`
 * hands out an EventSource-like stream per `/events/*` URL and carries them all on one real EventSource, reopened (after
 * `GATHER_MS`, so a render's opens and closes land together) whenever the set changes or a stream ends.
 *
 * Each stream gets the events its direct URL sends, by name (`onmessage` for unnamed ones, `addEventListener(name)` for named
 * ones), `onopen` when the mux opens and `onerror` when it drops (the browser's EventSource retries the mux itself). A URL that
 * isn't the dashboard server's own `/events/*` (the Data API on another port) opens a real EventSource of its own.
 */

type Listener = (event: MessageEvent<string>) => void;

/** What the app uses of an EventSource. */
export interface EventStream {
  readonly url: string;
  readyState: number;
  onmessage: ((event: MessageEvent<string>) => void) | null;
  onerror: ((event: Event) => void) | null;
  onopen: ((event: Event) => void) | null;
  /** The mux restarted under this still-open stream: its next message is a full snapshot again. */
  onresync?: (() => void) | null;
  addEventListener(type: string, listener: Listener): void;
  removeEventListener(type: string, listener: Listener): void;
  close(): void;
}

/** How long the mux gathers opens and closes before it reconnects. */
export const GATHER_MS = 25;
const CONNECTING = 0;
const OPEN = 1;
const CLOSED = 2;

class MuxStream implements EventStream {
  readyState = CONNECTING;
  onmessage: ((event: MessageEvent<string>) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onopen: ((event: Event) => void) | null = null;
  onresync: (() => void) | null = null;
  private readonly listeners = new Map<string, Set<Listener>>();

  constructor(
    readonly url: string,
    private readonly owner: Mux,
  ) {}

  addEventListener(type: string, listener: Listener) {
    let set = this.listeners.get(type);
    if (!set) this.listeners.set(type, (set = new Set()));
    set.add(listener);
  }

  removeEventListener(type: string, listener: Listener) {
    this.listeners.get(type)?.delete(listener);
  }

  close() {
    if (this.readyState === CLOSED) return;
    this.readyState = CLOSED;
    this.owner.drop(this);
  }

  /** An event the mux relayed for this stream. */
  deliver(name: string, data: string) {
    if (this.readyState === CLOSED) return;
    const event = new MessageEvent<string>(name, { data });
    if (name === "message") this.onmessage?.(event);
    for (const fn of this.listeners.get(name) ?? []) fn(event);
  }

  /** The mux opened with this stream on it: an open event, unless it was open already (the set changed under it, the stream
   * didn't stop), so a reader that refetches on open doesn't do it twice. */
  opened() {
    if (this.readyState === OPEN) {
      // not an open event (readers that refetch on open must not do it twice), but the producer starts this stream over
      // with a snapshot that carries no removals
      this.onresync?.();
      return;
    }
    if (this.readyState !== CONNECTING) return;
    this.readyState = OPEN;
    this.onopen?.(new Event("open"));
    for (const fn of this.listeners.get("open") ?? []) fn(new MessageEvent("open"));
  }

  failed() {
    if (this.readyState === CLOSED) return;
    this.readyState = CONNECTING;
    this.onerror?.(new Event("error"));
    for (const fn of this.listeners.get("error") ?? []) fn(new MessageEvent("error"));
  }
}

class Mux {
  private streams: MuxStream[] = [];
  private source: EventSource | null = null;
  /** The streams the open source carries, in its `s=` order. */
  private carried: MuxStream[] = [];
  private pending = false;

  open(url: string): EventStream {
    const stream = new MuxStream(url, this);
    this.streams.push(stream);
    this.schedule();
    return stream;
  }

  drop(stream: MuxStream) {
    this.streams = this.streams.filter((s) => s !== stream);
    this.schedule();
  }

  /** Reopens the mux with the current streams once the opens and closes of this moment are done (a page's widgets open theirs
   * within a few ms of each other: one connection for them all, not one each). */
  private schedule() {
    if (this.pending) return;
    this.pending = true;
    setTimeout(() => {
      this.pending = false;
      this.reopen();
    }, GATHER_MS);
  }

  private reopen() {
    this.source?.close();
    this.source = null;
    this.carried = [...this.streams];
    if (!this.carried.length) return;
    const query = this.carried.map((s) => `s=${encodeURIComponent(s.url)}`).join("&");
    const source = new EventSource(`/events/mux?${query}`);
    this.source = source;
    const carried = this.carried;
    source.onopen = () => {
      if (this.source === source) for (const s of carried) s.opened();
    };
    source.onerror = () => {
      if (this.source === source) for (const s of carried) s.failed();
    };
    source.onmessage = (event: MessageEvent<string>) => {
      if (this.source !== source) return;
      let line: { s?: unknown; e?: unknown; d?: unknown };
      try {
        line = JSON.parse(event.data);
      } catch {
        return;
      }
      const stream = typeof line.s === "number" ? carried[line.s] : undefined;
      if (!stream || typeof line.e !== "string") return;
      // a stream that ended: its handler stopped (a restart); open the set again, as its own EventSource would retry
      if (line.e === "__end") {
        stream.failed();
        this.schedule();
        return;
      }
      stream.deliver(line.e, typeof line.d === "string" ? line.d : "");
    };
  }
}

let mux: Mux | null = null;
/** Off in unit tests (their EventSource stand-ins read each stream's own URL) unless a test turns it on. */
let enabled = import.meta.env?.MODE !== "test";

/** Unit tests: carry streams on the mux (true) or each on its own EventSource (false). */
export function setEventMux(on: boolean): void {
  enabled = on;
  mux = null;
}

/**
 * An event stream for `url`: the dashboard server's `/events/*` share one connection; anything else is a plain EventSource. Typed
 * as an EventSource for its callers: a shared one has the parts of it they use (`EventStream`).
 */
export function openEvents(url: string): EventSource {
  const own = url.startsWith("/events/") && !url.startsWith("/events/mux");
  // a page may ask for each stream on its own connection (an e2e spec that stands in for one stream at its URL)
  const direct = typeof window !== "undefined" && (window as { __directEvents?: boolean }).__directEvents === true;
  if (!enabled || !own || direct || typeof EventSource === "undefined") return new EventSource(url);
  mux ??= new Mux();
  return mux.open(url) as unknown as EventSource;
}
