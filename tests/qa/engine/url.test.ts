import { describe, expect, it } from "vitest";
import { DEFAULT_PANEL } from "@/qa/engine/panel";
import { DEFAULT_QA_URL, formatQaUrl, parseQaUrl, type QaUrl } from "@/qa/engine/url";

describe("qa engine url", () => {
  it("writes the defaults as ?qa alone and reads ?qa as the defaults", () => {
    expect(formatQaUrl(DEFAULT_QA_URL)).toBe("?qa");
    expect(parseQaUrl("?qa")).toEqual(DEFAULT_QA_URL);
  });

  it("round-trips every param", () => {
    const u: QaUrl = {
      w: "CpuMonitor",
      canvas: "screen",
      panel: { width: 1920, height: 550, cols: 12, rows: 12, gap: 4, padding: 2 },
      look: "theme.f3nn3x.cyberspec",
      variant: "crimson",
      data: "stress",
      layout: "my-default",
      page: 3,
      spans: [[2, 1], [4, 2]],
      classic: true,
      free: [360, 228],
      sel: "overflow-0a1b2c3d",
    };
    const text = formatQaUrl(u);
    expect(text).toBe("?qa&w=CpuMonitor&canvas=screen&panel=1920x550/12x12/4,2&look=theme.f3nn3x.cyberspec&variant=crimson&data=stress&layout=my-default&page=3&spans=2x1,4x2&sizes=classic&free=360x228&sel=overflow-0a1b2c3d");
    expect(parseQaUrl(text)).toEqual(u);
    expect(formatQaUrl(parseQaUrl(text))).toBe(text);
  });

  it("round-trips a key with odd characters as the selection", () => {
    const u = { ...DEFAULT_QA_URL, sel: "CpuMonitor@zone:a b&c" };
    expect(parseQaUrl(formatQaUrl(u))).toEqual(u);
  });

  it("reads a preset panel by its size and writes it in full", () => {
    const u = parseQaUrl("?qa&panel=1024x600");
    expect(u.panel).toEqual(DEFAULT_PANEL);
    expect(formatQaUrl(u)).toBe("?qa&panel=1024x600/12x6");
  });

  it("drops what it cannot read to its default", () => {
    expect(parseQaUrl("?qa&canvas=surfaces").canvas).toBe("surfaces");
    expect(formatQaUrl(parseQaUrl("?qa&w=Clock&canvas=surfaces"))).toBe("?qa&w=Clock&canvas=surfaces");
    // the app's surfaces entry is the canvas, whatever canvas the address says
    expect(parseQaUrl("?qa&w=AppSurfaces&canvas=free")).toMatchObject({ w: "AppSurfaces", canvas: "surfaces" });
    const u = parseQaUrl("?qa&canvas=grid&panel=10x10/1x1&data=nope&page=0&spans=0x0&free=1x1");
    expect(u).toEqual(DEFAULT_QA_URL);
    expect(u).not.toHaveProperty("panel");
    expect(u).not.toHaveProperty("free");
  });

  it("hands out its own copy of the default spans", () => {
    const u = parseQaUrl("?qa");
    u.spans.push([9, 9]);
    expect(parseQaUrl("?qa")).toEqual(DEFAULT_QA_URL);
    expect(formatQaUrl(parseQaUrl("?qa"))).toBe("?qa");
  });

  it("reads no spans as the sizes that suit the panel, and sizes=classic as the old list", () => {
    expect(parseQaUrl("?qa&spans=").spans).toEqual([]);
    expect(parseQaUrl("?qa&spans=").classic).toBe(false);
    expect(parseQaUrl("?qa&sizes=classic").classic).toBe(true);
    expect(parseQaUrl("?qa&sizes=other").classic).toBe(false);
    expect(formatQaUrl({ ...DEFAULT_QA_URL, classic: true })).toBe("?qa&sizes=classic");
  });

  it("leaves the cut overrides out", () => {
    expect(parseQaUrl("?qa&ws=%7B%7D&wdata=Clock:empty")).toEqual(DEFAULT_QA_URL);
  });
});
