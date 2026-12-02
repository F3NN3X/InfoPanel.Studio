import { describe, expect, it } from "vitest";
import { AUDIO_SOURCES, audioSourceOf, audioStandInKey, guid8Of, isAudioKey, newContainer, resolveContainer, type AudioRole } from "@/lib/audio-sources";
import fixture from "../fixtures/rust-panel-audiometer.json";

const RP = "plugins.RustPanel.AudioMeter.";
const IP = "plugins.audio-level-meter.";
const GUID = "1a2b3c4d-62a0-43d7-98d5-8b227c5ac3ce";
const OLD_OUT = `audio-meter-0-0-0-00000000-${GUID}`;
const OLD_IN = `audio-meter-0-0-1-00000000-9c0d1e2f-62a0-43d7-98d5-8b227c5ac3ce`;

describe("the container each old id has in Rust Panel's AudioMeter", () => {
  it.each([
    ["default-audio", "default-output"],
    ["default-input", "default-input"],
    ["audio-error", "audiometer"],
    [OLD_OUT, "out-1a2b3c4d"],
    [OLD_IN, "in-9c0d1e2f"],
    [OLD_OUT.toUpperCase().replace("AUDIO-METER", "audio-meter"), "out-1a2b3c4d"],
    ["default-output", "default-output"],
    ["out-1a2b3c4d", "out-1a2b3c4d"],
    ["in-9c0d1e2f-2", "in-9c0d1e2f"],
  ])("%s -> %s", (old, expected) => {
    expect(newContainer(old)).toBe(expected);
  });

  it("names no container for an id that is none", () => {
    expect(newContainer("master")).toBeUndefined();
    expect(newContainer("audio-meter-garbage")).toBeUndefined();
  });

  it("takes the first 8 digits of the GUID in either dialect", () => {
    expect(guid8Of(OLD_OUT)).toBe("1a2b3c4d");
    expect(guid8Of("out-1a2b3c4d")).toBe("1a2b3c4d");
    expect(guid8Of("default-audio")).toBeUndefined();
  });
});

// The unit of each entry is kept: dB to dB, % to %. A dB reading is never mapped to a % entry or the reverse.
describe("each old entry's key in Rust Panel's AudioMeter, with its unit", () => {
  const rows: [string, string, "dB" | "%" | ""][] = [
    ["peak-level", "peak-db", "dB"],
    ["rms-level", "rms-db", "dB"],
    ["peak-hold", "peak-hold-db", "dB"],
    ["left-channel", "left", "%"],
    ["right-channel", "right", "%"],
    ["audio-level", "level", "%"],
    ["data-flow", "flow", ""],
    ["device-name", "device-name", ""],
    ["spectrum", "spectrum", ""],
  ];
  it.each(rows)("%s -> %s", (oldEntry, newEntry, unit) => {
    expect(audioStandInKey(`${IP}default-audio.${oldEntry}`)).toBe(`${RP}default-output.${newEntry}`);
    // the unit the live plugin reports for the new entry is the one the old entry had
    const live = (fixture as Record<string, { unit: string }>)[`${RP}default-output.${newEntry}`];
    if (live) expect(live.unit).toBe(unit);
  });

  it("maps a device by its GUID prefix, and any case of the bound key", () => {
    expect(audioStandInKey(`${IP}${OLD_OUT}.audio-level`)).toBe(`${RP}out-1a2b3c4d.level`);
    expect(audioStandInKey(`PLUGINS.AUDIO-LEVEL-METER.${OLD_IN}.LEFT-CHANNEL`)).toBe(`${RP}in-9c0d1e2f.left`);
  });

  it("maps the error container's status, and nothing without a counterpart", () => {
    expect(audioStandInKey(`${IP}audio-error.status`)).toBe(`${RP}audiometer.status`);
    expect(audioStandInKey(`${IP}default-audio.nothing`)).toBeUndefined();
    expect(audioStandInKey(`${RP}default-output.level`)).toBeUndefined();
    expect(audioStandInKey("plugins.volume-plugin.default.volume")).toBeUndefined();
  });

  it("agrees with the role table for every role both plugins report", () => {
    const [rust, old] = AUDIO_SOURCES;
    for (const role of Object.keys(rust.entries) as AudioRole[]) {
      if (!old.entries[role]) continue;
      expect(audioStandInKey(`${IP}default-audio.${old.entries[role]}`)).toBe(`${RP}default-output.${rust.entries[role]}`);
    }
  });
});

describe("resolving a saved container against the containers a plugin has", () => {
  const [rust, old] = AUDIO_SOURCES;
  const rustHas = ["default-output", "default-input", "out-1a2b3c4d", "in-9c0d1e2f"];
  const oldHas = ["default-audio", "default-input", OLD_OUT, OLD_IN];

  it("an old id finds the new plugin's container, and the reverse", () => {
    expect(resolveContainer(rust, "default-audio", rustHas)).toBe("default-output");
    expect(resolveContainer(rust, OLD_OUT, rustHas)).toBe("out-1a2b3c4d");
    expect(resolveContainer(rust, OLD_IN, rustHas)).toBe("in-9c0d1e2f");
    expect(resolveContainer(old, "default-output", oldHas)).toBe("default-audio");
    expect(resolveContainer(old, "out-1a2b3c4d", oldHas)).toBe(OLD_OUT);
    expect(resolveContainer(old, "in-9c0d1e2f", oldHas)).toBe(OLD_IN);
  });

  it("keeps an id the plugin has, and finds none for a device it lacks", () => {
    expect(resolveContainer(rust, "out-1a2b3c4d", rustHas)).toBe("out-1a2b3c4d");
    expect(resolveContainer(rust, `audio-meter-0-0-0-00000000-ffffffff-62a0-43d7-98d5-8b227c5ac3ce`, rustHas)).toBeUndefined();
    expect(resolveContainer(rust, "default-audio", ["out-1a2b3c4d"])).toBeUndefined();
  });

  it("never confuses an output and an input with the same digits", () => {
    expect(resolveContainer(rust, OLD_OUT.replace("0-0-0-", "0-0-1-"), rustHas)).toBeUndefined();
  });
});

describe("which audio plugin a card reads", () => {
  it("Rust Panel's alone, InfoPanel's alone, both (Rust Panel's), none", () => {
    expect(audioSourceOf({ [`${RP}default-output.level`]: "0" })?.id).toBe("rust-panel-audiometer");
    expect(audioSourceOf({ [`${IP}default-audio.audio-level`]: "0" })?.id).toBe("audio-level-meter");
    expect(audioSourceOf({ [`${IP}default-audio.audio-level`]: "0", [`${RP}default-output.level`]: "0" })?.id).toBe("rust-panel-audiometer");
    expect(audioSourceOf({ "libre.cpu": "1" })).toBeUndefined();
    expect(audioSourceOf(undefined)).toBeUndefined();
  });

  it("recognises either plugin's keys", () => {
    expect(isAudioKey(`${RP}x.y`)).toBe(true);
    expect(isAudioKey(`${IP}x.y`)).toBe(true);
    expect(isAudioKey("plugins.volume-plugin.default.volume")).toBe(false);
  });
});
