// InfoPanel Studio scripted widgets: the API a package's `widget.js` sees (docs/plugin-packages.md). Reference it from your
// script (`/// <reference path="./infopanel.d.ts" />`) for editor help, or write TypeScript and compile it to one ES5-or-later
// JavaScript file. The app runs JavaScript only, in a sandbox with no DOM, network or storage: everything below is all there is.
//
// tests/widgets/scripted/sdk-types.test.ts keeps this file's node and prop names in step with what the app accepts.

declare namespace InfoPanel {
  type Tone = "ok" | "warn" | "crit";
  type SizeClass = "xs" | "sm" | "md" | "lg";
  type SettingValue = string | number | boolean | string[];

  /** What every callback gets besides the state. */
  interface Ctx {
    /** The shell's size class and the box in CSS px. */
    readonly size: SizeClass;
    readonly w: number;
    readonly h: number;
    /** Milliseconds since 1970, the app's clock at this step. */
    readonly now: number;
    /** This placement's settings: the manifest's defaults under the user's choices. */
    readonly settings: Readonly<Record<string, SettingValue>>;
    /** The reading keys that changed in this step (in `update`), and `source:<id>` for each data route that answered. */
    readonly changed: readonly string[];
    /**
     * What the manifest's `data` routes last answered on the placement's connection, by route id. The app's server fetched them with
     * the connection's address and key; the key is never here. Empty until the user picks a connection in the inspector.
     */
    readonly sources: Readonly<Record<string, Source>>;
    /**
     * Every connection the placement has, in the user's order, when the manifest's `sources.max` lets it have more than one: each
     * one's name and sources (`sources` above is the first's). `connections` is in `ctx.changed` when only they changed.
     */
    readonly connections: readonly { readonly name: string | null; readonly sources: Readonly<Record<string, Source>> }[];
  }

  /** One data route's last answer: its JSON, or why there is none (no connection, the server refused, not JSON…). */
  interface Source {
    readonly ok: boolean;
    readonly json?: unknown;
    readonly status?: number | null;
    readonly error?: string;
    /** When the server fetched it (ISO time). */
    readonly at?: string;
  }

  /** A control's event: its new value (a slider's number, a toggle's boolean, a list's or input's string, a markup button's `data-value`). */
  interface Event {
    readonly value?: string | number | boolean;
  }

  /** A handler: returns the new state, or nothing to keep it. */
  type Handler<S> = ((state: S, event: Event, ctx: Ctx) => S | undefined) | string;

  /** A node `h()` builds: plain data the app checks and draws with its own components. */
  interface Node {
    t: string;
    p: Record<string, unknown> | null;
    c: (Node | string)[];
  }
  type Child = Node | string | number | null | undefined | false | Child[];

  /** The shell's own readout in a small box. */
  interface Compact {
    label?: string;
    value?: string | number;
    unit?: string;
    sub?: string;
    tone?: Tone;
    hist?: number[];
    min?: number;
    max?: number;
  }

  /** What `view` returns: a node, or the shell's title and compact readout with the body. */
  type View = Node | string | { title?: string; compact?: Compact; body: Node | string };

  /** A pack-script draw command (docs/building-an-advanced-theme-pack.md, the command API); colours are palette indexes. */
  type DrawCommand = { op: string; [field: string]: unknown };

  /** The props of each node the app draws. */
  interface Props<S = unknown> {
    text: { size?: "xs" | "sm" | "md" | "lg" | "xl"; tone?: Tone; muted?: boolean; bold?: boolean; mono?: boolean; cls?: string };
    box: { dir?: "row" | "col"; gap?: number; align?: "start" | "center" | "end" | "stretch"; justify?: "start" | "center" | "end" | "between"; grow?: boolean; wrap?: boolean; scroll?: boolean; onClick?: Handler<S>; cls?: string };
    grid: { cols: number; gap?: number; cls?: string };
    metric: { value: string | number; unit?: string; label?: string; sub?: string; scale?: "sm" | "md" | "lg" | "xl"; tone?: Tone };
    ring: { value: number; max?: number; tone?: Tone };
    bar: { value: number; max?: number; tone?: Tone };
    spark: { values: number[]; min?: number; max?: number; fill?: boolean };
    stat: { label: string; value: string | number; unit?: string };
    icon: { name: string };
    /**
     * `src` is a file of the package (`assets/poster.png`), or `source:<path>`: a picture on the placement's connection, which the app's
     * server fetches with its key when the manifest's `images` patterns allow the path and it asks for the `images` permission.
     */
    image: { src: string; alt?: string; fit?: "contain" | "cover" };
    html: { html: string; cls?: string };
    /** Drawn in `w` × `h` units fitted to the box. Palette: 0 accent, 1 text, 2 muted, 3 faint, 4 track, 5 warn, 6 crit. */
    canvas: { w?: number; h?: number; commands: DrawCommand[] };
    button: { label?: string; icon?: string; variant?: "solid" | "ghost"; onClick?: Handler<S>; disabled?: boolean };
    toggle: { label?: string; checked: boolean; onChange?: Handler<S> };
    slider: { label?: string; value: number; min: number; max: number; step?: number; onChange?: Handler<S> };
    select: { label?: string; value: string; options: { value: string; label?: string }[]; style?: "list" | "segmented"; onChange?: Handler<S> };
    input: { label?: string; value: string; placeholder?: string; onSubmit?: Handler<S> };
    fragment: Record<string, never>;
  }

  interface Definition<S> {
    /** A placement's first state, from its settings. */
    init?(settings: Readonly<Record<string, SettingValue>>): S;
    /** New readings: `data` holds every reading this placement has had (key → text, as the Data API formats it). */
    update?(state: S, data: Readonly<Record<string, string>>, ctx: Ctx): S;
    /** What to draw. Called after every update, event and tick. */
    view(state: S, ctx: Ctx): View;
    /** Handlers named by markup (`data-on-click="name"`) or by a prop (`onClick: "name"`). */
    on?: Record<string, (state: S, event: Event, ctx: Ctx) => S | undefined>;
    /** A timer: `tick` every `every` ms, at most 30 a second. */
    every?: number;
    tick?(state: S, ctx: Ctx): S | undefined;
  }
}

declare const widget: {
  define<S>(definition: InfoPanel.Definition<S>): void;
  /**
   * Asks the app's server to send one of the manifest's `actions` on the placement's connection, its `{name}` placeholders filled
   * from `params` (1-128 of letters, digits and `. _ : -`). Call it from a handler, `update` or `tick`; at most 8 a step. The data
   * routes are read again once it is done. `connection` is an index into `ctx.connections`: the first when left out.
   */
  act(action: string, params?: Record<string, string | number>, connection?: number): void;
};
declare function h<K extends keyof InfoPanel.Props>(type: K, props?: InfoPanel.Props[K] | null, ...children: InfoPanel.Child[]): InfoPanel.Node;
declare const ui: { h: typeof h; Fragment: "fragment" };
declare const console: { log(...a: unknown[]): void; info(...a: unknown[]): void; warn(...a: unknown[]): void; error(...a: unknown[]): void };
