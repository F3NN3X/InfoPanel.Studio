import { useId, useLayoutEffect, useRef, useState } from "react";
import { CARD_SCOPE, VectorGaugeSvg } from "@/components/infopanel/VectorGaugeSvg";
import { STARTERS } from "@/lib/infopanel/gauges/presets";
import { fraction, normalizeGauge, type VectorGauge } from "@/lib/infopanel/gauges/vector";
import { Widget, shell, lowStrip, get, num, Metric, Ring, useSkin, type ShellProps } from "./kit";
import { meta } from "./meta/CustomGauge";

export { meta };

export interface CustomGaugeProps extends ShellProps {
  /** The data key to bind. */
  sensor?: string;
  label?: string;
  gauge?: VectorGauge;
}

/** The spec a new Custom gauge starts from. */
export const DEFAULT_GAUGE_SPEC: VectorGauge = normalizeGauge(STARTERS.find((s) => s.name === "Theme ring with value")!.gauge);

/** The default spec as the inspector stores it: a gauge whose setting reads back as this is one the user left as it was. */
const DEFAULT_GAUGE_JSON = JSON.stringify(DEFAULT_GAUGE_SPEC);

/** A stored `gauge` setting (JSON text) as a spec; the default spec for blank or bad JSON. */
export function parseGaugeSetting(raw: unknown): VectorGauge {
  if (typeof raw !== "string" || !raw) return DEFAULT_GAUGE_SPEC;
  try {
    return normalizeGauge(JSON.parse(raw));
  } catch {
    return DEFAULT_GAUGE_SPEC;
  }
}

/** The label line under a gauge in a tall body, px (11px text and its gap), until it is measured. */
const LABEL_H = 22;

/**
 * The room the label line takes under the gauge: measured, since a roomy box scales the type up (`Widget`'s type scale) and the line
 * grows with it; before the first measure, `LABEL_H`.
 */
function useLabelRoom(named: boolean) {
  const ref = useRef<HTMLSpanElement>(null);
  const [room, setRoom] = useState(LABEL_H);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!named || !el) return;
    const gap = Number.parseFloat(getComputedStyle(el).marginTop) || 0;
    setRoom(Math.ceil(el.getBoundingClientRect().height + gap));
  });
  return [ref, named ? room : 0] as const;
}

/** The smallest a gauge's text is drawn, px (the 10 px floor Widget QA reads as tiny). */
const TEXT_FLOOR = 10;

/** The spec with its value, title and tick-label text grown so each draws at `TEXT_FLOOR` px at scale `k`; the same spec where none is smaller. */
export function withTextFloor(gauge: VectorGauge, k: number): VectorGauge {
  if (!(k > 0) || k >= 1) return gauge;
  // half a px over: the svg is sized to whole px, so its scale is a little under `k`
  const min = Math.ceil((TEXT_FLOOR + 0.5) / k);
  const grow = <T extends { size: number }>(t: T): T => (t.size < min ? { ...t, size: min } : t);
  const labels = gauge.ticks?.labels;
  return {
    ...gauge,
    ...(gauge.text ? { text: grow(gauge.text) } : {}),
    ...(gauge.title ? { title: grow(gauge.title) } : {}),
    ...(gauge.ticks && labels ? { ticks: { ...gauge.ticks, labels: grow(labels) } } : {}),
  };
}

/** The spec's shape scaled to fit a `w` × `h` body (before it is measured: its own size, clipped); a `label` takes a line under it from 160px tall. */
export function FittedVectorGauge({ gauge, p, id, width, height, label }: { gauge: VectorGauge; p: number; id: string; width: number; height: number; label?: string }) {
  const named = !!label && height >= 160;
  const [labelRef, labelRoom] = useLabelRoom(named);
  const room = height - labelRoom;
  const k = width > 0 && height > 0 ? Math.min(width / gauge.width, room / gauge.height) : 1;
  // under a pack Look the text takes the card's face; under Classic the system's, as the InfoPanel export draws it
  const font = useSkin().packLook ? "inherit" : undefined;
  const drawn = withTextFloor(gauge, k);
  return (
    <div data-part="body" className="flex h-full w-full flex-col items-center justify-center overflow-hidden">
      <VectorGaugeSvg gauge={drawn} p={p} id={id} width={Math.floor(gauge.width * k)} height={Math.floor(gauge.height * k)} font={font} style={CARD_SCOPE} />
      {named && <span ref={labelRef} className="mt-1.5 max-w-full shrink-0 truncate px-4 text-center text-micro text-[color:var(--w-muted)]">{label}</span>}
    </div>
  );
}

/**
 * The default gauge (the theme ring) under a Look that draws its rings as hexagons (`ring-style: hex`): the Look's own ring, in the
 * ok, warn and crit tones at the default's marks, with the reading as the Look's readout in its centre. A gauge the user designed
 * keeps its design under every Look.
 */
function LookRing({ g, v, width, height, label }: { g: VectorGauge; v: number; width: number; height: number; label?: string }) {
  const { min = 0, max = 100, unit = "", decimals = 0 } = g.scale ?? {};
  const named = !!label && height >= 160;
  const [labelRef, labelRoom] = useLabelRoom(named);
  const side = Math.max(0, Math.min(width, height - labelRoom - 8));
  const known = Number.isFinite(v);
  const t = !known ? "ok" : g.fill.crit !== undefined && v >= g.fill.crit ? "crit" : g.fill.warn !== undefined && v >= g.fill.warn ? "warn" : "ok";
  return (
    <div data-part="body" className="flex h-full w-full flex-col items-center justify-center overflow-hidden">
      <div style={{ width: side, height: side }}>
        <Ring value={known ? Math.min(max, Math.max(min, v)) - min : 0} max={max - min} t={t} className="h-full w-full">
          {/* the reading with one decimal at least, so the Look's smaller decimals show */}
          <Metric value={known ? v : "–"} unit={(known && unit.trim()) || undefined} d={Math.max(1, decimals ?? 0)} px={Math.max(11, Math.round(side * 0.2))} t={t} align="center" />
        </Ring>
      </div>
      {named && <span ref={labelRef} className="mt-1.5 max-w-full shrink-0 truncate px-4 text-center text-micro text-[color:var(--w-muted)]">{label}</span>}
    </div>
  );
}

/** The gauge's body: the Look's ring for the default gauge where the Look draws hexagons (`LookRing`), else the spec as designed. */
function GaugeBody({ g, v, id, width, height, label }: { g: VectorGauge; v: number; id: string; width: number; height: number; label?: string }) {
  const sk = useSkin();
  if (sk.ringShape === "hex" && (g === DEFAULT_GAUGE_SPEC || JSON.stringify(g) === DEFAULT_GAUGE_JSON)) return <LookRing g={g} v={v} width={width} height={height} label={label} />;
  const frac = fraction(Number.isFinite(v) ? v : null, g.scale?.min ?? 0, g.scale?.max ?? 100);
  return <FittedVectorGauge gauge={g} p={frac} id={id} width={width} height={height} label={label} />;
}

export default function CustomGauge(p: CustomGaugeProps) {
  const id = useId();
  const g = p.gauge ?? DEFAULT_GAUGE_SPEC;
  const v = num(get(p.data, p.sensor ?? ""));
  const label = p.label ?? p.title ?? String(p.sensor ?? "").split(".").pop()!.replace(/[_-]+/g, " ");
  return (
    <Widget {...shell(p)} title={label} icon="gauge" namesItself>
      {({ w, h, outerH }) =>
        lowStrip(outerH) ? (
          // one short grid row: the gauge as tall as the row, its name beside it (a tui title has no line to sit on here)
          <div data-part="body" className="flex h-full min-w-0 items-center gap-2">
            <div className="h-full shrink-0" style={{ width: h }}>
              <GaugeBody g={g} v={v} id={id} width={h} height={h} />
            </div>
            <span className="min-w-0 truncate text-[length:max(10px,var(--text-micro,10px))] text-[color:var(--w-muted)]">{label}</span>
          </div>
        ) : (
          <GaugeBody g={g} v={v} id={id} width={w} height={h} label={label} />
        )
      }
    </Widget>
  );
}
