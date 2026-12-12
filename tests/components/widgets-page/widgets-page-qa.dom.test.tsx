// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QaServedContext } from "@/components/studio/qa-served";
import WidgetsPage from "@/components/widgets-page/widgets-page";

// The stage draws a real widget; the menu is what is tested here.
vi.mock("@/components/studio/add-preview", () => ({ WidgetStage: () => null }));

/** The page with nothing on the server, inside `wrap`. */
async function mount(wrap: (children: ReactNode) => ReactNode = (c) => c) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("[]")));
  const page = (
    <WidgetsPage
      bridge={{ toast: vi.fn(), config: { profiles: [] } } as never}
      onShowEdit={() => {}}
      onOpenSources={() => {}}
      tab="widgets"
      onTab={() => {}}
      onRequestHandled={() => {}}
      gauges={{} as never}
    />
  );
  const r = render(<>{wrap(page)}</>);
  await act(async () => {});
  return r;
}

describe("a built-in widget's More menu", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("offers Check in Widget QA in debug mode only, opening ?qa on the widget", async () => {
    const { unmount, container } = await mount();
    // the first built-in listed
    const tile = container.querySelector<HTMLElement>("[data-widget-card]")!;
    const id = tile.getAttribute("data-widget-card")!;
    fireEvent.click(tile);
    await act(async () => {});
    // its detail is open, with no menu
    expect(screen.getByRole("button", { name: "Duplicate as a recipe" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "More widget actions" })).toBeNull();
    unmount();
    const open = vi.fn(() => null);
    const shown = await mount((c) => <QaServedContext value={true}>{c}</QaServedContext>);
    vi.stubGlobal("open", open);
    fireEvent.click(shown.container.querySelector(`[data-widget-card="${id}"]`)!);
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "More widget actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Check in Widget QA" }));
    expect(open).toHaveBeenCalledWith(`${window.location.origin}/?qa&w=${id}`, "infopanel-qa");
  });
});
