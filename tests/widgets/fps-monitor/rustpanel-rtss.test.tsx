// The FPS widgets on each backend's own plugins: Rust Panel runs its RTSS plugin, InfoPanel runs its RTSS plugin or PresentMon
// (`lib/fps-sources.ts`). A snapshot holds one of them and the widgets draw it in full.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { modules } from "@/modules";
import type { ModuleSettings, SensorMap } from "@/modules/types";

const RP = "plugins.RustPanel.RTSS.rtss.";
const IP = "plugins.InfoPanel.RTSS.rtss.";
const PM = "plugins.fps-plugin.fps.";
const n = (value: number, unit: string, name = "") => ({ value, unit, name });
const t = (text: string) => ({ text, unit: "" });

/** What Rust Panel's `/api/sensors` serves for its RTSS plugin with a game running (the history is the table's flattened text). */
const RUST_ONLY: SensorMap = {
  [`${RP}fps`]: n(143, "FPS", "RTSS · FPS"),
  [`${RP}frametime`]: n(6.99, "ms", "RTSS · Frame Time"),
  [`${RP}fps-avg`]: n(141, "FPS"),
  [`${RP}fps-min`]: n(97, "FPS"),
  [`${RP}fps-max`]: n(160, "FPS"),
  [`${RP}fps-low-1`]: n(98, "FPS", "RTSS · 1% Low FPS"),
  [`${RP}fps-low-0.1`]: n(71, "FPS"),
  [`${RP}refresh-rate`]: n(144, "Hz"),
  [`${RP}window-title`]: t("Sample Game"),
  [`${RP}graphics-api`]: t("D3D12"),
  [`${RP}display-mode`]: t("Borderless Fullscreen"),
  [`${RP}display-resolution`]: t("2560 x 1440"),
  [`${RP}gpu-name`]: t("Synthetic GPU 8000"),
  [`${RP}frametime-history`]: t(Array.from({ length: 40 }, (_, i) => (i % 10 === 9 ? "16.40" : "6.90")).join("\n")),
};
const INFOPANEL_ONLY: SensorMap = {
  [`${IP}fps`]: n(61, "FPS"),
  [`${IP}1% low fps`]: n(47, "FPS"),
  [`${IP}current frame time`]: n(16.4, "ms"),
  [`${IP}refreshrate`]: n(60, "Hz"),
  [`${IP}windowtitle`]: t("Old Game"),
  [`${IP}gpu-name`]: t("Legacy GPU"),
};
const PRESENTMON_ONLY: SensorMap = { [`${PM}fps`]: n(88, "FPS"), [`${PM}1% low fps`]: n(66, "FPS"), [`${PM}refreshrate`]: n(120, "Hz"), [`${PM}windowtitle`]: t("PM Game") };

const draw = (id: string, sensors: SensorMap, settings: ModuleSettings = {}) => {
  const node = modules.find((m) => m.id === id)!.render(sensors, settings);
  return node === null ? "" : renderToStaticMarkup(node as never);
};
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("FPS Monitor on Rust Panel's RTSS plugin", () => {
  it("draws the frame rate, the lows and the game", () => {
    const out = text(draw("FpsMonitor", RUST_ONLY));
    expect(out).toContain("143");
    expect(out).toContain("98");
    expect(out).toContain("Sample Game");
    expect(out).not.toContain("No game running");
  });

  it("shows the 0.1% low in the gauge view, where InfoPanel's RTSS has none", () => {
    expect(text(draw("FpsMonitor", RUST_ONLY, { view: "gauge" }))).toMatch(/0\.1% low\s*71/);
  });

  it("is idle with the plugin's zero frame rate, not blank", () => {
    const idle = { ...RUST_ONLY, [`${RP}fps`]: n(0, "FPS") };
    expect(text(draw("FpsMonitor", idle))).toContain("No game running");
  });

  it("smooths the frame-time graph from the once-a-second reading, and draws every frame only when chosen", () => {
    const smooth = draw("FpsMonitor", RUST_ONLY);
    const noTable = draw("FpsMonitor", { ...RUST_ONLY, [`${RP}frametime-history`]: t("-") });
    expect(smooth).toEqual(noTable);
    expect(draw("FpsMonitor", RUST_ONLY, { graphDetail: "frames" })).not.toEqual(smooth);
  });

  it("draws the pacing view's graph from the once-a-second reading unless Every frame is chosen", () => {
    const smooth = draw("FpsMonitor", RUST_ONLY, { view: "pacing" });
    const smoothEmpty = draw("FpsMonitor", { ...RUST_ONLY, [`${RP}frametime-history`]: t("-") }, { view: "pacing" });
    expect(text(smooth)).toContain("Average 141");
    expect(text(smoothEmpty)).toContain("Average 141");
    expect(smooth).toEqual(smoothEmpty);
    const frames = draw("FpsMonitor", RUST_ONLY, { view: "pacing", graphDetail: "frames" });
    expect(frames).not.toEqual(smoothEmpty);
  });
});

describe("FPS Monitor on InfoPanel's plugins", () => {
  it("draws InfoPanel's RTSS alone", () => {
    const out = text(draw("FpsMonitor", INFOPANEL_ONLY));
    expect(out).toContain("61");
    expect(out).toContain("Old Game");
  });

  it("draws PresentMon alone", () => {
    const out = text(draw("FpsMonitor", PRESENTMON_ONLY));
    expect(out).toContain("88");
    expect(out).toContain("PM Game");
  });

  it("with both RTSS plugins present, draws Rust Panel's numbers only", () => {
    const out = text(draw("FpsMonitor", { ...INFOPANEL_ONLY, ...RUST_ONLY }));
    expect(out).toContain("143");
    expect(out).not.toContain("Old Game");
  });
});

describe("OSD Strip", () => {
  // a narrow zone fits one cell: each is drawn alone
  const cell = (sensors: SensorMap, c: string) => text(draw("OsdStrip", sensors, { cells: [c] as never }));

  it("draws Rust Panel's RTSS alone: frame rate, 1% low, frame time, display", () => {
    expect(cell(RUST_ONLY, "fps")).toContain("143");
    expect(cell(RUST_ONLY, "low")).toContain("98");
    expect(cell(RUST_ONLY, "ft")).toContain("7.0 ms");
    expect(cell(RUST_ONLY, "display")).toContain("1440p");
  });

  it("draws InfoPanel's RTSS alone", () => {
    expect(cell(INFOPANEL_ONLY, "fps")).toContain("61");
    expect(cell(INFOPANEL_ONLY, "low")).toContain("47");
    expect(cell(INFOPANEL_ONLY, "ft")).toContain("16.4 ms");
  });
});

describe("Frame histogram", () => {
  it("counts Rust Panel's per-frame table", () => {
    const out = text(draw("FrameHistogram", RUST_ONLY));
    expect(out).toContain("last 40 frames");
  });

  it("is idle on InfoPanel's RTSS before it has readings of its own", () => {
    expect(text(draw("FrameHistogram", INFOPANEL_ONLY))).not.toContain("frames");
  });
});

describe("an idle Rust Panel RTSS beside a working InfoPanel RTSS", () => {
  const idleRust = { [`${RP}fps`]: n(0, "FPS"), [`${RP}status`]: t("Nothing to capture"), [`${RP}window-title`]: t("") };

  it("FPS Monitor draws the InfoPanel one", () => {
    const out = text(draw("FpsMonitor", { ...idleRust, ...INFOPANEL_ONLY }));
    expect(out).toContain("61");
    expect(out).not.toContain("No game running");
  });

  it("the source label is the plugin that supplies the live frame rate", () => {
    expect(text(draw("FpsMonitor", PRESENTMON_ONLY, { view: "gauge" }))).toContain("PresentMon");
    expect(text(draw("FpsMonitor", { ...INFOPANEL_ONLY, ...PRESENTMON_ONLY }, { view: "gauge", fpsSource: "rtss" }))).toContain("RTSS");
  });

  it("the frame histogram honours its window in per-frame mode", () => {
    // 143 fps over a 0.1 s window is 15 frames
    expect(text(draw("FrameHistogram", RUST_ONLY, { window: 0.1 }))).toContain("last 15 frames");
  });
});
