import { describe, expect, it } from "vitest";
import { FPS_SOURCES, fpsKeys, fpsSourceOf, fpsStandIn, withFpsStandIns, type FpsRole, type FpsSourceId } from "@/lib/fps-sources";

const RP = "plugins.RustPanel.RTSS.rtss.";
const IP = "plugins.InfoPanel.RTSS.rtss.";
const PM = "plugins.fps-plugin.fps.";
const idOf = (data: object) => fpsSourceOf(data)?.id;

describe("which FPS source a card reads", () => {
  it.each<[string, object, FpsSourceId | undefined]>([
    ["Rust Panel's RTSS alone", { [`${RP}fps`]: "0" }, "rust-panel-rtss"],
    ["InfoPanel's RTSS alone", { [`${IP}fps`]: "0" }, "infopanel-rtss"],
    ["PresentMon alone", { [`${PM}fps`]: "0" }, "fps-plugin"],
    ["nothing", { "libre.cpu": "1" }, undefined],
    ["all three: Rust Panel's wins", { [`${PM}fps`]: "1", [`${IP}fps`]: "1", [`${RP}fps`]: "0" }, "rust-panel-rtss"],
    ["InfoPanel's and PresentMon: InfoPanel's wins", { [`${PM}fps`]: "1", [`${IP}fps`]: "0" }, "infopanel-rtss"],
    ["a plugin with any key counts, whatever the key", { [`${RP}status`]: "Nothing to capture" }, "rust-panel-rtss"],
  ])("%s", (_name, data, expected) => {
    expect(idOf(data)).toBe(expected);
  });

  it("is undefined with no data at all", () => {
    expect(fpsSourceOf(undefined)).toBeUndefined();
    expect(idOf({})).toBeUndefined();
  });
});

// Each role against the mapping of Rust Panel's RTSS README ("Using the entries in Studio") and InfoPanel.RTSS's sensor ids.
describe("each role's key per source", () => {
  const rows: [FpsRole, string | undefined, string | undefined, string | undefined][] = [
    // role, Rust Panel RTSS, InfoPanel RTSS, PresentMon
    ["fps", "fps", "fps", "fps"],
    ["frametime", "frametime", "current frame time", "current frame time"],
    ["avg", "fps-avg", "avg-fps", undefined],
    ["min", "fps-min", "min-fps", undefined],
    ["max", "fps-max", "max-fps", undefined],
    ["low1", "fps-low-1", "1% low fps", "1% low fps"],
    ["low01", "fps-low-0.1", undefined, "0.1% low"],
    ["refresh", "refresh-rate", "refreshrate", "refreshrate"],
    ["resolution", "display-resolution", "resolution", "resolution"],
    ["gameResolution", "game-resolution", undefined, undefined],
    ["windowTitle", "window-title", "windowtitle", "windowtitle"],
    ["gpuName", "gpu-name", "gpu-name", "gpu-name"],
    ["api", "graphics-api", "graphics-api", undefined],
    ["architecture", "architecture", "architecture", undefined],
    ["displayMode", "display-mode", "display-mode", undefined],
    ["benchmark", undefined, "benchmark-mode", undefined],
    ["frameGeneration", "frame-generation", undefined, undefined],
    ["history", "frametime-history", undefined, undefined],
  ];
  it.each(rows)("%s", (role, rust, info, present) => {
    const [rp, ip, pm] = FPS_SOURCES;
    expect(fpsKeys(rp, role)[0]).toBe(rust && RP + rust);
    expect(fpsKeys(ip, role)[0]).toBe(info && IP + info);
    expect(fpsKeys(pm, role)[0]).toBe(present && PM + present);
  });
});

describe("an old binding reading Rust Panel's entry", () => {
  it.each([
    [`${IP}fps`, `${RP}fps`],
    [`${IP}1% low fps`, `${RP}fps-low-1`],
    [`${IP}current frame time`, `${RP}frametime`],
    [`${IP}avg-fps`, `${RP}fps-avg`],
    [`${IP}refreshrate`, `${RP}refresh-rate`],
    [`${IP}resolution`, `${RP}display-resolution`],
    [`${IP}windowtitle`, `${RP}window-title`],
    [`${PM}0.1% low`, `${RP}fps-low-0.1`],
    [`${PM}1% low`, `${RP}fps-low-1`],
    [`${PM}fps`, `${RP}fps`],
  ])("%s -> %s", (old, now) => {
    expect(fpsStandIn(old)).toBe(now);
  });

  it("has no stand-in for Rust Panel's own keys, for a reading it dropped, or for any other key", () => {
    expect(fpsStandIn(`${RP}fps`)).toBeUndefined();
    expect(fpsStandIn(`${IP}benchmark-mode`)).toBeUndefined();
    expect(fpsStandIn(`${PM}gpu utilization`)).toBeUndefined();
    expect(fpsStandIn("libre.cpu_total")).toBeUndefined();
  });
});

describe("the streams of a bound old key", () => {
  it("adds Rust Panel's RTSS prefix beside a key of the old plugins", () => {
    expect(withFpsStandIns([`${IP}fps`, "libre."])).toEqual([`${IP}fps`, "libre.", RP]);
    expect(withFpsStandIns([`${PM}fps`])).toEqual([`${PM}fps`, RP]);
  });

  it("leaves other lists alone, the same array", () => {
    const list = ["libre.", RP];
    expect(withFpsStandIns(list)).toBe(list);
    expect(withFpsStandIns([`${IP}fps`, RP])).toEqual([`${IP}fps`, RP]);
    const none = ["plugins.InfoPanel.SteamAPI."];
    expect(withFpsStandIns(none)).toBe(none);
  });
});
