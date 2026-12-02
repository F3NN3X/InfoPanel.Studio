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
    expect(one).toMatchObject({ name: "Default device", full: "Speakers (USB Audio Device)", peak: -12.4, rms: -19.8, hold: -10.1, l: 71, r: 64, level: 71 });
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
    expect(readDevice(RP, OLD_OUT).level).toBe(33);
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
