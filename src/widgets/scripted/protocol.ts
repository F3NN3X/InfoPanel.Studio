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
  /** The guest's time per placement in one batch, ms, and the most one batch may take in all. */
  perPlacementMs: 4,
  batchMs: 50,
  /** The longest answer read from the guest, characters. */
  answerMax: 2_000_000,
} as const;

/** A size class as the widget shell gives it, with the box's size in px. */
export interface Box {
  size: "xs" | "sm" | "md" | "lg";
  w: number;
  h: number;
}

/** One placement's step: mount it, give it data and its box (a delta of the readings since last time), or unmount it. */
export type Op =
  | { k: "mount"; id: string; settings: Record<string, string | number | boolean> }
  | { k: "update"; id: string; data?: Record<string, string>; box?: Box; settings?: Record<string, string | number | boolean>; now: number }
  | { k: "unmount"; id: string };

export type ToWorker = { type: "load"; kind: string; source: string } | { type: "batch"; kind: string; seq: number; ops: Op[] };

/** What a step gave back for one placement: its tree (not yet checked), or the error its own code threw. */
export type Answer = { tree: unknown } | { error: string };

export type FromWorker =
  | { type: "loaded"; kind: string; fault?: string }
  | { type: "answers"; kind: string; seq: number; answers: Record<string, Answer>; ms: number; fault?: string };
