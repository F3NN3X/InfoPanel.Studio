import { lazy, Suspense } from "react";
import type { ModuleSettings } from "@/modules/types";
import { appIconName, weatherKind, type WeatherKind } from "@/lib/weather-icons";
import { windValue } from "../weather-fx/config";
import { WeatherFx, type WeatherFxOpts } from "../weather-fx/WeatherFx";
import type { Place } from "../recipe/types";
import Forecast from "./Forecast";
import { Widget, shell, fmt, roomy, squareHero, Stat, Num, WeatherGlyph, useIpTag, type ShellProps, type WeatherIconProps } from "../kit";
import { WeatherGlance, WeatherWeek, weekDays } from "./WeatherViews";
import { weatherReading, type PluginProvider } from "./reading";
import { meta } from "./meta";

export { meta };

// the quote layout loads only where a Look or the zone names it, so a screen that does not fetches none of the kit's layout parts
// (a chunk the kiosk would otherwise request with every Weather: tests/e2e/kiosk-budget.spec.ts)
const WeatherQuote = lazy(() => import("./WeatherQuote").then((m) => ({ default: m.WeatherQuote })));

const compass = (deg: number) => ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round((deg % 360) / 45) % 8];
/** The wind's direction beside its speed, blank when the source sent no bearing (the server may not). */
const bearing = (deg: number) => (Number.isFinite(deg) ? ` ${compass(deg)}` : "");

/** The condition's accent (sun amber, rain blue, snow icy, ...), or undefined for an unknown one. */
const conditionTint = (desc: string): string | undefined => {
  const d = desc.toLowerCase();
  if (/thunder|storm/.test(d)) return "rgb(138, 96, 194)";
  if (/snow/.test(d)) return "rgb(148, 196, 236)";
  if (/drizzle/.test(d)) return "rgb(96, 148, 216)";
  if (/rain|shower|shauer|regn/.test(d)) return "rgb(72, 128, 208)";
  if (/fog|mist|haze/.test(d)) return "rgb(150, 152, 164)";
  if (/clear|sunny|sol|sun/.test(d)) return "rgb(248, 176, 58)";
  if (/cloud/.test(d)) return "rgb(128, 148, 180)";
  return undefined;
};

export interface WeatherProps extends ShellProps {
  look?: ModuleSettings;
  /** The place the server fetches (`weather.place.<id>.`); undefined = a zone from before places, which reads the plugin. */
  place?: Place;
  /** The plugin's provider, for a zone with no place: `yr` when available, else the Weather plugin. */
  provider?: PluginProvider;
  /** The plugin's Yr container slug, for a zone with no place. */
  location?: string;
  units?: "C" | "F";
  /** What shows: `full` everything, `now` no forecast, `minimal` temperature + condition only (each flag below overrides it), `forecast` the multi-day forecast (`./Forecast`, the Forecast widget before config v19). */
  view?: "full" | "now" | "forecast" | "minimal" | "glance" | "week";
  /** The icon set: the app's own or Meteocons, with the Meteocons style and whether they animate. */
  iconSet?: WeatherIconProps["set"];
  iconStyle?: WeatherIconProps["style"];
  iconAnimated?: boolean;
  /** The widget stores no icon style of its own (`WeatherGlyphProps.themed`). */
  iconThemed?: boolean;
  /** Take the accent from the current condition (an explicit accent still wins). */
  tint?: boolean;
  /** The wind / humidity / pressure / precipitation stats (default on). */
  showStats?: boolean;
  /** The "feels" part of the condition line (default on). */
  showFeels?: boolean;
  /** The day-forecast strip (default on). */
  showForecast?: boolean;
  /** The animated background (default off), its options and what it shows ("auto" = the live condition). */
  fxOn?: boolean;
  fxOpts?: WeatherFxOpts;
  fxWind?: "auto" | "none" | "left" | "right";
  fxPreview?: "auto" | WeatherKind;
  /** Forecast days shown, 1-7 (default: 5, or 7 in a large zone; in the forecast view as many as fit). */
  days?: number;
}

/** The forecast view, the `quote` layout the zone's Look or Layout pick names (the views of the weather now; glance and week keep theirs), or the standard layout. */
export default function Weather(p: WeatherProps) {
  if (p.view === "forecast") return <Forecast {...p} />;
  if (p.lookLayout === "quote" && p.view !== "glance" && p.view !== "week")
    return (
      <Suspense fallback={null}>
        <WeatherQuote {...p} />
      </Suspense>
    );
  return <Current {...p} />;
}

function Current(p: WeatherProps) {
  const F = p.units === "F";
  const now = new Date();
  const r = weatherReading(p.data, p.place, { provider: p.provider, location: p.location }, now);
  const tag = useIpTag();
  // The InfoPanel conversion's tags: a reading's key, in °C only (InfoPanel shows the plugin's own unit). The server's readings
  // have no plugin keys, so they carry none.
  const at = (s: string, extra?: { unit?: string; decimals?: number }) => tag(r.ipBase && !(F && s.includes("temp")) ? `${r.ipBase}.${s}` : undefined, extra);
  const toUnitOf = (c: number) => (F ? (c * 9) / 5 + 32 : c);
  const { temp, feels } = r;
  const fc = r.days.map((d) => ({ ...d, date: String(d.date).match(/^\w{3}\s+\d{1,2}/)?.[0] ?? String(d.date).split(" ")[0] }));
  const lo = Math.min(...fc.map((f) => f.lo)),
    hi = Math.max(...fc.map((f) => f.hi));
  const icon = appIconName(r.cond);
  const cond = r.cond;
  const icons: WeatherIconProps = { set: p.iconSet, style: p.iconStyle, animated: p.iconAnimated, themed: p.iconThemed };
  const place = r.place;
  const minimal = p.view === "minimal";
  const showStats = p.showStats ?? !minimal;
  const showFeels = p.showFeels ?? !minimal;
  const showForecast = p.showForecast ?? (p.view === undefined || p.view === "full");
  // the fading background wants the wind in m/s; the server sends km/h
  const windMs = r.windUnit === "km/h" ? r.wind / 3.6 : r.wind;
  const fx = p.fxOn && <WeatherFx kind={p.fxPreview && p.fxPreview !== "auto" ? p.fxPreview : cond.kind} night={cond.night} temp={temp} wind={windValue(p.fxWind ?? "auto", windMs, r.windDeg)} opts={p.fxOpts} />;
  const tint = p.tint ? conditionTint(r.desc) : undefined;
  // over the wash, muted and faint text are the card's own text colour at 90% / 85%: 4.5:1 on every condition tint (snow is the brightest)
  const washText = tint ? { "--w-muted": "color-mix(in srgb, var(--w-fg) 90%, transparent)", "--w-faint": "color-mix(in srgb, var(--w-fg) 85%, transparent)" } : null;
  const feelsText = showFeels ? ` · feels ${fmt(toUnitOf(feels), 0)}°` : "";
  const feelsLine = showFeels ? `feels like ${fmt(toUnitOf(feels), 0)}°` : "";
  const windText = `${fmt(r.wind, 1)} ${r.windUnit}${bearing(r.windDeg)}`;
  const precipText = `${fmt(r.rain, 1)} ${r.rainUnit}`;
  // the source's credit (CC BY 4.0) beside the time the readings were taken; the plugin's zone shows the time only, as before
  const rightText = [r.source === "native" ? r.provider : "", r.refreshed].filter(Boolean).join(" · ");
  return (
    <Widget
      {...shell(p)}
      style={washText ? { ...shell(p).style, ...washText } : shell(p).style}
      accent={p.accent ?? tint}
      backdrop={(tint || fx) && (
        <>
          {tint && <div aria-hidden className="pointer-events-none absolute inset-0" style={{ background: `linear-gradient(150deg, color-mix(in srgb, ${tint} 42%, transparent), color-mix(in srgb, ${tint} 12%, transparent))` }} />}
          {fx}
        </>
      )}
      title={p.title ?? (place || "Weather")}
      icon="location_on"
      compact={(box) => ({
        label: place || "Weather",
        value: `${fmt(toUnitOf(temp), 0)}°`,
        sub: `${r.desc}${feelsText}`,
        icon,
        kind: "value",
        // a square-ish 2x2 has the room for the condition beside the temperature
        ...(box.shape === "tile" && squareHero(box.w, box.h) ? { lead: <WeatherGlyph {...cond} {...icons} fill size={40} className="shrink-0 text-[40px] text-[color:var(--w-accent)]" /> } : null),
      })}
      right={rightText && <span className="font-mono text-micro text-[color:var(--w-muted)]">{rightText}</span>}
    >
      {({ size, w, h }) => {
        const shown = Math.max(1, Math.min(7, Math.round(p.days ?? (size === "lg" ? 7 : 5))));
        if (p.view === "glance") return <WeatherGlance cond={cond} temp={`${fmt(toUnitOf(temp), 0)}°`} desc={r.desc} place={place} w={w} h={h} icons={icons} />;
        if (p.view === "week") {
          const days = weekDays(fc.map((f) => ({ date: f.date, cond: weatherKind("", f.cond), hi: f.hi, lo: f.lo })), { cond, temp }, now).slice(0, shown);
          return <WeatherWeek days={days} place={place} w={w} h={h} icons={icons} fmtTemp={(c) => `${fmt(toUnitOf(c), 0)}°`} />;
        }
        // roomy (4x4): the glance view's proportions, and the stats move to a row of their own under the now block
        const big = roomy(w, h) && size !== "xs" && size !== "sm";
        const nowBlock = (
          <div className={`flex min-w-0 items-center ${big ? "gap-5" : "gap-3"}`}>
            <WeatherGlyph {...cond} {...icons} fill size={big ? 96 : undefined} className={`${big ? "text-[96px]" : { xs: "text-3xl", sm: "text-5xl", md: "text-6xl", lg: "text-7xl" }[size]} shrink-0 text-[color:var(--w-accent)]`} />
            <div className="flex min-w-0 flex-col">
              <Num ip={at("temp", { unit: "°", decimals: 0 })} className={`${big ? "text-[88px]" : { xs: "text-2xl", sm: "text-4xl", md: "text-5xl", lg: "text-6xl" }[size]} font-semibold leading-none tracking-tight`}>{fmt(toUnitOf(temp), 0)}°</Num>
              {size !== "xs" && (
                <>
                  <span {...at("weather_desc")} className={`mt-1 truncate ${big ? "text-head" : "text-xs"} text-[color:var(--w-muted)]`}>{r.desc}</span>
                  {feelsLine && <span className={`truncate ${big ? "text-head" : "text-xs"} text-[color:var(--w-muted)] first-letter:uppercase`}>{feelsLine}</span>}
                </>
              )}
            </div>
          </div>
        );
        if (size === "xs" || size === "sm" || (!showStats && !showForecast)) {
          // a portrait card (taller than 1.4 of its width): the reading sits in the top third, not mid-card
          const portrait = w > 0 && h >= 240 && h > w * 1.4;
          return portrait ? <div className="flex h-full flex-col"><div className="flex items-center" style={{ height: Math.round(h / 3) }}>{nowBlock}</div></div> : <div className="flex h-full items-center">{nowBlock}</div>;
        }
        // the forecast cells shed their rows (rain, bar, low) to the height left under the current block and the stats:
        // the temperature (48 / 60px) + description (20) + feels line (16), or the stats grid (one row 38, three rows 128)
        const topH = big ? 96 + 16 + (showStats ? 46 : 0) : Math.max(size === "lg" ? 72 : 60, (size === "lg" ? 60 : 48) + 20 + (feelsLine ? 16 : 0), showStats ? (size === "lg" ? 128 : 38) : 0);
        const budget = h > 0 ? h - topH - 16 : Infinity;
        // a cell is 78px (rule + padding, day, icon, high); the low adds 22, the bar 46, the rain 21.
        // Just short of that, the gaps close up (16 -> 12 above, 6 -> 4 inside) to keep the forecast row.
        const tight = budget < 78 && budget + 8 >= 74;
        const bar = size === "lg" && budget >= 78 + 22 + 46,
          showLo = budget >= 78 + 22,
          showRain = budget >= 78 + 22 + 21 + (bar ? 46 : 0);
        return (
          <div data-part="body" className={`flex h-full flex-col ${tight ? "gap-3" : "gap-4"}`}>
            <div className="flex items-start justify-between gap-4">
              {nowBlock}
              {showStats && !big && <div className="grid shrink-0 grid-cols-2 gap-x-4 gap-y-2">
                <Stat label="Wind" value={windText} />
                <Stat label="Humidity" value={`${fmt(r.humidity)}%`} tag={at("humidity")} />
                {size === "lg" && (
                  <>
                    <Stat label="Gusts" value={`${fmt(r.gust, 1)} ${r.windUnit}`} tag={at("wind_gust")} />
                    <Stat label="Pressure" value={`${fmt(r.pressure)} hPa`} tag={at("pressure")} />
                    <Stat label="Clouds" value={`${fmt(r.clouds)}%`} tag={at("clouds")} />
                    <Stat label={r.snowy ? "Snow" : "Rain"} value={precipText} />
                  </>
                )}
              </div>}
            </div>
            {showStats && big && (
              <div className="flex justify-between gap-x-4">
                <div className="shrink-0"><Stat label="Wind" value={windText} /></div>
                <div className="shrink-0"><Stat label="Humidity" value={`${fmt(r.humidity)}%`} tag={at("humidity")} /></div>
                <div className="shrink-0"><Stat label="Pressure" value={`${fmt(r.pressure)} hPa`} tag={at("pressure")} /></div>
                <div className="shrink-0"><Stat label={r.snowy ? "Snow" : "Rain"} value={precipText} /></div>
              </div>
            )}
            {showForecast && fc.length > 0 && (budget >= 78 || tight) && (
              <div className="mt-auto grid gap-1.5 border-t border-[color:var(--w-track)] pt-3" style={{ gridTemplateColumns: `repeat(${Math.min(fc.length, shown)}, minmax(0,1fr))` }}>
                {fc.slice(0, shown).map((f, i) => (
                  <div key={i} className={`flex flex-col items-center ${tight ? "gap-1" : "gap-1.5"}`} title={[f.cond, Number.isFinite(f.rain) ? `${f.rain} mm` : "", f.wind].filter(Boolean).join(" · ")}>
                    <span className="whitespace-nowrap text-micro text-[color:var(--w-muted)]">{f.date}</span>
                    <WeatherGlyph {...weatherKind("", f.cond)} {...icons} className="text-xl text-[color:var(--w-fg)]" />
                    <span className="text-xs font-semibold tabular-nums">{fmt(toUnitOf(f.hi), 0)}°</span>
                    {bar && (
                      <div className="relative h-10 w-1 rounded-full bg-[color:var(--w-track)]">
                        <div className="absolute inset-x-0 rounded-full" style={{ background: "var(--w-accent)", bottom: `${((f.lo - lo) / (hi - lo || 1)) * 100}%`, top: `${100 - ((f.hi - lo) / (hi - lo || 1)) * 100}%` }} />
                      </div>
                    )}
                    {showLo && <span className="text-micro tabular-nums text-[color:var(--w-muted)]">{fmt(toUnitOf(f.lo), 0)}°</span>}
                    {showRain && f.rain > 0 && <span className="whitespace-nowrap text-micro tabular-nums text-w-accent">{`${f.rain} mm`}</span>}
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      }}
    </Widget>
  );
}
