// What Weather draws, from the source a zone uses: the dashboard server's weather by place (`weather.place.<id>.`, sidegrid-server
// weather.rs) once the zone names a place, else the InfoPanel Yr/OpenWeatherMap plugin's keys a zone saved before places existed.
// One shape for both, so the views do not know which source answered. The plugin's path stays for old zones and is what the frozen
// v8 renders were made of; a zone with a place never reads the plugin, even when both report.
import { get, num, rows } from "../core/data";
import type { Data } from "../core/types";
import { weatherKind, type WeatherCondition } from "@/lib/weather-icons";
import { placePrefix } from "../recipe/weather";
import type { Place } from "../recipe/types";

/** Which readings a zone shows. */
export type WeatherSource = "native" | "plugin";

/** One forecast row: the plugin's own date text, or one worked out from the place's calendar for the server's `daily.<n>`. */
export interface WeatherDay {
  /** "Tue 13 Oct". */
  date: string;
  cond: string;
  hi: number;
  lo: number;
  /** Rain in mm (native, the day's sum) or the plugin's mm figure; NaN when the source sent none. */
  rain: number;
  /** The plugin's wind text ("3.1 m/s S"); empty from the server, which sends no daily wind. */
  wind: string;
}

export interface WeatherReading {
  source: WeatherSource;
  /** The place's name (the plugin's `name`, or the one searched for). */
  place: string;
  /** The provider's name, for the credit (native: the server's `provider` reading). */
  provider: string;
  /** The InfoPanel tag base (`useIpTag`) a converted zone reads; undefined from the server, which has no plugin keys. */
  ipBase?: string;
  temp: number;
  /** NaN when the source has none (MET Norway sends no apparent temperature). */
  feels: number;
  humidity: number;
  wind: number;
  /** The unit the wind figures are in: m/s from the plugin, km/h from the server. */
  windUnit: "m/s" | "km/h";
  windDeg: number;
  gust: number;
  pressure: number;
  clouds: number;
  /** The precipitation the stat shows: rain, or snow where that is what falls (the plugin had both). */
  rain: number;
  /** The unit the precipitation figure is in: an hourly rate from the plugin, an amount from the server. */
  rainUnit: "mm/h" | "mm";
  /** The precipitation stat reads Snow rather than Rain. */
  snowy: boolean;
  desc: string;
  cond: WeatherCondition;
  /** "HH:MM" the readings were taken, or "" when the source says nothing. */
  refreshed: string;
  days: WeatherDay[];
  /** The server's place status (`ok`, `stale`, `error`, `waiting`), undefined from the plugin. */
  status?: string;
  /** The server's age of the readings, minutes. */
  age?: number;
}

/** The plugin's provider key: `yr` (the container a zone named, else the first) or `owm` (the Weather plugin's own). */
export type PluginProvider = "yr" | "owm";

/** The first Yr container with a temperature, as the widget has always found it. */
function yrLocations(d: Data | undefined): string[] {
  return [...new Set(Object.keys(d || {}).map((k) => k.match(/^plugins\.yr-weather-plugin\.([^.]+)\.temp$/)?.[1]).filter((x): x is string => !!x))];
}

/** A date `offset` days from `now` in the place's own calendar ("Tue 13 Oct"), the format `weekDays` and the forecast cells read. */
export function dayLabel(now: Date, timezone: string | undefined, offset: number): string {
  let y = now.getFullYear(),
    m = now.getMonth() + 1,
    d = now.getDate();
  if (timezone) {
    try {
      const [ly, lm, ld] = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" })
        .format(now)
        .split("-")
        .map(Number);
      if (ly && lm && ld) [y, m, d] = [ly, lm, ld];
    } catch {
      // an unknown zone falls back to this computer's calendar
    }
  }
  const at = new Date(Date.UTC(y, m - 1, d + offset));
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("weekday")} ${part("day")} ${part("month")}`;
}

/** "HH:MM" at `seconds` since the epoch, in the place's zone when it has one. */
function clock(seconds: number, timezone: string | undefined): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  try {
    return new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(seconds * 1000));
  } catch {
    return "";
  }
}

/** The plugin's readings, as the widget has drawn them since v7. */
function fromPlugin(d: Data | undefined, provider: PluginProvider | undefined, location: string | undefined): WeatherReading {
  const yr = yrLocations(d);
  const prov = provider ?? (yr.length ? "yr" : "owm");
  const base = prov === "yr" ? `plugins.yr-weather-plugin.${location ?? yr[0]}` : "plugins.weather-plugin.weather";
  const k = (s: string) => get(d, `${base}.${s}`);
  const snow = num(k("snow"));
  const days = rows(k("forecast")).map(([date, cond, range, rain, wind]) => {
    const [hi, lo] = String(range).split("/").map(num);
    return { date: String(date ?? ""), cond: String(cond ?? ""), hi, lo, rain: num(rain), wind: String(wind ?? "") };
  });
  return {
    source: "plugin",
    place: k("name") ? String(k("name")) : "",
    provider: prov === "yr" ? "Yr" : "OpenWeatherMap",
    ipBase: base,
    temp: num(k("temp")),
    feels: num(k("feels_like")),
    humidity: num(k("humidity")),
    wind: num(k("wind_speed")),
    windUnit: "m/s",
    windDeg: num(k("wind_deg")),
    gust: num(k("wind_gust")),
    pressure: num(k("pressure")),
    clouds: num(k("clouds")),
    rain: snow > 0 ? snow : num(k("rain")),
    rainUnit: "mm/h",
    snowy: snow > 0,
    desc: String(k("weather_desc") ?? ""),
    cond: weatherKind(k("weather_icon"), k("weather_desc")),
    refreshed: String(k("last_refreshed") ?? "").slice(11),
    days,
  };
}

/** The server's weather by place (`weather.place.<id>.<field>`). */
function fromPlace(d: Data | undefined, place: Place, now: Date): WeatherReading {
  const prefix = placePrefix(place);
  const field = (k: string) => get(d, prefix + k);
  const v = (k: string) => num(get(d, prefix + k));
  const desc = String(field("condition") ?? "");
  const status = String(field("status") ?? "");
  const isDay = String(field("is_day") ?? "") !== "0";
  const days: WeatherDay[] = [];
  for (let n = 0; n < 7; n++) {
    const hi = v(`daily.${n}.high`);
    if (!Number.isFinite(hi)) break;
    days.push({
      date: dayLabel(now, place.timezone, n),
      cond: String(field(`daily.${n}.condition`) ?? desc),
      hi,
      lo: v(`daily.${n}.low`),
      rain: v(`daily.${n}.precip`),
      wind: "",
    });
  }
  return {
    source: "native",
    place: place.name,
    provider: String(field("provider") ?? ""),
    temp: v("temp"),
    feels: v("feels"),
    humidity: v("humidity"),
    wind: v("wind"),
    windUnit: "km/h",
    windDeg: v("wind_deg"),
    gust: v("gust"),
    pressure: v("pressure"),
    clouds: v("clouds"),
    rain: v("precip"),
    rainUnit: "mm",
    snowy: /snow|sleet/.test(desc.toLowerCase()),
    desc,
    cond: weatherKind("", desc, !isDay),
    refreshed: clock(v("updated"), place.timezone),
    days,
    status: status || undefined,
    age: v("age"),
  };
}

/** A zone's readings: the server's when it names a place, else the plugin's. `now` is the forecast days' first date. */
export function weatherReading(d: Data | undefined, place: Place | undefined, legacy: { provider?: PluginProvider; location?: string }, now = new Date()): WeatherReading {
  return place ? fromPlace(d, place, now) : fromPlugin(d, legacy.provider, legacy.location);
}
