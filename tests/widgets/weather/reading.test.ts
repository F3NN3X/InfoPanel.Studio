// Weather's reading: the server's weather by place when a zone names one, the InfoPanel plugin's keys otherwise. Pure.
import { describe, expect, it } from "vitest";
import { dayLabel, weatherReading } from "@/widgets/weather/reading";
import type { Place } from "@/widgets/recipe/types";
import { fixtureSensors } from "@/widgets/__fixtures__";
import { toFlat } from "@/widgets/shared/data-adapter";

const OSLO: Place = { name: "Oslo", lat: 59.91, lon: 10.75, timezone: "Europe/Oslo" };
const P = "weather.place.n5991e1075.";
const NOW = new Date("2026-10-12T22:30:00Z");

/** A server reading, as the sensor store holds it. */
const at = (key: string, value: number, unit = "") => [`${P}${key}`, { value, unit }] as const;
const txt = (key: string, text: string) => [`${P}${key}`, { text, unit: "" }] as const;

const NATIVE = Object.fromEntries([
  at("temp", 7.4, "°C"),
  at("feels", 6.1, "°C"),
  at("humidity", 81, "%"),
  at("wind", 12.6, "km/h"),
  at("wind_deg", 222, "°"),
  at("gust", 25.2, "km/h"),
  at("pressure", 1014, "hPa"),
  at("clouds", 75, "%"),
  at("precip", 0.4, "mm"),
  at("is_day", 0),
  txt("condition", "Light rain"),
  txt("provider", "Open-Meteo"),
  txt("status", "ok"),
  at("age", 3, "min"),
  at("updated", 1_794_214_800),
  at("daily.0.high", 8.1, "°C"),
  at("daily.0.low", 4.2, "°C"),
  txt("daily.0.condition", "Rain"),
  at("daily.0.precip", 4.5, "mm"),
  at("daily.1.high", 9.3, "°C"),
  at("daily.1.low", 5.1, "°C"),
  txt("daily.1.condition", "Cloudy"),
  at("daily.1.precip", 0.2, "mm"),
]);

describe("weatherReading: a zone that names a place reads the server", () => {
  const r = weatherReading(toFlat(NATIVE), OSLO, {}, NOW);

  it("has the place's name and readings, in the server's own units", () => {
    expect(r.source).toBe("native");
    expect(r.place).toBe("Oslo");
    expect(r.temp).toBe(7.4);
    expect(r.feels).toBe(6.1);
    expect(r.wind).toBe(12.6);
    expect(r.windUnit).toBe("km/h");
    expect(r.windDeg).toBe(222);
    expect(r.gust).toBe(25.2);
    expect(r.pressure).toBe(1014);
    expect(r.clouds).toBe(75);
    expect(r.rain).toBe(0.4);
    expect(r.rainUnit).toBe("mm");
  });

  it("takes the night from the server's is_day and the provider from its reading", () => {
    expect(r.cond).toMatchObject({ kind: "rain", night: true });
    expect(r.provider).toBe("Open-Meteo");
    expect(r.snowy).toBe(false);
  });

  it("has the day rows the server sent, dated in the place's own calendar", () => {
    expect(r.days.map((d) => [d.date, d.cond, d.hi, d.lo, d.rain])).toEqual([
      ["Tue 13 Oct", "Rain", 8.1, 4.2, 4.5],
      ["Wed 14 Oct", "Cloudy", 9.3, 5.1, 0.2],
    ]);
    // the server sends no daily wind
    expect(r.days[0].wind).toBe("");
  });

  it("keeps the status, age and the time it was taken", () => {
    expect(r.status).toBe("ok");
    expect(r.age).toBe(3);
    expect(r.refreshed).toMatch(/^\d{2}:\d{2}$/);
    expect(r.ipBase).toBeUndefined();
  });

  it("never reads the plugin beside a place, even when both report", () => {
    const both = { ...fixtureSensors(), ...NATIVE };
    const r2 = weatherReading(toFlat(both), OSLO, { provider: "yr" }, NOW);
    expect(r2.source).toBe("native");
    expect(r2.temp).toBe(7.4);
    expect(r2.place).toBe("Oslo");
  });

  it("marks snow from the condition", () => {
    const snow = { ...NATIVE, [`${P}condition`]: { text: "Snow showers", unit: "" } };
    expect(weatherReading(toFlat(snow), OSLO, {}, NOW).snowy).toBe(true);
  });
});

describe("weatherReading: a zone with no place keeps the plugin", () => {
  const r = weatherReading(toFlat(fixtureSensors()), undefined, {});

  it("reads the Yr plugin's readings and units", () => {
    expect(r.source).toBe("plugin");
    expect(r.place).toBe("Brevik, Norway");
    expect(r.temp).toBe(4.7);
    expect(r.wind).toBeCloseTo(1.2, 5);
    expect(r.windUnit).toBe("m/s");
    expect(r.rainUnit).toBe("mm/h");
    expect(r.provider).toBe("Yr");
    expect(r.ipBase).toBe("plugins.yr-weather-plugin.brevik-norway");
  });

  it("reads the plugin's forecast rows", () => {
    expect(r.days[0]).toMatchObject({ date: "Tue 13 Oct", cond: "Moderate Rain", hi: 8, lo: 4, wind: "3.1 m/s S" });
  });

  it("does not read the server's place without one named", () => {
    expect(weatherReading(toFlat(NATIVE), undefined, {}).source).toBe("plugin");
  });
});

describe("dayLabel", () => {
  it("names the days from the place's own calendar, across midnight", () => {
    // 22:30 UTC is already the 13th in Oslo (CEST)
    expect(dayLabel(NOW, "Europe/Oslo", 0)).toBe("Tue 13 Oct");
    expect(dayLabel(NOW, "Europe/Oslo", 1)).toBe("Wed 14 Oct");
    expect(dayLabel(NOW, "UTC", 0)).toBe("Mon 12 Oct");
  });

  it("falls back to this computer's calendar for an unknown zone", () => {
    expect(dayLabel(new Date(2026, 9, 12, 23, 0), "Not/AZone", 0)).toBe("Mon 12 Oct");
  });
});

