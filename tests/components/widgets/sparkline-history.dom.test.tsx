// @vitest-environment happy-dom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WidgetView } from "@/components/widgets/WidgetView";
import type { Widget } from "@/lib/layout";
import type { SensorMap } from "@/modules/types";

// A panel's sparkline opens with the past the server recorded for its key (GET /api/history), before the live value; with
// no history (none recorded, an older server, no answer) it starts from the live value alone, as it always did.

const widget: Widget = { id: "w", kind: "sparkline", visible: true, sensor: "cpu.load", history: 10 };
const sensors: SensorMap = { "cpu.load": { value: 50, unit: "%" } };
/** The graph's stroke: its point count (0 when nothing is drawn yet). */
const drawn = (c: HTMLElement) => c.querySelectorAll("polyline")[1]?.getAttribute("points")?.split(" ").length ?? 0;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a sparkline's recorded past", () => {
  it("draws before the live value, which stays the one shown", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) => new Response(JSON.stringify({ enabled: true, series: { "cpu.load": [[1, 10], [2, 20], [3, 30]] } })));
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(<WidgetView widget={widget} sensors={sensors} />);
    await waitFor(() => expect(drawn(container)).toBe(4));
    const asked = new URL(String(fetchMock.mock.calls[0]?.[0]), "http://x").searchParams;
    expect(asked.get("points")).toBe("10");
    expect(Number(asked.get("to"))).toBeLessThanOrEqual(Date.now() - 1000);
    expect(container.querySelector(".wp-value")?.textContent).toBe("50");
  });

  it("starts from the live value alone when the server has none", async () => {
    const fetchMock = vi.fn(async () => new Response("", { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(<WidgetView widget={widget} sensors={sensors} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await Promise.resolve();
    expect(drawn(container)).toBe(0);
    expect(container.querySelector(".wp-value")?.textContent).toBe("50");
  });
});
