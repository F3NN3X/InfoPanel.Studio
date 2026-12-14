import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ON_ART } from "@/looks/contract";
import { makeSurfacePalette, type ModernStyle } from "@/looks/materials";
import type { ModuleSettings } from "@/modules/types";
import { Widget, shell, has, Img, Chip, MediaProgress, roomy, scaleX, type MediaProgressMode, type ShellProps } from "../kit";
import type { VizLook, VizStyle } from "../core/viz/types";
import { widgetImage } from "../shared/data-adapter";
import { tintedCardVars, useArtTint } from "./art-tint";
import { AUDIO, levelDevice, useLevelDevice } from "../shared/audio-device";
import { audioIdsIn, pickedIds, type FlowFilter } from "../shared/audio-data";
import { useFastSensors } from "@/hooks/useSensors";
import { meta } from "./meta";
import { heldFor, trackOf, type Arrival, type Track, type TrackSource } from "./track";

export { meta, trackOf, type Track };

export { levelDevice };

function Eq({ on }: { on: boolean }) {
  return (
    <span className="flex h-3 items-end gap-0.5">
      {[0, 1, 2, 3].map((i) => (
        <span key={i} className={`w-0.75 rounded-full bg-[var(--w-accent)] ${on ? "animate-pulse" : ""}`} style={{ height: on ? `${[60, 100, 45, 80][i]}%` : "25%", animationDelay: `${i * 0.18}s`, animationDuration: `${0.6 + i * 0.15}s` }} />
      ))}
    </span>
  );
}
// Vinyl: grooved record with the cover as the centre label, spins while playing
function Vinyl({ art, playing, className = "" }: { art?: string; playing: boolean; className?: string }) {
  return (
    <div className={`relative aspect-square shrink-0 ${className}`}>
      <div className={`absolute inset-0 rounded-full ${playing ? "animate-spin" : ""}`} style={{ animationDuration: "3.2s", background: "repeating-radial-gradient(circle at 50% 50%, #0b0b0d 0 1.5px, #1a1a1e 1.5px 3px)", boxShadow: "0 10px 30px -8px rgba(0,0,0,.8), inset 0 0 0 1px rgba(255,255,255,.06)" }}>
        <div className="absolute inset-0 rounded-full" style={{ background: "conic-gradient(from 30deg, transparent 0 20%, rgba(255,255,255,.08) 25%, transparent 32% 70%, rgba(255,255,255,.06) 75%, transparent 82%)" }} />
        <div className="absolute inset-[31%] overflow-hidden rounded-full ring-2 ring-black/60" data-theme-ok="the vinyl's label ring">
          <Img src={art} icon="album" className="h-full w-full" />
        </div>
        <div className="absolute left-1/2 top-1/2 h-[5%] w-[5%] -translate-x-1/2 -translate-y-1/2 rounded-full bg-w-hub" />
      </div>
      <div data-theme-ok="the tonearm" className="absolute -right-[4%] top-[2%] h-[62%] w-[3%] origin-top rounded-full bg-gradient-to-b from-zinc-300 to-zinc-500 transition-transform duration-700" style={{ transform: `rotate(${playing ? 24 : 8}deg)` }} />
    </div>
  );
}

// The surfaces the cover-art tint recolours (the app's fixed-palette materials; theme takes no tint).
const TINTABLE: readonly string[] = ["glass", "matte-light", "matte-dark"];
export interface NowPlayingProps extends ShellProps {
  look?: ModuleSettings;
  source?: TrackSource;
  showArt?: boolean;
  /** Stored as `playerLayout` (the standard `layout` keeps its meaning). */
  layout?: "card" | "vinyl" | "backdrop" | "wave";
  progress?: "bar" | "wave" | "visualizer";
  vizMode?: VizStyle;
  /** audio-level-meter containers the visualiser draws the loudest of; unset = the loudest live device */
  vizDevices?: string[];
  /** Outputs or inputs only; default both. */
  vizFlow?: FlowFilter;
  vizRamp?: string;
  /** thin progress under the visualiser, default true */
  showTimeline?: boolean;
  /** elapsed / remaining times, default true */
  showTimes?: boolean;
  /** the progress row (bar, wave or visualiser), default true */
  showProgress?: boolean;
  /** tint the surface and accent from the cover art, default false */
  tint?: boolean;
  /** blurred, darkened cover art behind the content, default false */
  artBackground?: boolean;
  /** the visualiser's look: colours, shape, motion and dynamics (`vizRamp` is its colour 1) */
  vizLook?: Partial<VizLook>;
  /** Web Audio capture devices, one live row each in place of the sensor row */
  captureDevices?: string[];
}

/** The cover beside the text in the card layout: the box's height, at most 40% of its width (a small zone keeps 56px); the large layout's takes up to half. */
const artPx = (size: string, w: number, h: number): number => (size === "sm" ? 56 : Math.max(56, Math.min(h, w * 0.4)));

export default function NowPlaying(p: NowPlayingProps) {
  const d = p.data;
  const [, tick] = useState(0);
  // the position counts on from when this page received it, by its own clock (read afresh on every render, so a pause's wait
  // is never counted): the server's clock is never compared with it
  const arrival = useRef<Arrival | undefined>(undefined);
  const held = heldFor(arrival.current, d, Date.now());
  arrival.current = held.arrival;
  const m = trackOf(d, p.source, held.since);
  // Windows reports the position when it changes, so while it plays the widget redraws each second to move it on itself
  const ticking = m.native === true && m.playing;
  useEffect(() => {
    if (!ticking) return;
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [ticking]);
  const pct = m.progress > 1 ? m.progress : m.progress * 100;
  const cover = widgetImage(m.art);
  const art = p.showArt !== false;
  const showProgress = p.showProgress !== false;
  const viz = showProgress && p.progress === "visualizer";
  useFastSensors(viz ? AUDIO : null);
  const device = useLevelDevice(d, "", p.names, pickedIds(d, audioIdsIn(d, p.vizFlow ?? "all"), p.vizDevices));
  const vizLook = { ...p.vizLook, color1: p.vizRamp };
  const media = (mode: MediaProgressMode, h = "", barClassName?: string) =>
    showProgress && (
      <MediaProgress
        mode={mode}
        pct={pct}
        data={d}
        device={device}
        vizMode={p.vizMode}
        vizLook={vizLook}
        playing={m.playing}
        captureDevices={p.captureDevices}
        className={h}
        barClassName={barClassName}
      />
    );
  const miniViz = (h: string) => media("visualizer", h);
  // cover-art tint: the legacy materials rebuilt from the art's palette, its vibrant fill as the accent
  const artTint = useArtTint(cover, p.tint === true);
  const surfaceName = String(p.look?.surface ?? p.surface ?? "glass");
  const palette = artTint && TINTABLE.includes(surfaceName) ? makeSurfacePalette(surfaceName as ModernStyle, artTint) : null;
  const sh = shell(p);
  // over the dimmed cover art the text takes the on-art ink (docs/theming.md), whatever the card under it
  const onArt = p.artBackground === true && !!cover;
  const tinted: CSSProperties | undefined = palette ? { ...sh.style, ...tintedCardVars(surfaceName, p.look, palette) } : sh.style;
  const style: CSSProperties | undefined = onArt ? { ...tinted, ...ON_ART } : tinted;
  // the art is scaled past its box to hide the blur's soft edge; its own clip keeps that bleed out of the card's scroll area
  const backdrop =
    p.artBackground && cover ? (
      <div aria-hidden data-qa-bleed className="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className="absolute inset-0"
          style={{ backgroundImage: `url(${cover})`, backgroundSize: "cover", backgroundPosition: "center", filter: "blur(var(--wp-art-blur, 28px)) brightness(0.4) saturate(1.25)", transform: "scale(1.15)" }}
        />
      </div>
    ) : undefined;
  const showTimes = p.showTimes !== false;
  // called as functions (not components) so the canvas keeps its state between renders
  const times = (cls: string) =>
    showTimes &&
    has(m.elapsed) && (
      <div className={`flex justify-between font-mono text-micro ${cls}`}>
        <span>{m.elapsed}</span>
        <span>-{m.remaining}</span>
      </div>
    );
  const vizBlock = (h: string) => (
    <div className="flex min-w-0 flex-col gap-1">
      {miniViz(h)}
      {p.showTimeline !== false && (
        <div className={`h-px w-full bg-w-track`}>
          <div className={`h-full w-full transition-transform duration-500 bg-w-muted`} style={scaleX(pct)} />
        </div>
      )}
      {times("text-w-muted")}
    </div>
  );
  const waveBlock = (h: string) =>
    !showProgress ? null : viz ? (
      vizBlock(h)
    ) : (
      <div className="flex flex-col gap-1">
        {media("wave")}
        {times("text-w-muted")}
      </div>
    );
  return (
    <Widget
      {...sh}
      accent={palette ? palette.fill : sh.accent}
      style={style}
      backdrop={backdrop}
      title={p.title ?? "Now playing"}
      icon="music_note"
      studio={{ label: m.app, live: m.playing, value: m.track || "—", sub: m.artist, img: art ? cover : undefined, kind: "text", progress: showProgress ? { a: showTimes ? m.elapsed : undefined, b: showTimes ? m.remaining : undefined, pct } : undefined, viz: viz ? miniViz : undefined }}
      compact={(box) =>
        // a 2x1 tile would draw the cover as a huge backdrop under the text: lay out tile, title, artist and time instead
        box.shape === "tile" && box.w >= 200 ? undefined : { label: m.app, value: m.track || "—", sub: m.artist, kind: "text", pct: showProgress ? pct : undefined, img: art ? cover : undefined, icon: "music_note", viz: viz ? miniViz : undefined }
      }
      right={
        <Chip>
          <span className="text-micro">{m.playing ? "▶" : "❚❚"}</span>
          {m.app}
        </Chip>
      }
    >
      {({ size, w, h, outerW, outerH }) => {
        // The title takes two lines before it is cut short.
        const text = (big: string) => (
          <div className="flex min-w-0 flex-col">
            <span className={`${big} line-clamp-2 break-words font-semibold leading-tight`}>{m.track || "—"}</span>
            <span className={`truncate text-xs text-w-muted`}>
              {has(m.artist) ? m.artist : ""}
              {size === "lg" && has(m.album) ? ` · ${m.album}` : ""}
            </span>
          </div>
        );
        const progress = !showProgress ? null : viz ? (
          vizBlock(size === "lg" ? "h-12" : size === "md" ? "h-9" : "h-6")
        ) : (
          <div className="flex flex-col gap-1">
            {media(p.progress === "wave" ? "wave" : "bar")}
            {times("text-[color:var(--w-faint)]")}
          </div>
        );
        const lay = p.layout ?? "card";
        if (lay === "backdrop" && size !== "xs")
          return (
            <div className="absolute -inset-5 overflow-hidden" style={ON_ART}>
              <Img src={cover} icon="album" className="absolute inset-0 h-full w-full scale-125 opacity-70 blur-2xl [[data-lite-motion]_&]:blur-none" />
              <div className="absolute inset-0" style={{ background: "linear-gradient(160deg, color-mix(in oklab, var(--w-accent) 35%, transparent), rgba(0,0,0,.55) 55%, rgba(0,0,0,.8))" }} />
              <div className="relative flex h-full items-end gap-4 p-5">
                <Img src={cover} icon="album" className={`aspect-square shrink-0 rounded-xl shadow-2xl ${size === "lg" ? "h-[62%]" : "h-[58%]"}`} />
                <div className="flex min-w-0 flex-1 flex-col gap-2.5 pb-1">
                  <div className="flex items-center gap-2">
                    <Eq on={m.playing} />
                    <span className="text-micro uppercase tracking-[0.1em] text-w-muted">{m.app}</span>
                  </div>
                  {text(size === "lg" ? "text-2xl" : "text-base")}
                  {waveBlock(size === "lg" ? "h-12" : "h-9")}
                </div>
              </div>
            </div>
          );
        if (lay === "vinyl" && size !== "xs")
          return (
            <div className="flex h-full items-center gap-4">
              <Vinyl art={cover} playing={m.playing} className="h-full max-h-full" />
              <div className="flex min-w-0 flex-1 flex-col gap-2.5">
                {text(size === "lg" ? "text-2xl" : size === "md" ? "text-lg" : "text-sm")}
                {size !== "sm" && waveBlock(size === "lg" ? "h-12" : "h-9")}
              </div>
            </div>
          );
        if (lay === "wave" && size !== "xs")
          return (
            <div className="flex h-full flex-col justify-between gap-3">
              <div className="flex items-center gap-3">
                {art && <Img src={cover} icon="album" className={`aspect-square shrink-0 rounded-lg ${size === "sm" ? "h-11" : "h-14"}`} />}
                <div className="min-w-0 flex-1">{text(size === "lg" ? "text-xl" : "text-base")}</div>
                <Eq on={m.playing} />
              </div>
              {waveBlock(size === "lg" ? "h-12" : "h-9")}
            </div>
          );
        if (size === "xs")
          return (
            <div className="flex h-full min-w-0 flex-col justify-center gap-1.5">
              <div className="flex min-w-0 items-center gap-3">
                {art && <Img src={cover} icon="album" className="aspect-square h-11 shrink-0 rounded-lg" />}
                <div className="flex min-w-0 flex-col">
                  {text("text-sm")}
                  {showTimes && has(m.elapsed) && <span className="truncate font-mono text-micro text-[color:var(--w-faint)]">{`${m.elapsed} / ${m.remaining}`}</span>}
                </div>
              </div>
              {media(viz ? "visualizer" : "bar", "h-4")}
            </div>
          );
        // 4x4: the cover is the hero, then title, artist and progress under it
        if (roomy(outerW, outerH) && art)
          return (
            <div className="flex h-full min-h-0 flex-col items-center gap-4">
              <Img src={cover} icon="album" className="aspect-square shrink-0 rounded-xl shadow-2xl" style={{ height: Math.min(w, h * 0.64) }} />
              <div className="flex w-full min-w-0 flex-1 flex-col justify-end gap-3">
                {text("text-stat")}
                {progress}
              </div>
            </div>
          );
        if (size === "lg" && art)
          return (
            <div className="flex h-full gap-5">
              <Img src={cover} icon="album" className="aspect-square shrink-0 self-end rounded-xl" style={{ height: Math.min(h, w * 0.5) }} />
              <div className="flex min-w-0 flex-1 flex-col justify-end gap-3">
                {text("text-2xl")}
                {progress}
              </div>
            </div>
          );
        return (
          <div data-part="body" className="flex h-full items-center gap-3">
            {art && <Img src={cover} icon="album" className="aspect-square shrink-0 rounded-lg" style={{ height: artPx(size, w, h) }} />}
            <div className="flex min-w-0 flex-1 flex-col gap-2.5">
              {text(size === "md" ? "text-lg" : "text-sm")}
              {progress}
            </div>
          </div>
        );
      }}
    </Widget>
  );
}
