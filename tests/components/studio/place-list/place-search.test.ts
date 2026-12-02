import { afterEach, describe, expect, it, vi } from "vitest";
import { addPlace, movePlace, placeList, placeOf, searchPlaces, usesHere, withHere, withProvider, withZone, zoneFor } from "@/components/studio/place-list/place-search";

// Place lists of Weather by place: the search goes to the dashboard server's route only (never the provider), a hit is stored to
// the server's precision, and "Use this PC's location first" puts the picked place first once.

afterEach(() => vi.unstubAllGlobals());

const OSLO = { name: "Oslo", lat: 59.91, lon: 10.75 };
const TOKYO = { name: "Tokyo", lat: 35.68, lon: 139.69 };

describe("place search", () => {
  it("asks the dashboard server's route, and reads its hits", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      calls.push(url);
      return new Response(JSON.stringify([{ name: "Brevik", admin1: "Telemark", country: "Norway", lat: 59.0533, lon: 9.7007 }, { name: 3 }]), { status: 200 });
    });
    expect(await searchPlaces(" Brevik ")).toEqual({ found: [{ name: "Brevik", admin1: "Telemark", country: "Norway", lat: 59.0533, lon: 9.7007 }] });
    expect(calls).toEqual(["/api/weather/places?q=Brevik&lang=en"]);
    expect(await searchPlaces("B")).toEqual({ found: [] });
    expect(calls).toHaveLength(1);
  });

  it("says why there is nothing: the source off, the server's refusal, no answer", async () => {
    vi.stubGlobal("fetch", async () => new Response("weather by place is off", { status: 403, headers: { "X-Weather": "off" } }));
    expect((await searchPlaces("Oslo")).error).toBe("Weather by place is off on this server");
    vi.stubGlobal("fetch", async () => new Response("too many place searches; try again in a minute", { status: 429 }));
    expect((await searchPlaces("Oslo")).error).toBe("too many place searches; try again in a minute");
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("offline");
    });
    expect((await searchPlaces("Oslo")).error).toBe("the dashboard server did not answer");
  });
});

describe("a place list", () => {
  it("stores a hit to a hundredth of a degree, and each spot once, at most twelve", () => {
    expect(placeOf({ name: "Brevik", lat: 59.0533, lon: 9.7007 })).toEqual({ name: "Brevik", lat: 59.05, lon: 9.7 });
    expect(addPlace([OSLO], { ...OSLO, name: "Oslo again" })).toEqual([OSLO]);
    expect(addPlace([OSLO], TOKYO)).toEqual([OSLO, TOKYO]);
    const twelve = Array.from({ length: 12 }, (_, k) => ({ name: `P${k}`, lat: k, lon: k }));
    expect(addPlace(twelve, TOKYO)).toHaveLength(12);
  });

  it("reads a stored list (JSON text) and moves a place", () => {
    expect(placeList(JSON.stringify([OSLO, { name: "bad" }, TOKYO]))).toEqual([OSLO, TOKYO]);
    expect(placeList("not json")).toEqual([]);
    expect(movePlace([OSLO, TOKYO], 1, 0)).toEqual([TOKYO, OSLO]);
    expect(movePlace([OSLO, TOKYO], 1, 2)).toEqual([OSLO, TOKYO]);
  });

  it("puts this PC's place first once, and takes it away again", () => {
    const here = withHere([OSLO, TOKYO], { name: "Brevik", lat: 59.0533, lon: 9.7007 });
    expect(here).toEqual([{ name: "Brevik", lat: 59.05, lon: 9.7, here: true }, OSLO, TOKYO]);
    expect(usesHere(here)).toBe(true);
    expect(withHere(here, TOKYO)[0]).toEqual({ ...TOKYO, here: true });
    expect(withHere(here, TOKYO)).toHaveLength(3);
    expect(withHere(here, undefined)).toEqual([OSLO, TOKYO]);
    expect(usesHere([OSLO])).toBe(false);
  });
});

describe("a place's weather source", () => {
  it("is stored only when it is not Open-Meteo, so an older list is unchanged", () => {
    const met = withProvider([OSLO, TOKYO], 1, "met-norway");
    expect(met).toEqual([OSLO, { ...TOKYO, provider: "met-norway" }]);
    expect(withProvider(met, 1, "open-meteo")).toEqual([OSLO, TOKYO]);
    expect(withProvider([OSLO], 0, "open-meteo")).toEqual([OSLO]);
  });

  it("keeps the zone its search hit had, and none when it had none", () => {
    expect(placeOf({ name: "Oslo", lat: 59.9139, lon: 10.7522, timezone: "Europe/Oslo" })).toEqual({ ...OSLO, timezone: "Europe/Oslo" });
    expect(placeOf({ name: "Oslo", lat: 59.9139, lon: 10.7522 })).toEqual(OSLO);
  });

  it("finds the zone of a place stored without one from its search hit, and adds it where it has none", async () => {
    vi.stubGlobal("fetch", async () =>
      new Response(JSON.stringify([{ name: "Oslo", admin1: "", country: "Norway", lat: 59.9127, lon: 10.7461, timezone: "Europe/Oslo" }, { name: "Oslo", lat: 36.5, lon: -90.2, timezone: "America/Chicago" }]), { status: 200 }),
    );
    expect(await zoneFor(OSLO)).toBe("Europe/Oslo");
    expect(await zoneFor({ name: "Oslo", lat: 10, lon: 10 })).toBeUndefined();
    expect(withZone([OSLO, TOKYO], 59.91, 10.75, "Europe/Oslo")).toEqual([{ ...OSLO, timezone: "Europe/Oslo" }, TOKYO]);
    expect(withZone([{ ...OSLO, timezone: "Europe/Stockholm" }], 59.91, 10.75, "Europe/Oslo")[0].timezone).toBe("Europe/Stockholm");
  });

  it("survives the stored text", () => {
    expect(placeList(JSON.stringify([{ ...OSLO, provider: "met-norway" }]))).toEqual([{ ...OSLO, provider: "met-norway" }]);
  });
});
