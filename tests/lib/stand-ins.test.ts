import { describe, expect, it } from "vitest";
import { namesOldKey, standInFor, standInPrefixes, withStandIns } from "@/lib/stand-ins";
import { fpsStandIn } from "@/lib/fps-sources";

const AUDIO_RP = "plugins.RustPanel.AudioMeter.";
const AUDIO_IP = "plugins.audio-level-meter.";
const FPS_RP = "plugins.RustPanel.RTSS.rtss.";
const FPS_PM = "plugins.RustPanel.FPS.fps.";

describe("standInFor", () => {
  it("serves FPS and audio keys through the one table, FPS as it always did", () => {
    expect(standInFor("plugins.InfoPanel.RTSS.rtss.1% low fps")).toBe(`${FPS_RP}fps-low-1`);
    expect(standInFor("plugins.InfoPanel.RTSS.rtss.1% low fps")).toBe(fpsStandIn("plugins.InfoPanel.RTSS.rtss.1% low fps"));
    expect(standInFor(`${AUDIO_IP}default-audio.peak-level`)).toBe(`${AUDIO_RP}default-output.peak-db`);
  });

  it("stands in only while the old plugin has no key at all", () => {
    const key = `${AUDIO_IP}default-audio.audio-level`;
    expect(standInFor(key, { [`${AUDIO_RP}default-output.level`]: "1" })).toBe(`${AUDIO_RP}default-output.level`);
    // the old plugin runs: a reading it lacks for a moment is not replaced
    expect(standInFor(key, { [`${AUDIO_IP}default-input.audio-level`]: "1" })).toBeUndefined();
    // the plugin's presence is judged on the keys as the Data API writes them; the bound key matches in any case
    expect(standInFor(key.toUpperCase(), { [`${AUDIO_RP}default-output.level`]: "1" })).toBe(`${AUDIO_RP}default-output.level`);
    expect(standInFor("plugins.InfoPanel.RTSS.rtss.fps".toUpperCase(), { "plugins.infopanel.rtss.rtss.fps": "1" })).toBe(`${FPS_RP}fps`);
  });

  it("never maps the other way, nor a foreign key", () => {
    expect(standInFor(`${AUDIO_RP}default-output.level`)).toBeUndefined();
    expect(standInFor("libre.cpu")).toBeUndefined();
    expect(standInFor("plugins.volume-plugin.default.volume")).toBeUndefined();
  });
});

describe("the streams a stand-in needs", () => {
  it("adds the new plugin's prefix on Rust Panel only, for a list that names an old one", () => {
    expect(withStandIns([AUDIO_IP, "libre."], true)).toEqual([AUDIO_IP, "libre.", AUDIO_RP]);
    expect(withStandIns([AUDIO_IP, "libre."], false)).toEqual([AUDIO_IP, "libre."]);
    expect(withStandIns(["libre."], true)).toEqual(["libre."]);
  });

  it("adds each pair once, FPS and audio together", () => {
    expect(withStandIns(["plugins.fps-plugin.fps.fps", AUDIO_IP], true)).toEqual(["plugins.fps-plugin.fps.fps", AUDIO_IP, FPS_PM, AUDIO_RP]);
    const withNew = [AUDIO_IP, AUDIO_RP];
    expect(withStandIns(withNew, true)).toBe(withNew);
  });

  it("knows which lists name an old key", () => {
    expect(namesOldKey([`${AUDIO_IP}default-audio.level`])).toBe(true);
    expect(namesOldKey([AUDIO_RP])).toBe(false);
  });

  it("the quiet prefix of an old plugin covers the new one's", () => {
    expect(standInPrefixes(AUDIO_IP)).toEqual([AUDIO_IP, AUDIO_RP]);
    expect(standInPrefixes("libre.")).toEqual(["libre."]);
  });
});

describe("the data gate of a widget that reads an old plugin's prefix", () => {
  it("also counts the stand-in's keys, for FPS and for audio", () => {
    expect(standInPrefixes("plugins.fps-plugin.fps.")).toEqual(["plugins.fps-plugin.fps.", FPS_PM]);
    expect(standInPrefixes("plugins.InfoPanel.RTSS.rtss.")).toEqual(["plugins.InfoPanel.RTSS.rtss.", FPS_RP]);
    expect(standInPrefixes(AUDIO_IP)).toEqual([AUDIO_IP, AUDIO_RP]);
  });
});
