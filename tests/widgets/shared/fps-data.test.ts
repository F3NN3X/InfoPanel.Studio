import { describe, expect, it } from "vitest";
import { setFpsSourceForData } from "@/lib/fps-source";
import { fpsIdleText, fpsReader, frameHistory } from "@/widgets/shared/fps-data";

const RP = "plugins.RustPanel.RTSS.rtss.";
const IP = "plugins.InfoPanel.RTSS.rtss.";
const RPF = "plugins.RustPanel.FPS.fps.";
const PM = "plugins.fps-plugin.fps.";

const RUST_RTSS = {
  [`${RP}fps`]: "143.5 FPS",
  [`${RP}frametime`]: "6.97 ms",
  [`${RP}fps-low-1`]: "98.2 FPS",
  [`${RP}fps-low-0.1`]: "71 FPS",
  [`${RP}refresh-rate`]: "144 Hz",
  [`${RP}window-title`]: "Sample Game",
  [`${RP}gpu-name`]: "Synthetic GPU 8000",
  [`${RP}frametime-history`]: "6.90\n7.01\n16.35",
  [`${RP}status`]: "Capturing",
};
const INFO_RTSS = {
  [`${IP}fps`]: "60 FPS",
  [`${IP}current frame time`]: "16.6 ms",
  [`${IP}1% low fps`]: "48 FPS",
  [`${IP}avg-fps`]: "59 FPS",
  [`${IP}benchmark-mode`]: "Off",
  [`${IP}status`]: "Capturing",
};
const RUST_FPS = {
  [`${RPF}fps`]: "90 FPS",
  [`${RPF}frametime`]: "11.1 ms",
  [`${RPF}fps-low-1`]: "70 FPS",
  [`${RPF}fps-low-0.1`]: "50 FPS",
  [`${RPF}refresh-rate`]: "240 Hz",
  [`${RPF}window-title`]: "Battlefield 6",
  [`${RPF}gpu-name`]: "NVIDIA GeForce RTX 5090",
  [`${RPF}graphics-api`]: "DirectX (DXGI)",
  [`${RPF}display-mode`]: "Borderless",
  [`${RPF}frame-generation`]: "Not available",
  [`${RPF}status`]: "Capturing",
  [`${RPF}gpu-utilization`]: "91 %",
  [`${RPF}gpu-busy`]: "8.2 ms",
  [`${RPF}cpu-busy`]: "8.1 ms",
  [`${RPF}display-latency`]: "27.7 ms",
  [`${RPF}frametime-history`]: "10.9\n11.0\n16.4",
};
const INFO_FPS = {
  [`${PM}fps`]: "90 FPS",
  [`${PM}current frame time`]: "11.1 ms",
  [`${PM}1% low fps`]: "70 FPS",
  [`${PM}0.1% low`]: "50 FPS",
  [`${PM}refreshrate`]: "240 Hz",
  [`${PM}windowtitle`]: "Battlefield 6",
  [`${PM}gpu-name`]: "NVIDIA GeForce RTX 5090",
  [`${PM}graphics-api`]: "DirectX (DXGI)",
  [`${PM}display-mode`]: "Borderless",
  [`${PM}frame-generation`]: "Not available",
  [`${PM}status`]: "Capturing",
  [`${PM}gpu utilization`]: "91 %",
  [`${PM}gpu busy`]: "8.2 ms",
  [`${PM}cpu busy`]: "8.1 ms",
  [`${PM}display latency`]: "27.7 ms",
  [`${PM}frametime-history`]: "10.9\n11.0\n16.4",
};

function choose(data: object, choice: "auto" | "rtss" | "presentmon") {
  setFpsSourceForData(data, choice);
  return fpsReader(data as never);
}

describe("fpsReader follows the widget's chosen family", () => {
  it("reads Rust Panel's RTSS when RTSS is chosen", () => {
    const r = choose(RUST_RTSS, "rtss");
    expect(r.source?.id).toBe("rust-panel-rtss");
    expect(r.label).toBe("RTSS");
    expect(r.live("fps")).toBe(143.5);
    expect(r.live("frametime")).toBe(6.97);
    expect(r.live("low1")).toBe(98.2);
    expect(r.live("low01")).toBe(71);
    expect(r.live("refresh")).toBe(144);
    expect(r.text("windowTitle")).toBe("Sample Game");
    expect(r.key("fps")).toBe(`${RP}fps`);
    expect(r.history()).toEqual([6.9, 7.01, 16.35]);
  });

  it("reads InfoPanel's RTSS under the same roles when RTSS is chosen", () => {
    const r = choose(INFO_RTSS, "rtss");
    expect(r.source?.id).toBe("infopanel-rtss");
    expect(r.live("fps")).toBe(60);
    expect(r.live("frametime")).toBe(16.6);
    expect(r.live("low1")).toBe(48);
    expect(r.live("low01")).toBeNaN();
    expect(r.live("avg")).toBe(59);
    expect(r.text("benchmark")).toBe("Off");
    expect(r.key("frametime")).toBe(`${IP}current frame time`);
  });

  it("reads Rust Panel's PresentMon when PresentMon is chosen", () => {
    const r = choose(RUST_FPS, "presentmon");
    expect(r.source?.id).toBe("rust-panel-fps");
    expect(r.label).toBe("PresentMon");
    expect(r.live("fps")).toBe(90);
    expect(r.live("frametime")).toBe(11.1);
    expect(r.live("low1")).toBe(70);
    expect(r.live("low01")).toBe(50);
    expect(r.live("gpuUtil")).toBe(91);
    expect(r.live("gpuBusy")).toBe(8.2);
    expect(r.live("cpuBusy")).toBe(8.1);
    expect(r.live("displayLatency")).toBe(27.7);
    expect(r.text("api")).toBe("DirectX (DXGI)");
    expect(r.text("displayMode")).toBe("Borderless");
    expect(r.text("frameGeneration")).toBe("Not available");
    expect(r.key("fps")).toBe(`${RPF}fps`);
    expect(r.history()).toEqual([10.9, 11, 16.4]);
  });

  it("reads InfoPanel's PresentMon under the same roles when PresentMon is chosen", () => {
    const r = choose(INFO_FPS, "presentmon");
    expect(r.source?.id).toBe("fps-plugin");
    expect(r.live("fps")).toBe(90);
    expect(r.live("low1")).toBe(70);
    expect(r.live("low01")).toBe(50);
    expect(r.live("gpuUtil")).toBe(91);
    expect(r.key("frametime")).toBe(`${PM}current frame time`);
  });
});

describe("auto and unavailable sources", () => {
  it("auto resolves a single family", () => {
    expect(choose({ ...RUST_RTSS }, "auto").source?.id).toBe("rust-panel-rtss");
    expect(choose({ ...RUST_FPS }, "auto").source?.id).toBe("rust-panel-fps");
  });

  it("auto is ambiguous with both families present: no plugin is chosen", () => {
    const data = { ...RUST_RTSS, ...RUST_FPS };
    const r = choose(data, "auto");
    expect(r.source).toBeUndefined();
    expect(r.label).toBe("FPS");
    expect(r.live("fps")).toBeNaN();
    expect(r.key("fps")).toBe("");
    expect(r.history()).toEqual([]);
    expect(r.ambiguous).toBe(true);
    expect(fpsIdleText(r)).toBe("Pick a data source");
  });

  it("an idle card says no game unless it is waiting for a pick", () => {
    expect(choose({ ...RUST_RTSS }, "auto").ambiguous).toBe(false);
    expect(fpsIdleText(choose({}, "auto"))).toBe("No game running");
    const both = choose({ ...RUST_RTSS, ...RUST_FPS }, "rtss");
    expect(both.ambiguous).toBe(false);
    expect(fpsIdleText(both)).toBe("No game running");
  });

  it("never borrows the other family when the chosen family is absent", () => {
    const data = { ...RUST_FPS };
    const r = choose(data, "rtss");
    expect(r.source).toBeUndefined();
    expect(r.label).toBe("RTSS");
    expect(r.live("fps")).toBeNaN();
    expect(r.live("low01")).toBeNaN();
    expect(r.history()).toEqual([]);
  });

  it("does not mix families: a role the selected family lacks stays empty", () => {
    const data = { ...RUST_RTSS, ...RUST_FPS };
    const r = choose(data, "rtss");
    expect(r.live("fps")).toBe(143.5);
    expect(r.live("gpuUtil")).toBeNaN();
    expect(r.history()).toEqual([6.9, 7.01, 16.35]);
  });

  it("tells a zero from nothing: live skips a zero, value keeps it", () => {
    const r = choose({ [`${RP}fps`]: "0 FPS" }, "rtss");
    expect(r.live("fps")).toBeNaN();
    expect(r.value("fps")).toBe(0);
  });

  it("caches one reader per data object and family", () => {
    const data = { ...RUST_RTSS, ...RUST_FPS };
    const rtss = choose(data, "rtss");
    const present = choose(data, "presentmon");
    expect(rtss).not.toBe(present);
    expect(choose(data, "rtss")).toBe(rtss);
    expect(choose(data, "presentmon")).toBe(present);
    expect(rtss.history()).toBe(rtss.history());
    expect(present.history()).toBe(present.history());
  });
});

describe("the frametime-history table", () => {
  it("reads the live shape: one frame time a line, oldest first", () => {
    expect(frameHistory("8.00\n16.35")).toEqual([8, 16.35]);
  });

  it("tolerates a unit, blank lines and a dash", () => {
    expect(frameHistory(["16.7 ms", "", "-", " 8.3 ms "].join(String.fromCharCode(10)))).toEqual([16.7, 8.3]);
  });

  it("is empty for an empty table ('-'), no entry or a plugin without one", () => {
    expect(frameHistory("-")).toEqual([]);
    expect(frameHistory("")).toEqual([]);
    expect(choose({ [`${RP}fps`]: "0 FPS", [`${RP}frametime-history`]: "-" }, "rtss").history()).toEqual([]);
    expect(choose({ [`${RP}fps`]: "0 FPS" }, "rtss").history()).toEqual([]);
  });

  it("drops a row that is no frame time", () => {
    expect(frameHistory("7.1\nbad\n0\n8.2")).toEqual([7.1, 8.2]);
  });
});
