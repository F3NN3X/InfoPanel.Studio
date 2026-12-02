// The island's rain or snow notice: from the server's weather for the zone's place, or the Yr plugin for a zone without one.
import { describe, expect, it } from "vitest";
import { weatherIsland } from "@/widgets/island/info";
import { fixtureSensors } from "@/widgets/__fixtures__";
import { toFlat } from "@/widgets/shared/data-adapter";

const OSLO = [{ name: "Oslo", lat: 59.91, lon: 10.75 }];
const settings = { places: JSON.stringify(OSLO) };
const at = (precip: string, condition: string) => ({
  "weather.place.n5991e1075.precip": precip,
  "weather.place.n5991e1075.condition": condition,
});

describe("the weather island source", () => {
  it("raises a rain notice when the place's precip rises from zero", () => {
    expect(weatherIsland.derive(at("0 mm", "Cloudy"), at("0.4 mm", "Rain"), settings)).toMatchObject({
      notices: [{ id: "rain", title: "Rain starting", body: "0.4 mm · Oslo" }],
    });
  });

  it("says snow when the place's condition does", () => {
    expect(weatherIsland.derive(at("0 mm", "Cloudy"), at("1.5 mm", "Snow showers"), settings)).toMatchObject({ notices: [{ id: "snow", title: "Snow starting" }] });
  });

  it("stays quiet when it was already raining, when it stops, and with no baseline", () => {
    expect(weatherIsland.derive(at("0.4 mm", "Rain"), at("0.6 mm", "Rain"), settings)).toEqual({});
    expect(weatherIsland.derive(at("0.4 mm", "Rain"), at("0 mm", "Cloudy"), settings)).toEqual({});
    expect(weatherIsland.derive(null, at("0.4 mm", "Rain"), settings)).toEqual({});
  });

  it("keeps the plugin path for a zone with no place", () => {
    const was = toFlat(fixtureSensors());
    const now = { ...was, "plugins.yr-weather-plugin.brevik-norway.rain": "1.2 mm/h" };
    expect(weatherIsland.derive(was, now, {})).toMatchObject({
      notices: [{ id: "rain", title: "Rain starting", body: "1.2 mm/h · Brevik, Norway" }],
    });
  });
});
