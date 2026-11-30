// A scripted widget's placement: mounts it in the shared guest (host.ts), sends it the readings its manifest's `reads` cover and
// the shell's box, and draws the tree that comes back with the kit (render.tsx), inside the kit's own shell.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Empty, shell, Widget, type ShellProps } from "../kit";
import { scriptedHost, type Shown } from "./host";
import type { ActRequest, Box, CommandRequest, Connections, Offers, Request, Sources } from "./protocol";
import { type DrawContext, ScriptedBody } from "./render";

export interface ScriptedOwnProps {
  /** The widget kind: the package id. */
  kind: string;
  /** The kind's `widget.js`: its guest starts with the kind's first placement and is shared by the rest. */
  source: string;
  /** The kind's `view.css`, scoped to its boxes. */
  css?: string;
  /** Where the package's files are served, ending in `/`. */
  assetBase?: string;
  /** The image route for `source:` pictures on the placement's connection (PackageWidget, when the package may load them). */
  sourceImage?: (path: string) => string;
  /** The relay for a `video` node's `stream:` or `media:` source (PackageWidget, when the package may play it). */
  relay?: (src: string) => string | undefined;
  /** The package's `title` and icon, until the widget names its own. */
  name: string;
  icon?: string;
  /** The sensor key prefixes the manifest's `reads` declare: nothing else reaches the guest. */
  reads: readonly string[];
  settings: Record<string, string | number | boolean | string[]>;
  /** What the package's `data` routes last answered through its connection (PackageWidget polls them). */
  sources?: Sources;
  /** Every connection's name and sources, when the placement has several. */
  connections?: Connections;
  /** Runs the actions the widget's code asked for (`widget.act`) through the server. */
  onAct?: (acts: ActRequest[]) => void;
  /** Sends a command to the package's connector (`widget.command`): its answer, or a rejection with why. */
  onCommand?: (name: string, args: unknown) => Promise<unknown>;
  /** The options the widget offered for its dynamic settings (`widget.offer`). */
  onOffers?: (offers: Offers) => void;
}

export type ScriptedWidgetProps = ShellProps & ScriptedOwnProps;

const LOADING: Shown = { state: "loading" };

function useShown(id: string | null): Shown {
  return useSyncExternalStore(
    (l) => (id ? scriptedHost.subscribe(id, l) : () => {}),
    () => (id ? scriptedHost.shown(id) : LOADING),
    () => LOADING,
  );
}

/** Reports the box the shell gives its content (when it draws content: a compact readout draws none). */
function BoxReport({ box, onBox }: { box: Box; onBox: (b: Box) => void }) {
  useEffect(() => onBox(box), [box.size, box.w, box.h, box.zoom]);
  return null;
}

export default function ScriptedWidget(p: ScriptedWidgetProps) {
  const [id, setId] = useState<string | null>(null);
  const [box, setBox] = useState<Box | undefined>(undefined);
  const settingsKey = JSON.stringify(p.settings);
  useEffect(() => {
    scriptedHost.load(p.kind, { source: p.source, css: p.css, assetBase: p.assetBase });
    const placement = scriptedHost.mount(p.kind, p.settings);
    setId(placement);
    return () => scriptedHost.unmount(placement);
    // a placement is remounted when its kind changes; settings changes go with the next update
  }, [p.kind, p.source]);
  useEffect(() => {
    if (id) scriptedHost.update(id, {}, undefined, JSON.parse(settingsKey));
  }, [id, settingsKey]);
  const data = useMemo(() => {
    const out: Record<string, string> = {};
    const d = p.data ?? {};
    for (const key in d) {
      if (!p.reads.some((r) => key.startsWith(r))) continue;
      const v = d[key];
      out[key] = typeof v === "string" ? v : v.value;
    }
    return out;
  }, [p.data, p.reads]);
  // The readings go to the guest whether or not the shell draws content: in a small box it shows the tree's compact readout.
  useEffect(() => {
    if (id) scriptedHost.update(id, data, box);
  }, [id, data, box]);
  useEffect(() => {
    if (id && p.sources) scriptedHost.sources(id, p.sources, p.connections);
  }, [id, p.sources, p.connections]);
  const { onAct, onCommand, onOffers } = p;
  // Always listening once mounted: a placement with nowhere to send a command still answers it, with why.
  useEffect(() => {
    if (!id) return;
    return scriptedHost.onAct(id, (requests: Request[]) => {
      const acts = requests.filter((r): r is ActRequest => "action" in r);
      if (acts.length && onAct) onAct(acts);
      for (const c of requests.filter((r): r is CommandRequest => "command" in r)) {
        const answer = (payload: { data?: unknown; error?: string }) => c.reply && scriptedHost.event(id, c.reply, payload);
        if (!onCommand) {
          answer({ error: "this widget has no connector to send commands to" });
          continue;
        }
        onCommand(c.command, c.args).then(
          (data) => answer({ data }),
          (e: unknown) => answer({ error: String((e as Error)?.message ?? e) }),
        );
      }
    });
  }, [id, onAct, onCommand]);
  useEffect(() => (id && onOffers ? scriptedHost.onOffers(id, onOffers) : undefined), [id, onOffers]);
  const shown = useShown(id);
  const title = shown.state === "tree" ? (shown.tree.title ?? p.name) : p.name;
  const c = shown.state === "tree" ? shown.tree.compact : undefined;
  const compact = c && { label: c.label, value: c.value, unit: c.unit, sub: c.sub, t: c.tone, hist: c.hist, min: c.min, max: c.max };
  const draw = useMemo<DrawContext>(
    () => ({ send: (handler, payload) => id && scriptedHost.event(id, handler, payload), scope: `${id ?? "sw"}`, assetBase: p.assetBase ?? "/", sourceImage: p.sourceImage, relay: p.relay }),
    [id, p.assetBase, p.sourceImage, p.relay],
  );
  const onBox = useCallback((b: Box) => setBox((old) => (old && old.size === b.size && old.w === b.w && old.h === b.h && old.zoom === b.zoom ? old : b)), []);
  return (
    <>
      {shown.state === "tree" && <i hidden data-scripted-ready />}
      <Widget {...shell(p)} title={p.title ?? title} icon={p.icon ?? "dashboard"} compact={compact}>
        {({ size, w, h, zoom }) => (
          <>
            {/* the content's px, and the shell's zoom: the guest's ctx.zoom, and ctx.screenW / screenH from them */}
            <BoxReport box={{ size, w, h, zoom: Math.round(zoom * 1000) / 1000 }} onBox={onBox} />
            {shown.state === "tree" ? (
              <ScriptedBody kind={p.kind} body={shown.tree.body} draw={draw} />
            ) : shown.state === "fault" ? (
              <Empty icon="error" label="This widget stopped" hint={shown.message} />
            ) : null}
          </>
        )}
      </Widget>
    </>
  );
}
