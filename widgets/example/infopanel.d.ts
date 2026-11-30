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
    /**
     * The shell's size class and the box in the content's px: what a layout, `@container` query or `canvas` works in. A zone
     * larger than the design size zooms its content (up to 2.5×, and Size % on top), so a 320 px zone at 1× and a 900 px one at
     * 2.8× both give an `h` of about 255–320.
     */
    readonly size: SizeClass;
    readonly w: number;
    readonly h: number;
    /** The shell's zoom on the content: 1 unzoomed, 2 when each content px is two CSS px on the screen. */
    readonly zoom: number;
    /** The box on the screen, in CSS px: `w * zoom` and `h * zoom`, rounded. Use them to tell a big zone from a small one. */
    readonly screenW: number;
    readonly screenH: number;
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
    // A connector package's data is `sources.connector`: `json` is what the connector last passed to `connector.emit`.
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
    /** An input's value, or a click's `data-value`. */
    readonly value?: string | number | boolean;
    /** A command's answer (`widget.command`'s reply handler): what the connector's handler returned. */
    readonly data?: unknown;
    /** Why a command, or a `video` node, failed. */
    readonly error?: string;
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
    /**
     * Free markup, rebuilt from an allow-list (div, span, p, table, ul, img, svg and its shapes, …). `class`, `id` and a `style`
     * attribute are kept; `style` takes layout and colour properties only (width, height, min/max sizes, left/top/right/bottom,
     * transform, opacity, color, background-color, border-color, fill, stroke, flex, grid-column, grid-row, order, gap,
     * font-size, font-weight, visibility, display, and `--custom` properties), never `url()`. `<img src>` is a package file, or
     * `source:<path>` (a picture on the connection, the `images` grant), or `source:https://…` on one of the connector's hosts.
     * `data-on-click="name"` (and input/change) route to `on`.
     */
    html: { html: string; cls?: string };
    /**
     * Video the app plays: `src` is `stream:<id>?name=value&…` (one of the manifest's `streams`, its path's `{name}`s filled from
     * the query, relayed by the app's server with the connection's credential: the `stream` grant) or `media:<path>` (a file on
     * the connection a `media` pattern allows, seekable: the `media` grant). An MJPEG stream shows as a picture. Muted unless
     * `muted: false`; no controls (draw your own). `poster` is a package file or `source:` picture.
     */
    video: { src: string; muted?: boolean; fit?: "contain" | "cover"; poster?: string; onEnd?: Handler<S>; onError?: Handler<S> };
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
  /**
   * Sends one of the connector's `commands`; what its handler returns comes back to `on[reply]` as `event.data` (any JSON), and
   * `event.error` when it failed. Call it from a handler, `update` or `tick`, the first `update` included: a command made before
   * the page listens waits for it, and one that can't be sent within 10 s gets `event.error`, so `on[reply]` always hears back.
   * With `act`, at most 8 a step (the 9th throws); args are JSON of at most 16 KiB.
   */
  command(name: string, args?: Record<string, unknown>, reply?: string): void;
  /**
   * The choices of a setting marked `"dynamic": true` (a `choice` or `multi`), from what the server has: cameras, channels,
   * teams. The inspector offers them; the user's pick reaches `ctx.settings` as usual. At most 200, values up to 128
   * characters, labels up to 80.
   */
  offer(setting: string, options: { value: string; label: string }[]): void;
};
declare function h<K extends keyof InfoPanel.Props>(type: K, props?: InfoPanel.Props[K] | null, ...children: InfoPanel.Child[]): InfoPanel.Node;
declare const ui: { h: typeof h; Fragment: "fragment" };
declare const console: { log(...a: unknown[]): void; info(...a: unknown[]): void; warn(...a: unknown[]): void; error(...a: unknown[]): void };
