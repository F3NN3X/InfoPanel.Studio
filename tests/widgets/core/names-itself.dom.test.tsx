// @vitest-environment happy-dom
// A tui card in a low strip drops its title where the widget names itself (`namesItself`). A widget passes it only where its own low
// layout carries a name: Timer's low strip does (idle: the word Timer beside the chips; running: the clock, its buttons and its caption), Frame histogram's idle box and Meter bridge's names-off ladders do not.
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fixtureSensors } from "@/widgets/__fixtures__";
import FrameHistogram from "@/widgets/frame-histogram/FrameHistogram";
import MeterBridge from "@/widgets/meter-bridge/MeterBridge";
import Timer from "@/widgets/timer/Timer";

// happy-dom lays nothing out: every observed element reports this size, once, as it is observed.
const stubBox = (w: number, h: number) =>
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private cb: ResizeObserverCallback) {}
      observe(el: Element) {
        this.cb([{ target: el, borderBoxSize: [{ inlineSize: w, blockSize: h }], contentRect: { width: w, height: h } } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
      unobserve() {}
      disconnect() {}
    },
  );
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
// the sensor store opens its stream on first use
(globalThis as { EventSource?: unknown }).EventSource = class {
  close() {}
  addEventListener() {}
};

const sensors = fixtureSensors() as never;
const titleDrawn = (c: HTMLElement) => [...c.querySelectorAll('[data-part="header"]')].some((e) => !e.classList.contains("sr-only"));
const lowTui = (node: React.ReactElement) => {
  stubBox(315, 42);
  return render(node).container;
};

describe("namesItself in a tui low strip", () => {
  it("Timer drops its title, where its idle low strip is the word Timer beside the chips", () => {
    const c = lowTui(<Timer data={sensors} skin="tui" />);
    expect(titleDrawn(c)).toBe(false);
    expect(c.querySelector('[data-part="body"]')?.textContent).toContain("Timer");
  });

  it("Frame histogram keeps its title while idle: the empty box does not say what the widget is", () => {
    expect(titleDrawn(lowTui(<FrameHistogram data={{} as never} skin="tui" />))).toBe(true);
  });

  it("Meter bridge keeps its title with the channel names off, and drops it with them on", () => {
    expect(titleDrawn(lowTui(<MeterBridge data={sensors} skin="tui" showName={false} />))).toBe(true);
    cleanup();
    expect(titleDrawn(lowTui(<MeterBridge data={sensors} skin="tui" showName />))).toBe(false);
  });
});
