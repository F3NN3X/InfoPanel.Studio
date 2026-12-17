// Hourly Weather's reading of the server's weather by place (`weather.place.<id>.`, `sidegrid-server weather.rs`): the place a
// `places` setting holds, and the hours the server sent for it. Pure.
import { get, num } from "../core/data";
import type { Data } from "../core/types";
import { firstPlace, placePrefix } from "../recipe/weather";
import type { Place } from "../recipe/types";

export { firstPlace };

/** One forecast hour; the temperature in °C as the server sends it. */
export interface Hour {
  /** Local time at the place, `HH:00`. */
  time: string;
  temp: number;
  /** The words for the weather code ("Light rain"), for the icon and the tooltip. */
  condition: string;
  /** Chance of rain, 0-100; NaN when the provider sent none. */
  rain: number;
  night: boolean;
}

/** The hours the server holds for `place`, at most `count`, up to the first one missing a temperature. */
export function hoursOf(data: Data | undefined, place: Place, count: number): Hour[] {
  const p = placePrefix(place);
  const out: Hour[] = [];
  for (let n = 0; n < count; n++) {
    const temp = num(get(data, `${p}hourly.${n}.temp`));
    if (!Number.isFinite(temp)) break;
    out.push({
      time: get(data, `${p}hourly.${n}.time`),
      temp,
      condition: get(data, `${p}hourly.${n}.condition`),
      rain: num(get(data, `${p}hourly.${n}.precip`)),
      night: get(data, `${p}hourly.${n}.is_day`) === "0",
    });
  }
  return out;
}
