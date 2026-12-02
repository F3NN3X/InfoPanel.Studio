import { describe, expect, it } from "vitest";
import { fpsReader, frameHistory } from "@/widgets/shared/fps-data";

const RP = "plugins.RustPanel.RTSS.rtss.";
const IP = "plugins.InfoPanel.RTSS.rtss.";
const PM = "plugins.fps-plugin.fps.";

// Rust Panel's RTSS with a game running, as its Data API flattens it (a table's text is one line per row).
const RUST = {
  [`${RP}fps`]: "143.5 FPS",
  [`${RP}frametime`]: "6.97 ms",
  [`${RP}fps-low-1`]: "98.2 FPS",
  [`${RP}fps-low-0.1`]: "71 FPS",
  [`${RP}refresh-rate`]: "144 Hz",
  [`${RP}window-title`]: "Sample Game",
  [`${RP}gpu-name`]: "Synthetic GPU 8000",
  [`${RP}frametime-history`]: "6.90\n7.01\n16.35",
};
const INFO = { [`${IP}fps`]: "60 FPS", [`${IP}1% low fps`]: "48 FPS", [`${IP}current frame time`]: "16.6 ms", [`${IP}benchmark-mode`]: "Off" };
const PRESENT = { [`${PM}fps`]: "90 FPS", [`${PM}1% low`]: "70 FPS", [`${PM}0.1% low`]: "50 FPS", [`${PM}gpu utilization`]: "91 %" };

describe("fpsReader", () => {
  it("reads every role from Rust Panel's RTSS alone", () => {
    const r = fpsReader(RUST);
    expect(r.label).toBe("RTSS");
    expect(r.live("fps")).toBe(143.5);
    expect(r.live("frametime")).toBe(6.97);
    expect(r.live("low1")).toBe(98.2);
    expect(r.live("low01")).toBe(71);
    expect(r.live("refresh")).toBe(144);
    expect(r.text("windowTitle")).toBe("Sample Game");
    expect(r.text("gpuName")).toBe("Synthetic GPU 8000");
    expect(r.key("fps")).toBe(`${RP}fps`);
  });

  it("reads InfoPanel's RTSS alone, and has no 0.1% low for it", () => {
    const r = fpsReader(INFO);
    expect(r.live("fps")).toBe(60);
    expect(r.live("frametime")).toBe(16.6);
    expect(r.live("low1")).toBe(48);
    expect(r.live("low01")).toBeNaN();
    expect(r.text("benchmark")).toBe("Off");
    expect(r.history()).toEqual([]);
  });

  it("reads PresentMon alone, under its own alternative names", () => {
    const r = fpsReader(PRESENT);
    expect(r.label).toBe("PresentMon");
    expect(r.live("low1")).toBe(70);
    expect(r.live("low01")).toBe(50);
  });

  it("takes one plugin's numbers, never a mix: the top source's missing entry stays missing", () => {
    const r = fpsReader({ ...INFO, ...PRESENT, [`${RP}fps`]: "144 FPS" });
    expect(r.live("fps")).toBe(144);
    // PresentMon has 1% and 0.1% low entries, Rust Panel's source has no 1% low in this data: neither borrows them
    expect(r.live("low1")).toBeNaN();
    expect(r.live("low01")).toBeNaN();
  });

  it("an idle Rust Panel RTSS does not hide a live InfoPanel RTSS or PresentMon", () => {
    const idle = { [`${RP}fps`]: "0 FPS", [`${RP}status`]: "Nothing to capture", [`${RP}window-title`]: "" };
    expect(fpsReader({ ...idle, ...INFO }).live("fps")).toBe(60);
    expect(fpsReader({ ...idle, ...PRESENT }).label).toBe("PresentMon");
    // nothing live: the idle card still reads its own status
    expect(fpsReader(idle).text("status")).toBe("Nothing to capture");
  });

  it("InfoPanel's RTSS with PresentMon keeps PresentMon's 0.1% low, a reading the RTSS has no entry for", () => {
    const r = fpsReader({ ...INFO, ...PRESENT });
    expect(r.live("fps")).toBe(60);
    expect(r.live("low1")).toBe(48);
    expect(r.live("low01")).toBe(50);
  });

  it("a role the source has an entry for is never read from another plugin", () => {
    const r = fpsReader({ ...INFO, [`${IP}1% low fps`]: "0 FPS", ...PRESENT });
    expect(r.live("low1")).toBeNaN();
  });

  it("takes no fallback from an idle source", () => {
    expect(fpsReader({ [`${IP}fps`]: "0 FPS", [`${PM}fps`]: "0 FPS", [`${PM}0.1% low`]: "50 FPS" }).live("low01")).toBeNaN();
  });

  it("reads the PresentMon-only figures whichever plugin gives the frame rate", () => {
    expect(fpsReader({ ...INFO, ...PRESENT }).live("gpuUtil")).toBe(91);
    expect(fpsReader(INFO).live("gpuUtil")).toBeNaN();
  });

  it("tells a zero from nothing: live skips a zero, value keeps it", () => {
    const r = fpsReader({ [`${RP}fps`]: "0 FPS" });
    expect(r.live("fps")).toBeNaN();
    expect(r.value("fps")).toBe(0);
  });

  it("with no plugin, labels the card 'FPS' and tags Rust Panel's keys", () => {
    const r = fpsReader({});
    expect(r.label).toBe("FPS");
    expect(r.source).toBeUndefined();
    expect(r.live("fps")).toBeNaN();
    expect(r.key("fps")).toBe(`${RP}fps`);
  });

  it("leaves PresentMon out for a card that never read it", () => {
    expect(fpsReader(PRESENT, true).source).toBeUndefined();
    expect(fpsReader({ ...PRESENT, ...INFO }, true).source?.id).toBe("infopanel-rtss");
  });
});

describe("the frametime-history table", () => {
  it("reads the live shape: one frame time a line, oldest first", () => {
    expect(fpsReader(RUST).history()).toEqual([6.9, 7.01, 16.35]);
    expect(frameHistory("8.00\n16.35")).toEqual([8, 16.35]);
  });

  it("is parsed once per data object: the same reader, the same array", () => {
    const data = { ...RUST };
    expect(fpsReader(data)).toBe(fpsReader(data));
    expect(fpsReader(data).history()).toBe(fpsReader(data).history());
    expect(fpsReader(data, true)).not.toBe(fpsReader(data));
  });

  it("tolerates a unit, blank lines and a dash", () => {
    expect(frameHistory(["16.7 ms", "", "-", " 8.3 ms "].join(String.fromCharCode(10)))).toEqual([16.7, 8.3]);
  });

  it("is empty for an empty table ('-'), no entry or a plugin without one", () => {
    expect(frameHistory("-")).toEqual([]);
    expect(frameHistory("")).toEqual([]);
    expect(fpsReader({ [`${RP}fps`]: "0 FPS", [`${RP}frametime-history`]: "-" }).history()).toEqual([]);
    expect(fpsReader({ [`${RP}fps`]: "0 FPS" }).history()).toEqual([]);
    expect(fpsReader(INFO).history()).toEqual([]);
  });

  it("drops a row that is no frame time", () => {
    expect(frameHistory("7.1\nbad\n0\n8.2")).toEqual([7.1, 8.2]);
  });
});
