// A scripted widget's checked tree (schema.ts), drawn with the widget kit: the same Metric, Ring, Bar, Spark and Stat the built-in
// widgets use, inside the same shell, so skins, Look tokens, pack CSS and treatments apply to it unchanged. Text is always set as
// text; free markup goes through sanitize.ts; a canvas draws the pack scripts' checked commands with the Look's colours.
//
// Events go back to the guest as `(handler, payload)`: a click, a toggle, a slider's or a list's new value, an input's text.
import { createContext, type CSSProperties, type ReactNode, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { checkCommands, replay } from "@/looks/pack-script/commands";
import { Bar, Icon, Metric, Ring, Spark, Stat, TONES } from "../kit";
import type { EventPayload } from "./protocol";
import { sanitizeMarkup } from "./sanitize";
import type { Child, Handler, Node } from "./schema";

/** What a placement's tree needs from its host: where events go, its id scope, and where its package's files are served. */
export interface DrawContext {
  send(handler: Handler, payload: EventPayload): void;
  scope: string;
  assetBase: string;
  /** Where a `source:<path>` picture is asked for (the image route on the placement's connection), when there is one. */
  sourceImage?: (path: string) => string;
  /** Where a `video` node's `stream:` or `media:` source is relayed (PackageWidget, when the package may play it). */
  relay?: (src: string) => string | undefined;
}

const Ctx = createContext<DrawContext>({ send: () => {}, scope: "sw", assetBase: "/" });

const TEXT_SIZE = { xs: "text-micro", sm: "text-caption", md: "text-sm", lg: "text-title", xl: "text-xl" } as const;
const ALIGN = { start: "flex-start", center: "center", end: "flex-end", stretch: "stretch" } as const;
const JUSTIFY = { start: "flex-start", center: "center", end: "flex-end", between: "space-between" } as const;
const CONTROL = "rounded-md border px-3 min-h-[44px] min-w-[44px] shrink-0 whitespace-nowrap";
/** A control at rest, and one that is chosen or solid: the accent fill, as the studio's own segmented controls draw it. */
const QUIET = "border-[color:var(--w-track)] bg-transparent text-[color:var(--w-fg)]";
const CHOSEN = "border-transparent bg-[color:var(--w-accent)] text-[color:hsl(var(--background))]";

/**
 * The canvas palette, by index: what a pack script's palette is, from the widget's own Look. 0 accent, 1 text, 2 muted, 3 faint,
 * 4 track, 5 warn, 6 crit.
 */
export const CANVAS_PALETTE = ["--w-accent", "--w-fg", "--w-muted", "--w-faint", "--w-track", "--w-warn", "--w-crit"] as const;
/** A token the widget's Look doesn't set draws in the text colour (a canvas reads `currentColor` from its element). */
const FALLBACK = "currentColor";

function kids(c: Child[]): ReactNode[] {
  // Index keys: a tree is redrawn whole on each answer, and its shape rarely changes between two.
  return c.map((x, i) => <Draw key={i} node={x} />);
}

function Draw({ node }: { node: Child }): ReactNode {
  if (typeof node === "string") return node;
  return <DrawNode n={node} />;
}

/**
 * A `video` node: the relay's URL in a `<video>` (muted unless the widget says otherwise, so it may start on its own); an MJPEG
 * stream, which a `<video>` can't play, falls back to an `<img>` on the first error. No controls: the widget draws its own.
 */
function Video({ n }: { n: Extract<Node, { t: "video" }> }) {
  const ctx = useContext(Ctx);
  const url = ctx.relay?.(n.src);
  const [asPicture, setAsPicture] = useState(false);
  useEffect(() => setAsPicture(false), [url]);
  if (!url) return null;
  const poster = n.poster && (n.poster.startsWith("source:") ? ctx.sourceImage?.(n.poster.slice(7)) : ctx.assetBase + n.poster);
  const style = { objectFit: n.fit ?? "contain" } as const;
  const cls = "min-h-0 min-w-0 h-full w-full";
  if (asPicture) return <img src={url} alt="" draggable={false} className={cls} style={style} onError={() => n.onError !== undefined && ctx.send(n.onError, { error: "the stream stopped" })} />;
  return (
    <video
      key={url}
      src={url}
      poster={poster}
      autoPlay
      playsInline
      muted={n.muted}
      className={cls}
      style={style}
      onEnded={() => n.onEnd !== undefined && ctx.send(n.onEnd, {})}
      onError={() => (n.src.startsWith("stream:") ? setAsPicture(true) : n.onError !== undefined && ctx.send(n.onError, { error: "the video can't be played" }))}
    />
  );
}

function Markup({ html, cls }: { html: string; cls?: string }) {
  const ctx = useContext(Ctx);
  const el = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    el.current?.replaceChildren(sanitizeMarkup(html, { scope: ctx.scope, assetBase: ctx.assetBase, sourceImage: ctx.sourceImage }));
  }, [html, ctx.scope, ctx.assetBase, ctx.sourceImage]);
  const route = (attr: "data-on-click" | "data-on-input" | "data-on-change") => (e: React.SyntheticEvent) => {
    const target = (e.target as Element).closest?.(`[${attr}]`);
    if (!target || !el.current?.contains(target)) return;
    const name = target.getAttribute(attr);
    if (!name) return;
    const v = (target as HTMLInputElement).value;
    ctx.send(name, { value: target.getAttribute("data-value") ?? (typeof v === "string" ? v : undefined) });
  };
  return <div ref={el} className={`min-h-0 min-w-0 ${cls ?? ""}`} onClick={route("data-on-click")} onInput={route("data-on-input")} onChange={route("data-on-change")} />;
}

function Canvas({ w, h, commands }: { w: number; h: number; commands: unknown[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(c);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const c = ref.current;
    const g = c?.getContext("2d");
    if (!c || !g || size.w === 0 || size.h === 0) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(size.w * dpr);
    c.height = Math.round(size.h * dpr);
    const css = getComputedStyle(c);
    const palette = CANVAS_PALETTE.map((v) => css.getPropertyValue(v).trim() || FALLBACK);
    const checked = checkCommands(commands, { palette: palette.length, cards: [] });
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, c.width, c.height);
    // The widget draws in its own w × h units, fitted to the box.
    const scale = Math.min(size.w / w, size.h / h) * dpr;
    replay(g as never, checked.commands, palette, [], scale);
  }, [commands, size, w, h]);
  return <canvas ref={ref} className="block h-full min-h-0 w-full min-w-0 flex-1" />;
}

function Input({ n }: { n: Extract<Node, { t: "input" }> }) {
  const ctx = useContext(Ctx);
  const [text, setText] = useState(n.value);
  useEffect(() => setText(n.value), [n.value]);
  const submit = () => n.onSubmit !== undefined && text !== n.value && ctx.send(n.onSubmit, { value: text });
  return (
    <label className="flex min-w-0 flex-col gap-1 text-caption text-[color:var(--w-muted)]">
      {n.label}
      <input
        className={`${CONTROL} ${QUIET} min-w-0 shrink`}
        value={text}
        placeholder={n.placeholder}
        maxLength={500}
        onChange={(e) => setText(e.target.value)}
        onBlur={submit}
        onKeyDown={(e) => e.key === "Enter" && submit()}
      />
    </label>
  );
}

function DrawNode({ n }: { n: Node }): ReactNode {
  const ctx = useContext(Ctx);
  const on = (h: Handler | undefined, payload: EventPayload = {}) => (h === undefined ? undefined : () => ctx.send(h, payload));
  switch (n.t) {
    case "fragment":
      return <>{kids(n.c)}</>;
    case "text": {
      const style: CSSProperties = n.tone ? { color: TONES[n.tone] } : {};
      const cls = [TEXT_SIZE[n.size ?? "md"], n.muted ? "text-[color:var(--w-muted)]" : "text-[color:var(--w-fg)]", n.bold ? "font-semibold" : "", n.mono ? "font-mono" : "", "tabular-nums min-w-0 truncate", n.cls ?? ""];
      return (
        <span className={cls.join(" ")} style={style}>
          {kids(n.c)}
        </span>
      );
    }
    case "box":
      return (
        <div
          className={`flex min-h-0 min-w-0 ${n.scroll ? "overflow-auto" : ""} ${n.cls ?? ""}`}
          onClick={on(n.onClick)}
          style={{
            flexDirection: n.dir === "row" ? "row" : "column",
            gap: n.gap ?? 8,
            alignItems: n.align ? ALIGN[n.align] : undefined,
            justifyContent: n.justify ? JUSTIFY[n.justify] : undefined,
            flex: n.grow ? "1 1 0%" : undefined,
            flexWrap: n.wrap ? "wrap" : undefined,
            cursor: n.onClick !== undefined ? "pointer" : undefined,
          }}
        >
          {kids(n.c)}
        </div>
      );
    case "grid":
      return (
        <div className={`grid min-h-0 min-w-0 ${n.cls ?? ""}`} style={{ gridTemplateColumns: `repeat(${n.cols}, minmax(0, 1fr))`, gap: n.gap ?? 8 }}>
          {kids(n.c)}
        </div>
      );
    case "metric":
      return <Metric value={n.value} unit={n.unit} label={n.label} sub={n.sub} scale={n.scale ?? "md"} t={n.tone ?? "ok"} />;
    case "ring":
      return (
        <Ring value={n.value} max={n.max} t={n.tone ?? "ok"} className="h-full max-h-28">
          {n.c.length > 0 ? kids(n.c) : null}
        </Ring>
      );
    case "bar":
      return <Bar value={n.value} max={n.max} t={n.tone ?? "ok"} />;
    case "spark":
      return <Spark values={n.values} min={n.min} max={n.max} fill={n.fill} className="min-h-0 flex-1" />;
    case "stat":
      return <Stat label={n.label} value={n.value} unit={n.unit} />;
    case "icon":
      return <Icon name={n.name} />;
    case "image":
      if (n.src.startsWith("source:") && !ctx.sourceImage) return null;
      return <img src={n.src.startsWith("source:") ? ctx.sourceImage!(n.src.slice(7)) : ctx.assetBase + n.src} alt={n.alt ?? ""} draggable={false} className="min-h-0 min-w-0 max-h-full max-w-full" style={{ objectFit: n.fit ?? "contain" }} />;
    case "video":
      return <Video n={n} />;
    case "html":
      return <Markup html={n.html} cls={n.cls} />;
    case "canvas":
      return <Canvas w={n.w} h={n.h} commands={n.commands} />;
    case "button":
      return (
        <button
          type="button"
          disabled={n.disabled}
          onClick={on(n.onClick)}
          className={`${CONTROL} inline-flex items-center justify-center gap-1.5 font-medium ${n.variant === "ghost" ? QUIET : CHOSEN} disabled:opacity-50`}
        >
          {n.icon && <Icon name={n.icon} />}
          {n.label}
        </button>
      );
    case "toggle":
      return (
        <label className="flex min-h-[44px] items-center gap-2 text-sm text-[color:var(--w-fg)]">
          <input type="checkbox" checked={n.checked} onChange={(e) => n.onChange !== undefined && ctx.send(n.onChange, { value: e.target.checked })} className="h-5 w-5 accent-[color:var(--w-accent)]" />
          {n.label}
        </label>
      );
    case "slider":
      return (
        <label className="flex min-w-0 flex-col gap-1 text-caption text-[color:var(--w-muted)]">
          {n.label}
          <input
            type="range"
            data-edge-range
            min={n.min}
            max={n.max}
            step={n.step}
            value={n.value}
            onChange={(e) => n.onChange !== undefined && ctx.send(n.onChange, { value: Number(e.target.value) })}
            className="min-h-[44px] w-full accent-[color:var(--w-accent)]"
          />
        </label>
      );
    case "select":
      return n.style === "segmented" ? (
        <div role="radiogroup" aria-label={n.label} className="flex shrink-0 gap-1">
          {n.options.map((o) => (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={o.value === n.value}
              onClick={on(n.onChange, { value: o.value })}
              className={`${CONTROL} ${o.value === n.value ? CHOSEN : QUIET}`}
            >
              {o.label}
            </button>
          ))}
        </div>
      ) : (
        <label className="flex min-w-0 flex-col gap-1 text-caption text-[color:var(--w-muted)]">
          {n.label}
          <select value={n.value} onChange={(e) => n.onChange !== undefined && ctx.send(n.onChange, { value: e.target.value })} className={`${CONTROL} ${QUIET}`}>
            {n.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      );
    case "input":
      return <Input n={n} />;
  }
}

/** A tree's body, with the context its events and markup need. */
export function ScriptedBody({ kind, body, draw }: { kind: string; body: Child; draw: DrawContext }) {
  // The shell's body box, as a built-in widget's content fills it: a column the tree's `grow` boxes share. The kind names the
  // scope its widget.css applies in (css-scope.ts); the box is a size container (`@container`) and holds `position: absolute`.
  return (
    <Ctx.Provider value={draw}>
      <div data-scripted-kind={kind} className="flex h-full min-h-0 flex-col" style={{ containerType: "size", position: "relative" }}>
        <Draw node={body} />
      </div>
    </Ctx.Provider>
  );
}
