// @vitest-environment happy-dom
// `atRest`: what the theme import check measures is read in the task that finds no pack's motion on the page, never in a glitch.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { atRest } from "@/qa/engine/settle";

describe("a read at rest", () => {
  let number: HTMLElement;
  const glitching = () => number.hasAttribute("data-mo-glitch");
  /** A glitch from `from` to `to` ms. */
  const glitch = (from: number, to: number) => {
    setTimeout(() => number.setAttribute("data-mo-glitch", ""), from);
    setTimeout(() => number.removeAttribute("data-mo-glitch"), to);
  };
  beforeEach(() => {
    vi.useFakeTimers();
    number = document.body.appendChild(document.createElement("span"));
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it("reads at once on a page at rest", async () => {
    expect(await atRest(() => "read")).toBe("read");
  });

  it("waits out a glitch that runs, and the one right behind it", async () => {
    number.setAttribute("data-mo-glitch", "");
    glitch(140, 290);
    setTimeout(() => number.removeAttribute("data-mo-glitch"), 120);
    const read = atRest(() => ({ glitching: glitching(), at: Date.now() }));
    const from = Date.now();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await read).toEqual({ glitching: false, at: from + 300 });
  });

  it("reads a page that never rests all the same, after its limit", async () => {
    number.setAttribute("data-mo-glitch", "");
    const read = atRest(glitching, 500);
    await vi.advanceTimersByTimeAsync(600);
    expect(await read).toBe(true);
  });
});
