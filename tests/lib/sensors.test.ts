import { describe, expect, it } from "vitest";
import {
  bySuffixOrName,
  findEntry,
  groupByContainer,
  liveText,
  liveValue,
  sensorAt,
  YR_FORECAST_KEY,
} from "@/lib/sensors";

const t = (text: string, name?: string) => ({ text, unit: "", name });

const sensors = {
  "plugins.yr-weather-plugin.brevik-norway.forecast": t("Mon 12, Cloudy"),
  "plugins.yr-weather-plugin.brevik-norway.temp": t("5 °C"),
  "plugins.audio-level-meter.default-audio.audio-level": { value: 0.4, unit: "" },
  "plugins.audio-level-meter.dev-1.audio-level": { value: 0.1, unit: "" },
  "plugins.audio-level-meter.dev-1.device-name": t("Speakers"),
  "plugins.old-meter.dev.x": t("1", "Level"),
};

describe("sensorAt", () => {
  it("reads plain keys", () => {
    expect(sensorAt(sensors, "plugins.yr-weather-plugin.brevik-norway.temp")?.text).toBe("5 °C");
    expect(sensorAt(sensors, "nope")).toBeUndefined();
  });

  it("resolves the yr forecast placeholder to the first location", () => {
    expect(sensorAt(sensors, YR_FORECAST_KEY)?.text).toBe("Mon 12, Cloudy");
    expect(sensorAt({}, YR_FORECAST_KEY)).toBeUndefined();
  });
});

describe("container lookups", () => {
  const P = "plugins.audio-level-meter.";

  it("findEntry finds an entry id in any container", () => {
    expect(findEntry(sensors, P, "device-name")?.key).toBe(`${P}dev-1.device-name`);
    expect(findEntry(sensors, P, "missing")).toBeUndefined();
  });

  it("groupByContainer groups by the segment after the prefix", () => {
    const groups = groupByContainer(sensors, P);
    expect([...groups.keys()]).toEqual(["default-audio", "dev-1"]);
    expect(groups.get("dev-1")).toHaveLength(2);
  });

  it("bySuffixOrName prefers the key suffix, then a legacy display name", () => {
    const groups = groupByContainer(sensors, P);
    expect(bySuffixOrName(groups.get("dev-1")!, "audio-level")?.value).toBe(0.1);
    const old = groupByContainer(sensors, "plugins.old-meter.").get("dev")!;
    expect(bySuffixOrName(old, "audio-level", "Level")?.text).toBe("1");
    expect(bySuffixOrName(old, "audio-level")).toBeUndefined();
  });
});

describe("live values", () => {
  it("treats plugin placeholders as no value", () => {
    expect(liveText(t(" - "))).toBeUndefined();
    expect(liveText(t(" ok "))).toBe("ok");
    expect(liveText(undefined)).toBeUndefined();
    expect(liveValue({ value: 0, unit: "" })).toBeUndefined();
    expect(liveValue({ value: 3, unit: "" })).toBe(3);
  });
});

describe("sensorAt: an old FPS binding on a PC that runs Rust Panel's RTSS plugin", () => {
  const RP = "plugins.RustPanel.RTSS.rtss.";
  const RPF = "plugins.RustPanel.FPS.fps.";
  const IP = "plugins.InfoPanel.RTSS.rtss.";
  const fps = (value: number) => ({ value, unit: "FPS" });

  it("reads the new entry when the bound key is absent", () => {
    const only = { [`${RP}fps`]: fps(144), [`${RP}fps-low-1`]: fps(90), [`${RPF}fps`]: fps(144) };
    expect(sensorAt(only, `${IP}fps`)?.value).toBe(144);
    expect(sensorAt(only, `${IP}1% low fps`)?.value).toBe(90);
    expect(sensorAt(only, "plugins.fps-plugin.fps.fps")?.value).toBe(144);
  });

  it("never replaces a key that is present, a zero included", () => {
    const both = { [`${RP}fps`]: fps(144), [`${IP}fps`]: fps(0) };
    expect(sensorAt(both, `${IP}fps`)?.value).toBe(0);
  });

  it("stands in only while the plugin is absent: one missing key of a running plugin is not replaced", () => {
    const running = { [`${IP}fps`]: fps(60), [`${RP}fps-low-1`]: fps(90) };
    expect(sensorAt(running, `${IP}1% low fps`)).toBeUndefined();
  });

  it("matches the bound key without regard to case", () => {
    expect(sensorAt({ [`${RP}fps-low-1`]: fps(90) }, `${IP}1% Low FPS`.toUpperCase())?.value).toBe(90);
  });

  it("is not read the other way round, and not for a reading Rust Panel dropped", () => {
    expect(sensorAt({ [`${IP}fps`]: fps(60) }, `${RP}fps`)).toBeUndefined();
    expect(sensorAt({ [`${RP}fps`]: fps(144) }, `${IP}benchmark-mode`)).toBeUndefined();
    expect(sensorAt({}, `${IP}fps`)).toBeUndefined();
  });
});

describe("sensorAt: an old audio binding on a PC that runs Rust Panel's AudioMeter plugin", () => {
  const RP = "plugins.RustPanel.AudioMeter.";
  const IP = "plugins.audio-level-meter.";
  const OLD_OUT = "audio-meter-0-0-0-00000000-1a2b3c4d-62a0-43d7-98d5-8b227c5ac3ce";
  const pct = (value: number) => ({ value, unit: "%" });
  const db = (value: number) => ({ value, unit: "dB" });

  it("reads the new plugin's entry for the same thing, dB for dB and % for %", () => {
    const only = { [`${RP}default-output.level`]: pct(70), [`${RP}default-output.peak-db`]: db(-12), [`${RP}out-1a2b3c4d.left`]: pct(40) };
    expect(sensorAt(only, `${IP}default-audio.audio-level`)).toEqual(pct(70));
    expect(sensorAt(only, `${IP}default-audio.peak-level`)).toEqual(db(-12));
    expect(sensorAt(only, `${IP}${OLD_OUT}.left-channel`)).toEqual(pct(40));
  });

  it("never replaces a key that is present, nor a running plugin's missing one", () => {
    const both = { [`${RP}default-output.level`]: pct(70), [`${IP}default-audio.audio-level`]: pct(0) };
    expect(sensorAt(both, `${IP}default-audio.audio-level`)?.value).toBe(0);
    expect(sensorAt(both, `${IP}default-audio.left-channel`)).toBeUndefined();
  });

  it("is not read the other way round, nor for a device the new plugin lacks", () => {
    expect(sensorAt({ [`${IP}default-audio.audio-level`]: pct(5) }, `${RP}default-output.level`)).toBeUndefined();
    expect(sensorAt({ [`${RP}default-output.level`]: pct(70) }, `${IP}${OLD_OUT}.audio-level`)).toBeUndefined();
  });
});
