// The audio widgets' data layer against each plugin alone: a snapshot of InfoPanel's audio-level-meter (+ volume plugin),
// and one captured from Rust Panel's AudioMeter (tests/fixtures/rust-panel-audiometer.json, generic device names).
import { describe, expect, it } from "vitest";
import { parseSpectrum } from "@/lib/audio/spectrum";
import { autoDevice, deviceOptions, deviceReading } from "@/lib/device-options";
import { audioKey, audioIds, audioIdsIn, flowOf, levelContainerOf, loudestId, nativeId, pickedIds, readDevice, volumeFlowOf, volumePicked } from "@/widgets/shared/audio-data";
import { deviceLevels, levelDevice, spectrumOf } from "@/widgets/shared/audio-device";
import { toFlat } from "@/widgets/shared/data-adapter";
import type { SensorMap } from "@/modules/types";
import rustPanel from "../../fixtures/rust-panel-audiometer.json";

const RP_MAP = rustPanel as unknown as SensorMap;
const RP = toFlat(RP_MAP);
const IP = "plugins.audio-level-meter.";
const GUID_OUT = "1a2b3c4d-62a0-43d7-98d5-8b227c5ac3ce";
const GUID_IN = "9c0d1e2f-62a0-43d7-98d5-8b227c5ac3ce";
const OLD_OUT = `audio-meter-0-0-0-00000000-${GUID_OUT}`;
const OLD_IN = `audio-meter-0-0-1-00000000-${GUID_IN}`;

const sensor = (value: number, unit: string) => ({ value, unit });
const text = (t: string) => ({ text: t, unit: "" });
function oldContainer(id: string, name: string, flow: string, level: number) {
  return {
    [`${IP}${id}.device-name`]: text(name),
    [`${IP}${id}.data-flow`]: text(flow),
    [`${IP}${id}.peak-level`]: sensor(-20, "dB"),
    [`${IP}${id}.rms-level`]: sensor(-26, "dB"),
    [`${IP}${id}.peak-hold`]: sensor(-18, "dB"),
    [`${IP}${id}.left-channel`]: sensor(level, "%"),
    [`${IP}${id}.right-channel`]: sensor(level - 5, "%"),
    [`${IP}${id}.audio-level`]: sensor(level, "%"),
  };
}
const OLD_MAP: SensorMap = {
  ...oldContainer("default-audio", "Speakers (USB Audio Device)", "output", 60),
  ...oldContainer(OLD_OUT, "Speakers (USB Audio Device)", "output", 60),
  ...oldContainer(OLD_IN, "Microphone (USB Audio Device)", "input", 10),
  [`plugins.volume-plugin.default.volume`]: sensor(40, "%"),
  [`plugins.volume-plugin.default.mute`]: text("False"),
  [`plugins.volume-plugin.{0.0.0.00000000}.{${GUID_OUT}}.volume`]: sensor(55, "%"),
  [`plugins.volume-plugin.{0.0.0.00000000}.{${GUID_OUT}}.mute`]: text("True"),
};
const OLD = toFlat(OLD_MAP);

describe("InfoPanel's audio-level-meter alone", () => {
  it("lists its containers, flows and readings", () => {
    expect(audioIds(OLD)).toEqual(["default-audio", OLD_OUT, OLD_IN]);
    expect(audioIdsIn(OLD, "input")).toEqual([OLD_IN]);
    expect(flowOf(OLD, OLD_IN)).toBe("input");
    const one = readDevice(OLD, OLD_OUT);
    expect(one).toMatchObject({ l: 60, r: 55, level: 60, peak: -20, rms: -26, hold: -18, vol: 55, muted: true });
  });

  it("finds the default container and its volume", () => {
    expect(levelDevice(OLD, undefined)).toBe("default-audio");
    expect(readDevice(OLD, "default-audio").vol).toBe(40);
    expect(levelContainerOf(OLD, "default")).toBe("default-audio");
    expect(levelContainerOf(OLD, `{0.0.0.00000000}.{${GUID_OUT}}`)).toBe(OLD_OUT);
  });

  it("autoDevice and the picker list the same", () => {
    expect(deviceOptions("audio", OLD_MAP).map((o) => o.value)).toEqual(["", "default-audio", OLD_OUT, OLD_IN]);
    expect(autoDevice("audio", OLD_MAP)).toBe("default-audio");
    expect(autoDevice("audio", OLD_MAP, "input")).toBe(OLD_IN);
  });
});

describe("Rust Panel's AudioMeter alone", () => {
  it("lists its containers (the plugin's status container is no device)", () => {
    expect(audioIds(RP)).toEqual(["default-output", "out-5e6f7a8b", "out-1a2b3c4d"]);
    expect(flowOf(RP, "out-1a2b3c4d")).toBe("output");
  });

  it("reads dB as dB and % as %", () => {
    const one = readDevice(RP, "default-output");
    expect(one).toMatchObject({ name: "Default device", full: "Speakers (USB Audio Device)", peak: -12.4, rms: -19.8, hold: -10.1 });
    // the meter's % are placed by peak-db (-12.4 dBFS), the channels keep their balance (71 : 64)
    expect(one.l).toBeCloseTo(100 * 10 ** (-12.4 / 20), 6);
    expect(one.r).toBeCloseTo((one.l * 64) / 71, 6);
    expect(one.level).toBeCloseTo(one.l, 6);
    // the dB readings are never what a % reading reads, and the other way round
    expect(audioKey(RP, "default-output", "peak")).toMatch(/\.peak-db$/);
    expect(audioKey(RP, "default-output", "left")).toMatch(/\.left$/);
    expect(RP_MAP[audioKey(RP, "default-output", "peak")].unit).toBe("dB");
    expect(RP_MAP[audioKey(RP, "default-output", "level")].unit).toBe("%");
  });

  it("the default is default-output, and Auto pins it", () => {
    expect(levelDevice(RP, undefined)).toBe("default-output");
    expect(autoDevice("audio", RP_MAP)).toBe("default-output");
  });

  it("lists devices in the picker with the Windows name", () => {
    const options = deviceOptions("audio", RP_MAP);
    expect(options.map((o) => o.value)).toEqual(["", "default-output", "out-5e6f7a8b", "out-1a2b3c4d"]);
    expect(options.find((o) => o.value === "out-5e6f7a8b")).toMatchObject({ label: "Headphones", flow: "output" });
    expect(options.find((o) => o.value === "default-output")?.label).toBe("Default device");
    expect(deviceReading("audio", "default-output", RP_MAP)).toBe("71 %");
  });

  it("picks the loudest device by its level", () => {
    expect(loudestId(RP, ["out-5e6f7a8b", "default-output"])).toBe("default-output");
    expect(deviceLevels(RP)["default-output"]).toBe(71);
  });
});

describe("a device saved against the other plugin", () => {
  it("InfoPanel ids resolve on Rust Panel's data, by GUID prefix", () => {
    expect(nativeId(RP, "default-audio")).toBe("default-output");
    expect(nativeId(RP, OLD_OUT)).toBe("out-1a2b3c4d");
    expect(readDevice(RP, OLD_OUT).level).toBeCloseTo(100 * 10 ** (-30 / 20), 6);
    expect(readDevice(RP, "default-audio").full).toBe("Speakers (USB Audio Device)");
    expect(pickedIds(RP, audioIds(RP), [OLD_OUT, "default-audio"])).toEqual(["out-1a2b3c4d", "default-output"]);
    expect(levelDevice(RP, OLD_OUT)).toBe("out-1a2b3c4d");
  });

  it("Rust Panel ids resolve on InfoPanel's data, and a gone device falls out of the pick", () => {
    expect(nativeId(OLD, "out-1a2b3c4d")).toBe(OLD_OUT);
    expect(pickedIds(OLD, audioIds(OLD), ["in-9c0d1e2f", "default-output"])).toEqual([OLD_IN, "default-audio"]);
    expect(pickedIds(OLD, audioIds(OLD), ["out-5e6f7a8b"])).toEqual([]);
  });

  it("a device name picks too", () => {
    expect(pickedIds(RP, audioIds(RP), ["headphones"])).toEqual(["out-5e6f7a8b"]);
  });

  it("the volume plugin's entries match by the first 8 GUID digits", () => {
    const withVolume = toFlat({ ...RP_MAP, [`plugins.volume-plugin.{0.0.0.00000000}.{${GUID_OUT}}.volume`]: sensor(55, "%"), [`plugins.volume-plugin.{0.0.0.00000000}.{${GUID_OUT}}.mute`]: text("True"), "plugins.volume-plugin.default.volume": sensor(40, "%") });
    expect(readDevice(withVolume, "out-1a2b3c4d")).toMatchObject({ vol: 55, muted: true });
    expect(readDevice(withVolume, "default-output").vol).toBe(40);
    expect(levelContainerOf(withVolume, "default")).toBe("default-output");
    expect(levelContainerOf(withVolume, `{0.0.0.00000000}.{${GUID_OUT}}`)).toBe("out-1a2b3c4d");
    expect(volumeFlowOf(withVolume, `{0.0.0.00000000}.{${GUID_OUT}}`)).toBe("output");
    expect(volumePicked(`{0.0.0.00000000}.{${GUID_OUT}}`, ["out-1a2b3c4d"])).toBe(true);
    expect(volumePicked(`{0.0.0.00000000}.{${GUID_OUT}}`, [OLD_OUT])).toBe(true);
    expect(volumePicked("default", ["default-output"])).toBe(true);
    expect(volumePicked("default", ["default-audio"])).toBe(true);
    expect(volumePicked(`{0.0.0.00000000}.{${GUID_OUT}}`, ["out-5e6f7a8b"])).toBe(false);
  });
});

describe("the spectrum", () => {
  const withBands = (n: number) => toFlat({ ...RP_MAP, "plugins.RustPanel.AudioMeter.default-output.spectrum": text(Array.from({ length: n }, (_, i) => i * (100 / n)).map(Math.round).join(",")) });

  it.each([8, 32, 64])("has as many bands as the plugin sends (%i)", (n) => {
    const bands = spectrumOf(withBands(n), "default-output");
    expect(bands?.length).toBe(n);
    expect(Math.max(...bands!)).toBeLessThanOrEqual(1);
  });

  it("reads the captured 32 bands, and none for a device without a spectrum or one that failed", () => {
    expect(spectrumOf(RP, "default-output")?.length).toBe(32);
    expect(spectrumOf(RP, "out-5e6f7a8b")).toBeNull();
    expect(parseSpectrum("")).toBeNull();
  });

  it("an old id reads the same device's spectrum", () => {
    expect(spectrumOf(RP, "default-audio")?.length).toBe(32);
    expect(spectrumOf(RP, "out-1a2b3c4d")?.length).toBe(32);
  });
});

// InfoPanel's container ids carry the whole GUID, and it matches on all of it, as ever: two endpoints that share their first 8
// digits are two devices.
describe("InfoPanel endpoints that share their first 8 GUID digits", () => {
  const A = "1a2b3c4d-0000-43d7-98d5-8b227c5ac3ce";
  const B = "1a2b3c4d-1111-43d7-98d5-8b227c5ac3ce";
  const idA = `audio-meter-0-0-0-00000000-${A}`;
  const idB = `audio-meter-0-0-1-00000000-${B}`;
  const volume = (g: string, v: number, mute: string) => ({
    [`plugins.volume-plugin.{0.0.0.00000000}.{${g}}.volume`]: sensor(v, "%"),
    [`plugins.volume-plugin.{0.0.0.00000000}.{${g}}.mute`]: text(mute),
  });
  const flat = toFlat({ ...oldContainer(idA, "Speakers", "output", 50), ...oldContainer(idB, "Microphone", "input", 10), ...volume(A, 30, "False"), ...volume(B, 70, "True") });

  it("reads each device's own volume and mute", () => {
    expect(readDevice(flat, idA)).toMatchObject({ vol: 30, muted: false });
    expect(readDevice(flat, idB)).toMatchObject({ vol: 70, muted: true });
  });

  it("finds each device's container and flow from its volume entry", () => {
    expect(levelContainerOf(flat, `{0.0.0.00000000}.{${A}}`)).toBe(idA);
    expect(levelContainerOf(flat, `{0.0.0.00000000}.{${B}}`)).toBe(idB);
    expect(volumeFlowOf(flat, `{0.0.0.00000000}.{${A}}`)).toBe("output");
    expect(volumeFlowOf(flat, `{0.0.0.00000000}.{${B}}`)).toBe("input");
  });

  it("matches the GUID whatever its case in either plugin", () => {
    const upper = toFlat({ ...oldContainer(idA, "Speakers", "output", 50), ...volume(A.toUpperCase(), 30, "False") });
    expect(readDevice(upper, idA)).toMatchObject({ vol: 30, muted: false });
    expect(levelContainerOf(upper, `{0.0.0.00000000}.{${A.toUpperCase()}}`)).toBe(idA);
  });

  it("picks only the picked one", () => {
    expect(volumePicked(`{0.0.0.00000000}.{${A}}`, [idA])).toBe(true);
    expect(volumePicked(`{0.0.0.00000000}.{${B}}`, [idA])).toBe(false);
    // a volume entry of a third device with the same first digits is neither
    expect(levelContainerOf(flat, "{0.0.0.00000000}.{1a2b3c4d-2222-43d7-98d5-8b227c5ac3ce}")).toBeUndefined();
  });
});

describe("Rust Panel containers that collide on the first 8 digits", () => {
  const map: SensorMap = {
    "plugins.RustPanel.AudioMeter.out-1a2b3c4d.device-name": text("Speakers"),
    "plugins.RustPanel.AudioMeter.out-1a2b3c4d-2.device-name": text("Headphones"),
    "plugins.RustPanel.AudioMeter.out-1a2b3c4d-2.level": sensor(12, "%"),
    "plugins.RustPanel.AudioMeter.out-1a2b3c4d.level": sensor(80, "%"),
  };

  it("a saved InfoPanel choice finds the container with its device name when the old plugin's key still names it", () => {
    const both = toFlat({ ...map, [`${IP}${OLD_OUT}.device-name`]: text("Headphones") });
    // Rust Panel's plugin wins the card, the old key only tells the saved device's name
    expect(nativeId(both, OLD_OUT)).toBe("out-1a2b3c4d-2");
    expect(readDevice(both, OLD_OUT).full).toBe("Headphones");
  });

  it("falls back to the first when nothing names the saved device", () => {
    expect(nativeId(toFlat(map), OLD_OUT)).toBe("out-1a2b3c4d");
    expect(nativeId(toFlat(map), "out-1a2b3c4d-2")).toBe("out-1a2b3c4d-2");
  });

  it("resolves once per data object and id", () => {
    const flat = toFlat(map);
    expect(nativeId(flat, OLD_OUT)).toBe(nativeId(flat, OLD_OUT));
  });
});

// Rust Panel's % entries follow its `scale` / `floor_db` settings; the meter reads the dB entries.
describe("levels on Rust Panel's AudioMeter, whatever its scale setting", () => {
  const dev = (peak: number, left: number, right: number, level: number) =>
    toFlat({
      "plugins.RustPanel.AudioMeter.default-output.device-name": text("Speakers"),
      "plugins.RustPanel.AudioMeter.default-output.peak-db": sensor(peak, "dB"),
      "plugins.RustPanel.AudioMeter.default-output.left": sensor(left, "%"),
      "plugins.RustPanel.AudioMeter.default-output.right": sensor(right, "%"),
      "plugins.RustPanel.AudioMeter.default-output.level": sensor(level, "%"),
    });
  // -12 dBFS: 50 % of the way up a -60 dB floor on the dB scale (here 80 %), 90 % on the legacy curve
  const dbScale = dev(-12, 80, 40, 80);
  const legacy = dev(-12, 90, 45, 90);

  it("puts the louder channel where peak-db puts it, and the other in the same ratio", () => {
    for (const flat of [dbScale, legacy]) {
      const one = readDevice(flat, "default-output");
      expect(one.l).toBeCloseTo(100 * 10 ** (-12 / 20), 6);
      expect(one.r).toBeCloseTo(one.l / 2, 6);
      expect(one.level).toBeCloseTo(one.l, 6);
    }
  });

  it("reads the same under both settings", () => {
    expect(readDevice(dbScale, "default-output")).toEqual(readDevice(legacy, "default-output"));
  });

  it("silence is zero, and a channel missing for a tick follows the peak", () => {
    expect(readDevice(dev(-96, 0, 0, 0), "default-output")).toMatchObject({ l: 0, r: 0, level: 0 });
    expect(readDevice(dev(-20, 0, 0, 0), "default-output").l).toBeCloseTo(10, 6);
  });

  it("a peak over 0 dBFS reads full scale, never over 100 %", () => {
    expect(readDevice(dev(3, 90, 45, 90), "default-output")).toMatchObject({ l: 100, r: 50, level: 100 });
  });

  it("InfoPanel's % are read as reported", () => {
    expect(readDevice(OLD, "default-audio")).toMatchObject({ l: 60, r: 55, level: 60 });
  });
});

describe("a spectrum for a device the plugin gave none", () => {
  const spec = (n: number) => Array.from({ length: n }, (_, i) => i).join(",");
  const map: SensorMap = {
    ...RP_MAP,
    "plugins.RustPanel.AudioMeter.default-output.spectrum": text(spec(16)),
  };

  it("borrows the default device's when it is the same device", () => {
    const flat = toFlat(map);
    // out-1a2b3c4d is the default device ("Speakers (USB Audio Device)") in the fixture
    expect(spectrumOf(flat, "out-1a2b3c4d")?.length).toBe(32);
    const without = toFlat(Object.fromEntries(Object.entries(map).filter(([k]) => !k.includes("out-1a2b3c4d.spectrum"))) as SensorMap);
    expect(spectrumOf(without, "out-1a2b3c4d")?.length).toBe(16);
  });

  it("not for another device", () => {
    expect(spectrumOf(toFlat(map), "out-5e6f7a8b")).toBeNull();
  });
});
