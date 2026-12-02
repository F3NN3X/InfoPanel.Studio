// The audio widgets on each backend's own plugin: Rust Panel runs its AudioMeter, InfoPanel runs the audio-level-meter
// (`lib/audio-sources.ts`). A snapshot holds one of them and the widgets draw it in full, including a device saved
// against the other plugin.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { modules } from "@/modules";
import type { ModuleSettings, SensorMap } from "@/modules/types";
import rustPanel from "../../fixtures/rust-panel-audiometer.json";

const RUST_ONLY = rustPanel as unknown as SensorMap;
const IP = "plugins.audio-level-meter.";
const n = (value: number, unit: string) => ({ value, unit });
const t = (text: string) => ({ text, unit: "" });
const OLD_OUT = "audio-meter-0-0-0-00000000-1a2b3c4d-62a0-43d7-98d5-8b227c5ac3ce";
const INFOPANEL_ONLY: SensorMap = {
  [`${IP}default-audio.device-name`]: t("Speakers (USB Audio Device)"),
  [`${IP}default-audio.data-flow`]: t("output"),
  [`${IP}default-audio.peak-level`]: n(-12.4, "dB"),
  [`${IP}default-audio.left-channel`]: n(71, "%"),
  [`${IP}default-audio.right-channel`]: n(64, "%"),
  [`${IP}default-audio.audio-level`]: n(71, "%"),
  [`${IP}${OLD_OUT}.device-name`]: t("Speakers (USB Audio Device)"),
  [`${IP}${OLD_OUT}.data-flow`]: t("output"),
  [`${IP}${OLD_OUT}.peak-level`]: n(-30, "dB"),
  [`${IP}${OLD_OUT}.left-channel`]: n(33, "%"),
  [`${IP}${OLD_OUT}.right-channel`]: n(30, "%"),
  [`${IP}${OLD_OUT}.audio-level`]: n(33, "%"),
};

const draw = (id: string, sensors: SensorMap, settings: ModuleSettings = {}) => {
  const node = modules.find((m) => m.id === id)!.render(sensors, settings);
  return node === null ? "" : renderToStaticMarkup(node as never);
};
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe.each([
  ["Rust Panel's AudioMeter", RUST_ONLY],
  ["InfoPanel's audio-level-meter", INFOPANEL_ONLY],
])("the audio widgets on %s alone", (_name, sensors) => {
  it("Audio Meter draws the default device's levels", () => {
    const out = text(draw("AudioMeter", sensors));
    expect(out).toContain("-12.4");
    expect(out).not.toMatch(/No audio|No device/i);
  });

  it("Visualizer draws the device and its peak in dB", () => {
    const out = text(draw("Visualizer", sensors));
    expect(out).toContain("-12.4 dB");
  });

  it("Meter Bridge draws the default device's strip", () => {
    expect(text(draw("MeterBridge", sensors, { includeDefault: true }))).toContain("Default device");
  });
});

describe("a device saved against the other plugin", () => {
  it("Audio Meter pinned to InfoPanel's container shows that device on Rust Panel", () => {
    const out = text(draw("AudioMeter", RUST_ONLY, { device: OLD_OUT }));
    expect(out).toContain("Speakers -30.0 dB");
    expect(out).toContain("Level 33.0 %");
  });

  it("Audio Meter pinned to Rust Panel's container shows that device on InfoPanel", () => {
    const out = text(draw("AudioMeter", INFOPANEL_ONLY, { device: "out-1a2b3c4d" }));
    expect(out).toContain("Speakers -30.0 dB");
    expect(out).toContain("Level 33.0 %");
  });
});
