// Scripted widgets (docs/plugin-packages.md, the Scripted tier): a package's `widget.js` runs in a QuickJS guest inside one worker
// that every scripted widget on the page shares, never in the page and never in an iframe. The guest returns a UI tree, which the
// app checks (schema.ts) and draws with its own kit (render.tsx), so themes reach it as they reach built-in widgets.
//
// This file is the messages between the page (host.ts) and the worker (worker.ts). Constants and types only.

/** One widget kind's limits, in the guest. */
export const LIMITS = {
  /** The guest's heap and stack, bytes. One runtime holds a kind's every placement. */
  heapBytes: 16 * 1024 * 1024,
  stackBytes: 256 * 1024,
  /** The guest's time to run its top level, ms. */
  loadMs: 100,
  /**
   * The step budget (guest.ts, `StepBudget`), which keeps one widget from eating the panel's frames. A placement's step should take
   * `perPlacementMs` on average. A guest's first `warmupSteps` working steps aren't judged (a worker that has just started runs
   * them 2–3× slower); after them it stops when `overrunsInRow` steps in a row run over the budget, or when the average of its
   * last `averageOf` steps does. A runaway is interrupted at once: a batch past `ceilingMs` per placement it works on, and never
   * past `batchMs` in all. A step is one placement's op in a batch; the budget is per placement, so forty placements get forty.
   */
  perPlacementMs: 4,
  warmupSteps: 5,
  overrunsInRow: 5,
  averageOf: 20,
  ceilingMs: 40,
  batchMs: 500,
  /** The longest answer read from the guest, characters. */
  answerMax: 2_000_000,
  /** A placement's `every`: its tick, ms, at most 30 a second. */
  everyMinMs: 33,
  /** What one step may ask for (`widget.act` and `widget.command` together); the page sends at most this many at a time. */
  requestsPerStep: 8,
  /** Requests waiting for the placement's page to take them: at most this many, each for at most this long, ms. */
  requestsWaiting: 64,
  requestWaitMs: 10_000,
  /** Console lines kept per widget kind, and each line's length. */
  logLines: 50,
  logChars: 500,
} as const;

/**
 * A size class as the widget shell gives it, the box's size in the content's px, and the shell's zoom. A zone larger than the
 * design size zooms its content (and Size % on top), so the box is `w * zoom` by `h * zoom` CSS px on the screen.
 */
export interface Box {
  size: "xs" | "sm" | "md" | "lg";
  w: number;
  h: number;
  /** 1 when left out. */
  zoom?: number;
}

/** A placement's settings as the guest gets them: scalars, and a `multi` setting's list (infopanel.d.ts `SettingValue`). */
export type Settings = Record<string, string | number | boolean | string[]>;

/**
 * What a package's `data` routes last answered, by route id (connections.rs, `GET /api/sources/<package>`): the JSON on success, or
 * why not. The server fetched it with the connection's credential; nothing of the credential is in it.
 */
export type Sources = Record<string, { ok: boolean; json?: unknown; status?: number | null; error?: string; at?: string }>;

/** An action the guest asked for in a step (`widget.act`): one of the manifest's `actions` by id, its `{name}` placeholders' values. */
export interface ActRequest {
  action: string;
  params: Record<string, string>;
  /** Which of the placement's connections it goes to (`ctx.connections` index); the first when unset. */
  on?: number;
}

/** A command to the package's connector the guest asked for (`widget.command`): its answer goes to `on[reply]`. */
export interface CommandRequest {
  command: string;
  args: unknown;
  reply?: string;
}

/** What a step asked the app to do: a manifest action or a connector command. */
export type Request = ActRequest | CommandRequest;

/** The options a placement offered for its dynamic settings (`widget.offer`), by setting id. */
export type Offers = Record<string, { value: string; label: string }[]>;

/** Each of a placement's connections, in its order (a widget whose `sources.max` lets it have several): its name and what it gave. */
export type Connections = { name: string | null; sources: Sources }[];

/** What an event carries back to the guest: the control's value, for an input; a command's answer, for a reply. */
export interface EventPayload {
  value?: string | number | boolean;
  /** A command's answer (`widget.command`'s reply handler), or why it failed. */
  data?: unknown;
  error?: string;
}

/**
 * One placement's step: mount it, give it readings and its box (a delta of the readings since last time), run one of its
 * handlers (a number names a function prop of its last view, a string a handler in `define({ on })`), tick it, or unmount it.
 */
export type Op =
  | { k: "mount"; id: string; settings: Settings }
  | { k: "update"; id: string; data?: Record<string, string>; box?: Box; settings?: Settings; sources?: Sources; connections?: Connections; now: number }
  | { k: "event"; id: string; handler: number | string; payload: EventPayload; now: number }
  | { k: "tick"; id: string; now: number }
  | { k: "unmount"; id: string };

export type ToWorker = { type: "load"; kind: string; source: string } | { type: "batch"; kind: string; seq: number; ops: Op[] };

/**
 * What a batch gave back for one placement: its last tree (not yet checked) and, on mount, its tick; or the error its own code
 * threw. `acts` and `offers` are everything its steps in the batch asked for, in order, even when a later step threw.
 */
export type Answer = { tree?: unknown; every?: number; acts?: Request[]; offers?: Offers } | { error: string; acts?: Request[] };

/** One console line from a widget's code. */
export interface LogLine {
  level: "log" | "warn" | "error";
  text: string;
  at: number;
}

export type FromWorker =
  | { type: "loaded"; kind: string; fault?: string; log?: LogLine[] }
  | { type: "answers"; kind: string; seq: number; answers: Record<string, Answer>; ms: number; fault?: string; log?: LogLine[] };
