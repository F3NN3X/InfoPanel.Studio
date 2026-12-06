import { describe, expect, it } from "vitest";
import {
  FPS_SOURCES,
  fpsChoice,
  fpsKeys,
  fpsSourceOf,
  fpsStandIn,
  namesOldFpsKey,
  withFpsStandIns,
  type FpsRole,
  type FpsSourceId,
} from "@/lib/fps-sources";

const RP = "plugins.RustPanel.RTSS.rtss.";
const IP = "plugins.InfoPanel.RTSS.rtss.";
const RPF = "plugins.RustPanel.FPS.fps.";
const PM = "plugins.fps-plugin.fps.";
const idOf = (data: object, choice?: "auto" | "rtss" | "presentmon") => fpsSourceOf(data, choice)?.id;
const source = (id: FpsSourceId) => FPS_SOURCES.find((s) => s.id === id)!;

describe("resolving a widget's data source family", () => {
  it.each<[string, object, "auto" | "rtss" | "presentmon", FpsSourceId | undefined]>([
    ["Rust Panel RTSS alone", { [`${RP}fps`]: "0" }, "auto", "rust-panel-rtss"],
    ["InfoPanel RTSS alone", { [`${IP}fps`]: "0" }, "auto", "infopanel-rtss"],
    ["Rust Panel PresentMon alone", { [`${RPF}fps`]: "0" }, "auto", "rust-panel-fps"],
    ["InfoPanel PresentMon alone", { [`${PM}fps`]: "0" }, "auto", "fps-plugin"],
    ["nothing", { "libre.cpu": "1" }, "auto", undefined],
    ["auto with both families present: ambiguous", { [`${RP}fps`]: "1", [`${RPF}fps`]: "1" }, "auto", undefined],
    ["rtss on Rust Panel", { [`${RP}fps`]: "1", [`${RPF}fps`]: "1" }, "rtss", "rust-panel-rtss"],
    ["presentmon on Rust Panel", { [`${RP}fps`]: "1", [`${RPF}fps`]: "1" }, "presentmon", "rust-panel-fps"],
    ["rtss on InfoPanel", { [`${IP}fps`]: "1", [`${PM}fps`]: "1" }, "rtss", "infopanel-rtss"],
    ["presentmon on InfoPanel", { [`${IP}fps`]: "1", [`${PM}fps`]: "1" }, "presentmon", "fps-plugin"],
    ["selected family absent", { [`${RP}fps`]: "1" }, "presentmon", undefined],
    ["a sensor map's values pick the live plugin of the family", { [`${RP}fps`]: { value: 0, unit: "FPS" }, [`${IP}fps`]: { value: 61 } }, "rtss", "infopanel-rtss"],
    ["an idle selected family stays selected", { [`${RP}fps`]: "0 FPS", [`${RP}status`]: "Nothing to capture" }, "rtss", "rust-panel-rtss"],
  ])("%s", (_name, data, choice, expected) => {
    expect(idOf(data, choice)).toBe(expected);
  });

  it("is undefined with no data at all", () => {
    expect(fpsSourceOf(undefined)).toBeUndefined();
    expect(idOf({})).toBeUndefined();
  });

  it("has no fallbacks: the old plugins are never borrowed by the other family", () => {
    const data = { [`${RP}fps`]: "60 FPS", [`${RPF}fps`]: "90 FPS" };
    expect(fpsChoice(data, "rtss")).toEqual({ source: source("rust-panel-rtss") });
    expect(fpsChoice(data, "presentmon")).toEqual({ source: source("rust-panel-fps") });
    expect(fpsChoice({ [`${RP}fps`]: "0 FPS", [`${RPF}fps`]: "0 FPS" }, "auto")).toEqual({ ambiguous: true });
  });
});

describe("each role's key per source", () => {
  it.each<[FpsRole, string | undefined, string | undefined, string | undefined, string | undefined]>([
    // role, Rust Panel RTSS, InfoPanel RTSS, Rust Panel PresentMon, InfoPanel PresentMon
    ["fps", "fps", "fps", "fps", "fps"],
    ["frametime", "frametime", "current frame time", "frametime", "current frame time"],
    ["avg", "fps-avg", "avg-fps", "fps-avg", "avg-fps"],
    ["min", "fps-min", "min-fps", "fps-min", "min-fps"],
    ["max", "fps-max", "max-fps", "fps-max", "max-fps"],
    ["low1", "fps-low-1", "1% low fps", "fps-low-1", "1% low fps"],
    ["low01", "fps-low-0.1", "0.1% low", "fps-low-0.1", "0.1% low"],
    ["refresh", "refresh-rate", "refreshrate", "refresh-rate", "refreshrate"],
    ["resolution", "display-resolution", "resolution", "resolution", "resolution"],
    ["gameResolution", "game-resolution", "game-resolution", "resolution", "resolution"],
    ["windowTitle", "window-title", "windowtitle", "window-title", "windowtitle"],
    ["game", "game", "game", "window-title", "windowtitle"],
    ["gpuName", "gpu-name", "gpu-name", "gpu-name", "gpu-name"],
    ["api", "graphics-api", "graphics-api", "graphics-api", "graphics-api"],
    ["architecture", "architecture", "architecture", undefined, undefined],
    ["displayMode", "display-mode", "display-mode", "display-mode", "display-mode"],
    ["benchmark", "benchmark-mode", "benchmark-mode", undefined, undefined],
    ["frameGeneration", "frame-generation", undefined, "frame-generation", "frame-generation"],
    ["history", "frametime-history", "frametime-history", "frametime-history", "frametime-history"],
    ["gpuUtil", undefined, undefined, "gpu-utilization", "gpu utilization"],
    ["gpuBusy", undefined, undefined, "gpu-busy", "gpu busy"],
    ["cpuBusy", undefined, undefined, "cpu-busy", "cpu busy"],
    ["displayLatency", undefined, undefined, "display-latency", "display latency"],
  ])("%s", (role, rp, ip, rpf, pm) => {
    expect(fpsKeys(source("rust-panel-rtss"), role)[0]).toBe(rp && RP + rp);
    expect(fpsKeys(source("infopanel-rtss"), role)[0]).toBe(ip && IP + ip);
    expect(fpsKeys(source("rust-panel-fps"), role)[0]).toBe(rpf && RPF + rpf);
    expect(fpsKeys(source("fps-plugin"), role)[0]).toBe(pm && PM + pm);
  });
});

describe("an old binding reading the Rust Panel equivalent", () => {
  it.each([
    [`${IP}fps`, `${RP}fps`],
    [`${IP}1% low fps`, `${RP}fps-low-1`],
    [`${IP}current frame time`, `${RP}frametime`],
    [`${IP}avg-fps`, `${RP}fps-avg`],
    [`${IP}refreshrate`, `${RP}refresh-rate`],
    [`${IP}resolution`, `${RP}display-resolution`],
    [`${IP}windowtitle`, `${RP}window-title`],
    [`${PM}fps`, `${RPF}fps`],
    [`${PM}current frame time`, `${RPF}frametime`],
    [`${PM}1% low`, `${RPF}fps-low-1`],
    [`${PM}0.1% low`, `${RPF}fps-low-0.1`],
    [`${PM}gpu utilization`, `${RPF}gpu-utilization`],
    [`${IP}benchmark-mode`, `${RP}benchmark-mode`],
    ["PLUGINS.INFOPANEL.RTSS.RTSS.FPS", `${RP}fps`],
  ])("%s -> %s", (old, now) => {
    expect(fpsStandIn(old)).toBe(now);
  });

  it("has no stand-in for a modern key, an unknown key or a reading it dropped", () => {
    expect(fpsStandIn(`${RP}fps`)).toBeUndefined();
    expect(fpsStandIn(`${RPF}fps`)).toBeUndefined();
    expect(fpsStandIn(`${IP}game-category`)).toBeUndefined();
    expect(fpsStandIn(`${PM}presented fps`)).toBeUndefined();
    expect(fpsStandIn("libre.cpu_total")).toBeUndefined();
  });

  it("stands in only while the old plugin is absent", () => {
    expect(fpsStandIn(`${IP}fps`, { [`${RP}fps`]: "1" })).toBe(`${RP}fps`);
    expect(fpsStandIn(`${IP}1% low fps`, { [`${IP}fps`]: "60", [`${RP}fps-low-1`]: "1" })).toBeUndefined();
    expect(fpsStandIn(`${PM}fps`, { [`${PM}status`]: "Running" })).toBeUndefined();
  });
});

describe("the streams of a bound old key", () => {
  it("adds the Rust Panel prefix of the same family", () => {
    expect(withFpsStandIns([`${IP}fps`, "libre."], true)).toEqual([`${IP}fps`, "libre.", RP]);
    expect(withFpsStandIns([`${PM}fps`], true)).toEqual([`${PM}fps`, RPF]);
    expect(withFpsStandIns([`${IP}fps`, `${PM}fps`], true)).toEqual([`${IP}fps`, `${PM}fps`, RP, RPF]);
    const onInfoPanel = [`${IP}fps`, "libre."];
    expect(withFpsStandIns(onInfoPanel, false)).toBe(onInfoPanel);
  });

  it("leaves other lists alone, the same array", () => {
    const list = ["libre.", RP];
    expect(withFpsStandIns(list, true)).toBe(list);
    expect(withFpsStandIns([`${IP}fps`, RP], true)).toEqual([`${IP}fps`, RP]);
    const none = ["plugins.InfoPanel.SteamAPI."];
    expect(withFpsStandIns(none, true)).toBe(none);
  });

  it("names the old families", () => {
    expect(namesOldFpsKey([`${IP}fps`])).toBe(true);
    expect(namesOldFpsKey([`${PM}fps`])).toBe(true);
    expect(namesOldFpsKey([`${RP}fps`, `${RPF}fps`])).toBe(false);
  });
});
