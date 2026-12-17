// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { inSlices, sandboxReady, slices } from "@/lib/profile-shot";

// How a page is copied for its thumbnail: in slices the window can draw and answer between, and never short of a part that went in a pause.

afterEach(() => document.body.replaceChildren());

const here = { ready: () => true, still: () => true };

const add = (attrs: Record<string, string> = {}) => {
  const el = document.createElement("div");
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
  document.body.append(el);
  return el;
};

describe("the slices of a copy", () => {
  it("goes on at once within a slice, and pauses once it is used up", async () => {
    let at = 0;
    const pause = vi.fn(async () => {});
    const hooks = slices(here, () => at, pause);
    hooks.filter(add());
    at = 9;
    await hooks.onCloneEachNode();
    expect(pause).not.toHaveBeenCalled();
    at = 10;
    await hooks.onCloneEachNode();
    expect(pause).toHaveBeenCalledTimes(1);
    // the next slice counts from the end of the pause
    at = 19;
    await hooks.onCloneEachNode();
    expect(pause).toHaveBeenCalledTimes(1);
  });

  it("never pauses in a hidden window, whose timers run once a second", async () => {
    let at = 0;
    const pause = vi.fn(async () => {});
    const hooks = slices(here, () => at, pause);
    at = 10;
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    await hooks.onCloneEachNode();
    expect(pause).not.toHaveBeenCalled();
    hidden.mockRestore();
    await hooks.onCloneEachNode();
    expect(pause).toHaveBeenCalledTimes(1);
  });

  it("ends when the page shows something else after a pause, and that is not tried again", async () => {
    const take = vi.fn(async () => {
      let at = 0;
      const hooks = slices({ ...here, still: () => false }, () => at, async () => {});
      hooks.filter(add());
      at = 10;
      await hooks.onCloneEachNode();
    });
    await expect(inSlices(take)).rejects.toThrow("something else");
    expect(take).toHaveBeenCalledTimes(1);
  });

  it("stays paused until the library's frame has loaded", async () => {
    let at = 0;
    let pauses = 0;
    const hooks = slices({ ...here, ready: () => pauses === 3 }, () => at, async () => void pauses++);
    at = 10;
    await hooks.onCloneEachNode();
    expect(pauses).toBe(3);
  });

  it("takes that frame as ready when there is none, and else only once it is complete and has a body", () => {
    const frame = (contentDocument: unknown) => ({ contentDocument }) as HTMLIFrameElement;
    expect(sandboxReady(undefined)).toBe(true);
    expect(sandboxReady(frame(null))).toBe(true);
    expect(sandboxReady(frame({ readyState: "loading", body: null }))).toBe(false);
    expect(sandboxReady(frame({ readyState: "complete", body: null }))).toBe(false);
    expect(sandboxReady(frame({ readyState: "complete", body: {} }))).toBe(true);
  });

  it("refuses to go on when the node it stands at went during the pause, also one the shot leaves out", async () => {
    for (const el of [add(), add({ "data-shot-skip": "" })]) {
      let at = 0;
      const hooks = slices(here, () => at, async () => el.remove());
      expect(hooks.filter(el)).toBe(!el.hasAttribute("data-shot-skip"));
      at = 10;
      await expect(hooks.onCloneEachNode()).rejects.toThrow("the page changed");
    }
  });
});

describe("a copy in slices", () => {
  /** A copy during which the page changes while it is paused, `times` times. */
  const copy = (times: number) => {
    const tries: boolean[] = [];
    const take = async (sliced: boolean) => {
      tries.push(sliced);
      if (!sliced) return "picture";
      let at = 0;
      const el = add();
      const hooks = slices(here, () => at, async () => void (tries.length <= times && el.remove()));
      hooks.filter(el);
      at = 10;
      await hooks.onCloneEachNode();
      return "picture";
    };
    return { tries, take };
  };

  it("starts over when the page changed, and after four tries copies it in one go", async () => {
    const once = copy(1);
    expect(await inSlices(once.take)).toBe("picture");
    expect(once.tries).toEqual([true, true]);
    const always = copy(9);
    expect(await inSlices(always.take)).toBe("picture");
    expect(always.tries).toEqual([true, true, true, true, false]);
  });

  it("hands on any other error at once", async () => {
    const take = vi.fn(async () => {
      throw new Error("no canvas");
    });
    await expect(inSlices(take)).rejects.toThrow("no canvas");
    expect(take).toHaveBeenCalledTimes(1);
  });
});
