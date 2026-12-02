// Weather's `quote` layout (look.json `layouts`, src/widgets/layouts.ts): the kit's ticket. The weather now as a solid "quote" slab with
// its side notches (the place, NOW, the condition and the feels-like line, the temperature large), the humidity and the cloud cover on
// tick rulers, then the coming days one per ruled row (the day, the condition, the high in the numbers' colour and the low). The
// readings are the standard layout's, from the place the zone names or the plugin it used before; nothing is made up.
import { appIconName, weatherKind } from "@/lib/weather-icons";
import { Widget, shell, fmt, Part, WeatherGlyph, useIpTag } from "../kit";
import { QuoteSlab, RulerRow } from "../shared/layout-kit";
import { SectionLabel } from "../shared/layout-parts";
import { weatherReading } from "./reading";
import type { WeatherProps } from "./Weather";

const clamp = (lo: number, v: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function WeatherQuote(p: WeatherProps) {
  const F = p.units === "F";
  const tag = useIpTag();
  const r = weatherReading(p.data, p.place, { provider: p.provider, location: p.location });
  const deg = (c: number) => `${fmt(F ? (c * 9) / 5 + 32 : c, 0)}°`;
  const place = r.place || "Weather";
  const desc = r.desc;
  const fc = r.days.map((d) => ({ date: String(d.date).match(/^\w{3}\s+\d{1,2}/)?.[0] ?? String(d.date).split(" ")[0], cond: d.cond, hi: d.hi, lo: d.lo }));
  const lines = [desc, ...(p.showFeels === false ? [] : [`Feels like ${deg(r.feels)}`])].filter(Boolean);
  const rightText = [r.source === "native" ? r.provider : "", r.refreshed].filter(Boolean).join(" · ");
  return (
    <Widget
      {...shell(p)}
      title={p.title ?? place}
      icon="location_on"
      compact={{ label: place, value: deg(r.temp), sub: desc, icon: appIconName(r.cond), kind: "value" }}
      right={rightText && <span data-part="mono" className="text-micro text-[color:var(--w-muted)]">{rightText}</span>}
    >
      {({ w, h }) => {
        const px = clamp(22, Math.min(w / 7, h * 0.16), 48);
        const rulers = p.showStats !== false && h >= 200;
        const slabH = px + 52;
        const left = h - slabH - (rulers ? 86 : 0) - 28;
        const days = p.showForecast === false ? 0 : Math.max(0, Math.min(fc.length, Math.floor(left / 24), p.days ?? 7));
        return (
          <div data-layout="quote" className="flex h-full min-h-0 min-w-0 flex-col gap-3">
            <QuoteSlab icon={appIconName(r.cond)} title={place} tag="Now" lines={lines} value={deg(r.temp)} px={px} ip={tag(r.ipBase && !F ? `${r.ipBase}.temp` : undefined, { unit: "°", decimals: 0 })} />
            {rulers && (
              <div className="grid min-w-0 grid-cols-2 gap-4">
                <RulerRow label="Humidity" value={`${fmt(r.humidity)}%`} pct={r.humidity} />
                <RulerRow label="Clouds" value={`${fmt(r.clouds)}%`} pct={r.clouds} />
              </div>
            )}
            {days > 0 && (
              <div className="flex min-h-0 min-w-0 flex-col gap-1">
                <SectionLabel right={<span data-part="num">{`${String(days).padStart(2, "0")} / ${String(fc.length).padStart(2, "0")}`}</span>}>Forecast</SectionLabel>
                <ol className="flex min-h-0 flex-col overflow-hidden">
                  {fc.slice(0, days).map((f) => (
                    <Part as="li" kind="row" key={f.date} className="grid h-6 min-w-0 grid-cols-[3.5rem_auto_minmax(0,1fr)_auto_auto] items-center gap-x-2 text-caption leading-none">
                      <span data-part="mono" className="truncate text-micro uppercase text-[color:var(--w-muted)]">{f.date}</span>
                      <WeatherGlyph {...weatherKind("", f.cond)} className="text-base text-[color:var(--w-accent)]" />
                      <span className="truncate text-[color:var(--w-fg)]">{f.cond}</span>
                      <span data-part="num" className="tabular-nums">{deg(f.hi)}</span>
                      <span className="w-8 text-right tabular-nums text-[color:var(--w-muted)]">{deg(f.lo)}</span>
                    </Part>
                  ))}
                </ol>
              </div>
            )}
          </div>
        );
      }}
    </Widget>
  );
}
