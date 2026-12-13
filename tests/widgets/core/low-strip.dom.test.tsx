// @vitest-environment happy-dom
// The low-strip branch (a card under 56 px high: one short grid row) of each widget that draws a priority row: the room decides what
// stays. The alert is kept at any room; the lowest priority goes first.
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import BottleneckLens from "@/widgets/bottleneck-lens/BottleneckLens";
import Clock from "@/widgets/clock/Clock";
import GameSpotlight from "@/widgets/game-spotlight/GameSpotlight";
import { CompactView } from "@/widgets/core/views";
import KpiTiles from "@/widgets/kpi-tiles/KpiTiles";
import Vitals from "@/widgets/kpi-tiles/Vitals";
import Timer from "@/widgets/timer/Timer";
import { timer } from "@/lib/timer";
import RadialClockStack from "@/widgets/radial-clock-stack/RadialClockStack";
import { fixtureSensors } from "@/widgets/__fixtures__";
import { toFlat } from "@/widgets/shared/data-adapter";

const rect = (width: number) => ({ width, height: 0, top: 0, left: 0, right: width, bottom: 0, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;

/** Draws `ui` in a 42 px high card and lays its priority rows out: an item is 10 px a character, a row `room` px wide. */
function strip(ui: React.ReactElement, room: number, [w, h]: readonly [number, number] = [800, 42]) {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private cb: ResizeObserverCallback) {}
      observe(el: Element) {
        this.cb([{ target: el, contentRect: { width: w, height: h }, borderBoxSize: [{ inlineSize: w, blockSize: h }] } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return rect(this.hasAttribute("data-ip-item") ? (this.textContent ?? "").length * 10 : room);
  });
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockImplementation(() => [rect(room)] as unknown as DOMRectList);
  return render(ui).container;
}
const row = (c: HTMLElement) => c.querySelector("[data-ip-item]")!.parentElement!;
const shown = (c: HTMLElement) => [...row(c).children].filter((e) => e.hasAttribute("data-ip-item") && !e.hasAttribute("data-qa-measure")).map((e) => e.textContent);
const dropped = (c: HTMLElement) => [...row(c).children].filter((e) => e.hasAttribute("data-qa-measure")).map((e) => e.textContent);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const data = toFlat(fixtureSensors());
const kept = (c: HTMLElement) => shown(c).map((t) => t ?? "");

describe("Clock", () => {
  it("drops the date, and keeps the time (cut) in a row with no room", () => {
    expect(shown(strip(<Clock data={data} />, 2000))).toHaveLength(2);
    cleanup();
    const c = strip(<Clock data={data} />, 100);
    expect(kept(c)).toEqual([expect.stringMatching(/^\d\d:\d\d$/)]);
    expect(dropped(c)).toEqual([expect.stringContaining(",")]);
    cleanup();
    const none = strip(<Clock data={data} />, 0);
    expect(shown(none)).toHaveLength(1);
    expect(row(none).querySelector("[data-ip-cut]")).not.toBeNull();
  });
});

describe("KpiTiles", () => {
  it("drops the last tile first, and keeps the first tile in a row with no room", () => {
    expect(dropped(strip(<KpiTiles data={data} />, 2000))).toEqual([]);
    cleanup();
    expect(dropped(strip(<KpiTiles data={data} />, 300))).toEqual([expect.stringContaining("Download")]);
    cleanup();
    const none = strip(<KpiTiles data={data} />, 0);
    expect(kept(none)).toEqual([expect.stringContaining("CPU")]);
    expect(dropped(none)).toHaveLength(3);
  });
});

describe("Vitals", () => {
  it("keeps a metric at its crit tone, then the first in the order given, and drops the last first", () => {
    expect(dropped(strip(<Vitals data={data} />, 2000))).toEqual([]);
    cleanup();
    // GPU is at 90 %: crit, so an alert
    const some = strip(<Vitals data={data} />, 130);
    expect(kept(some)).toEqual([expect.stringContaining("CPU"), expect.stringContaining("GPU")]);
    expect(dropped(some)).toEqual([expect.stringContaining("RAM"), expect.stringContaining("Net")]);
    cleanup();
    const none = strip(<Vitals data={data} />, 0);
    expect(kept(none)).toEqual([expect.stringContaining("GPU")]);
    expect(dropped(none)).toHaveLength(3);
  });
});

describe("RadialClockStack", () => {
  it("draws its row in a card with no room beside the rings (no estimate guards it), the day ring kept", () => {
    expect(dropped(strip(<RadialClockStack data={data} />, 2000))).toEqual([]);
    cleanup();
    const some = strip(<RadialClockStack data={data} />, 100);
    expect(kept(some)).toEqual([expect.stringContaining("Day")]);
    expect(dropped(some)).toEqual([expect.stringContaining("Year")]);
    cleanup();
    const none = strip(<RadialClockStack data={data} />, 0);
    expect(kept(none)).toEqual([expect.stringContaining("Day")]);
    expect(row(none).querySelector("[data-ip-cut]")).not.toBeNull();
  });
});

describe("GameSpotlight's ticker", () => {
  // a card of 80 px is past the one-row strip (56 px), where the ticker draws its status, logo and pills
  const tall = [800, 80] as const;

  it("drops the achievements ring before the session time (the row takes 0.4 of its parent)", () => {
    const playing = { ...data, "plugins.InfoPanel.SteamAPI.SteamAPI-Session.current-session-time": "1:23:45" };
    expect(kept(strip(<GameSpotlight data={playing} layout="ticker" />, 300, tall))).toEqual(["1:23:45", "78"]);
    cleanup();
    const tight = strip(<GameSpotlight data={playing} layout="ticker" />, 200, tall);
    expect(kept(tight)).toEqual(["1:23:45"]);
    expect(dropped(tight)).toEqual(["78"]);
  });

  it("names the game in a one-row strip, where the ticker has no room for a logo", () => {
    const playing = { ...data, "plugins.InfoPanel.SteamAPI.SteamAPI-Session.current-game": "ARC Raiders", "plugins.InfoPanel.SteamAPI.SteamAPI-Session.current-session-time": "1:23:45" };
    expect(kept(strip(<GameSpotlight data={playing} layout="ticker" />, 400))[0]).toBe("ARC Raiders");
  });
});

describe("GameSpotlight's one-row strip (a 1x1 or 2x1: too narrow for the ticker)", () => {
  const steam = (k: string) => `plugins.InfoPanel.SteamAPI.SteamAPI-${k}`;
  const live = { ...Object.fromEntries(Object.entries(data).filter(([k]) => !/\.(fps-plugin|RTSS)\./.test(k) && !k.includes("RustPanel.FPS"))), [steam("Session.current-game")]: "ARC Raiders", [steam("Session.current-session-time")]: "1:23:45", "plugins.RustPanel.RTSS.rtss.fps": "144" };
  const mini = [200, 42] as const;

  it("names the game, then the fps and the session time where they fit, the session time going first", () => {
    expect(kept(strip(<GameSpotlight data={live} layout="hero" />, 300, mini))).toEqual(["ARC Raiders", "144 fps", "1:23:45"]);
    cleanup();
    const tight = strip(<GameSpotlight data={live} layout="hero" />, 200, mini);
    expect(kept(tight)).toEqual(["ARC Raiders", "144 fps"]);
    expect(dropped(tight)).toEqual(["1:23:45"]);
  });

  it("says it is idle with no game, not that one is being played", () => {
    const idle = { ...live, [steam("Session.current-game")]: "" };
    expect(kept(strip(<GameSpotlight data={idle} layout="hero" />, 300, mini))[0]).toBe("Not playing");
  });

  it("draws no session item for an empty session time", () => {
    const none = { ...live, [steam("Session.current-session-time")]: "" };
    const c = strip(<GameSpotlight data={none} layout="hero" />, 300, mini);
    expect(kept(c)).toEqual(["ARC Raiders", "144 fps"]);
    expect(row(c).querySelectorAll("[data-ip-item]")).toHaveLength(2);
  });
});

describe("BottleneckLens' stat row", () => {
  const names = { fps: "Framerate", temp: "GPU Core", load: "GPU Core", throttle: "Thermal Throttling (Core)" };
  const gpu = (throttle: boolean) => ({ fps: "144 FPS", temp: "70 °C", load: "60 %", throttle: throttle ? "1 Yes/No" : "0 Yes/No" });
  const roomy = [800, 600] as const;

  it("drops the lowest priority first: the temperature, then the frame rate", () => {
    const c = strip(<BottleneckLens data={gpu(false)} names={names} />, 200, roomy);
    expect(kept(c)).toEqual(["144 fps", "No throttle"]);
    expect(dropped(c)).toEqual(["70 °C GPU"]);
  });

  it("never drops an active throttle", () => {
    const c = strip(<BottleneckLens data={gpu(true)} names={names} />, 100, roomy);
    expect(kept(c)).toEqual(["Thermal throttle"]);
    expect(dropped(c)).toEqual(["144 fps", "70 °C GPU"]);
  });
});

describe("the summary view's one-row strip", () => {
  const view = <CompactView c={{ label: "Disk I/O", value: 24, unit: "%", kind: "bar", pct: 24 }} shape="strip" w={156} h={42} />;

  it("keeps the figure and drops a label that has no room beside it, where it would be cut to a stub", () => {
    const c = strip(view, 60, [156, 42]);
    expect(kept(c)).toEqual([expect.stringContaining("24")]);
    expect(dropped(c)).toEqual([expect.stringContaining("Disk I/O")]);
  });

  it("keeps the label where there is room", () => {
    expect(dropped(strip(view, 400, [156, 42]))).toEqual([]);
  });
});

describe("a running Timer's one-row strip", () => {
  it("keeps the clock first, then Pause and Stop, and drops the caption before them", () => {
    timer.dispatch({ type: "start", minutes: 5, label: "Tea" });
    try {
      const c = strip(<Timer data={data} />, 2000);
      expect(kept(c)[0]).toMatch(/^\d+:\d\d$/);
      expect(c.querySelector('[aria-label="Pause"]')).not.toBeNull();
      cleanup();
      const tight = strip(<Timer data={data} />, 0);
      expect(kept(tight)).toEqual([expect.stringMatching(/^\d+:\d\d$/)]);
      expect(dropped(tight).length).toBe(3);
    } finally {
      timer.dispatch({ type: "stop" });
    }
  });
});
