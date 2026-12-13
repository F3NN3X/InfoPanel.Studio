import { Fragment, type CSSProperties } from "react";
import { Num, Ring, RingStack, TONES, hue, fmt, seriesColour, useSkin, type SkinContext } from "../kit";
import { lineSize, rowCount, rowPx, sizeOf, TEXT_MIN, type Accent, type Card, type CardRow } from "./card-model";

/** The three accents follow the theme's: the first is the accent itself, the others turn its hue, or are the Look's series 2 and 3 where it sets them. */
const ACCENT: Record<Accent, string> = { 1: TONES.ok, 2: hue(55), 3: hue(-70) };
const accentOf = (sk: Pick<SkinContext, "series">, a: Accent): string => (a === 1 ? ACCENT[1] : seriesColour(sk, a, ACCENT[a]));

/** The inner ring's colour by temperature: yellow, then the warn and crit tones. */
const heatOf = (c: number): string => (c >= 80 ? TONES.crit : c >= 60 ? TONES.warn : "var(--w-accent)");

const caption = (color: string, px: number): CSSProperties => ({ color, fontSize: px, fontWeight: 700, letterSpacing: "0.05em", lineHeight: 1.1 });
const quiet = (px: number): CSSProperties => ({ color: "var(--w-muted)", fontSize: px, lineHeight: 1.1 });

/** The label with the temperature big under it, and optionally a small line. */
function Lines({ label, accent, temp, small, end, u, low }: { label: string; accent: Accent; temp?: string; small?: string; end: boolean; u: number; low: boolean }) {
  const z = sizeOf(u);
  const sk = useSkin();
  return (
    // one short grid row: the label, the temperature and the small line side by side, not over each other
    <div className={`flex min-w-0 whitespace-nowrap ${low ? "items-baseline" : "flex-col justify-center"}`} style={{ textAlign: end ? "right" : "left", ...(low ? { gap: z.gap } : null) }}>
      <span style={caption(accentOf(sk, accent), z.cap)}>{label}</span>
      {temp && <Num style={{ fontSize: z.big, lineHeight: 1.05 }}>{temp}</Num>}
      {small && <span style={quiet(z.small)}>{small}</span>}
    </div>
  );
}

/** A thin bar that fills to `pct` in the card's accent. */
function Thin({ pct, color }: { pct: number; color: string }) {
  return (
    <div className="h-0.5 w-full overflow-hidden rounded-full bg-[color:var(--w-track)]">
      <div className="h-full w-full origin-left rounded-full transition-transform duration-500" style={{ background: color, transform: `scaleX(${Math.min(1, Math.max(0, pct / 100))})` }} />
    </div>
  );
}

function Rows({ rows, color, u }: { rows: CardRow[]; color: string; u: number }) {
  const z = sizeOf(u);
  return (
    <div className="flex min-w-0 flex-1 flex-col justify-center" style={{ gap: Math.max(2, u * 0.03), maxWidth: u * 5 }}>
      {rows.map((r) => (
        <div key={r.label} className="flex w-full min-w-0 flex-col whitespace-nowrap" style={{ gap: 1 }}>
          <div className="flex w-full items-baseline justify-between" style={{ gap: z.gap, fontSize: rowPx(u), lineHeight: 1.1 }}>
            <span style={{ color: "var(--w-muted)" }}>{r.label}</span>
            <Num weight={600}>{r.text}</Num>
          </div>
          <Thin pct={r.pct} color={color} />
        </div>
      ))}
    </div>
  );
}

/** One drawn item of the bar. `end` puts the ring at the slot's outer right end, with the text to its left. */
export function CardView({ card, u, end, low = false }: { card: Card; u: number; end: boolean; low?: boolean }) {
  const z = sizeOf(u);
  const color = accentOf(useSkin(), card.accent);
  switch (card.kind) {
    case "ring":
      return (
        <div className="flex min-w-0 items-center" style={{ gap: z.gap, flexDirection: end ? "row-reverse" : "row" }}>
          <div className="shrink-0" style={{ width: z.ring, height: z.ring }}>
            <Ring value={card.load} color={color} className="h-full w-full" ipKey={card.loadKey}>
              <Num style={{ fontSize: Math.max(TEXT_MIN, z.ring * 0.3) }}>{fmt(card.load, 0)}</Num>
            </Ring>
          </div>
          <Lines label={card.label} accent={card.accent} temp={card.temp} small={card.power} end={end} u={u} low={low} />
        </div>
      );
    case "dual": {
      const rows = card.rows.slice(0, rowCount(u, card.rows.length));
      return (
        <div className="flex w-full min-w-0 items-center" style={{ gap: z.gap * 1.5 }}>
          <div className="flex min-w-0 shrink-0 items-center" style={{ gap: z.gap }}>
            <div className="shrink-0" style={{ width: z.ring, height: z.ring }}>
              <RingStack rings={[{ v: card.load, color, ipKey: card.loadKey }, { v: card.heat, color: heatOf(card.heat) }]} className="h-full w-full">
                <Num style={{ fontSize: Math.max(TEXT_MIN, z.ring * 0.26) }}>{fmt(card.load, 0)}</Num>
              </RingStack>
            </div>
            <Lines label={card.label} accent={card.accent} temp={card.temp} end={false} u={u} low={low} />
          </div>
          {rows.length > 0 && <Rows rows={rows} color={color} u={u} />}
        </div>
      );
    }
    case "stat": {
      const one = (label: string, value: string, c: string, idle = false) => (
        <div className={`flex min-w-0 whitespace-nowrap ${low ? "items-baseline" : "flex-col items-center"}`} style={{ opacity: idle ? 0.4 : 1, ...(low ? { gap: z.gap } : null) }}>
          <span style={caption(c, z.cap)}>{label}</span>
          <Num style={{ fontSize: z.stat, lineHeight: 1.05 }}>{value}</Num>
        </div>
      );
      return (
        <div className="flex min-w-0 items-center" style={{ gap: z.gap * 2 }}>
          {one(card.label, card.value, color, card.idle)}
          {card.low && one("1% low", card.low, "var(--w-muted)")}
        </div>
      );
    }
    case "line": {
      const px = lineSize(u);
      return (
        <span className="flex min-w-0 items-baseline whitespace-nowrap" style={{ gap: px * 0.4, fontSize: px }}>
          <span style={{ color, fontWeight: 700 }}>{card.label}</span>
          {card.values.map((v, i) => (
            <Fragment key={i}>
              {i > 0 && <span aria-hidden style={{ color: "var(--w-faint)" }}>·</span>}
              <Num weight={600}>{v}</Num>
            </Fragment>
          ))}
        </span>
      );
    }
  }
}
