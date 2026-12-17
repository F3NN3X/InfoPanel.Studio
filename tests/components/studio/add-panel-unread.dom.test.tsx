// @vitest-environment happy-dom
// The Add panel over lists the server couldn't give (stored widgets, packages): it says so, keeps the rows it has, and both its Try again
// and the next good answer bring them up to date.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// the widget registry is most of what a test here waits for: loaded once with the file, each test's fresh copy takes a fraction of it
import "@/components/studio/add-panel";
import "@/components/studio/use-add-panel";
import { defaultConfig } from "@/lib/layout";

const CLOCK = { id: "plugin.me.clock", kind: "widget", title: "My clock", version: "1.0.0", origin: "import", manifestSha256: "a", trust: { state: "verified", signer: "themely", reason: null }, manifest: { title: "My clock", category: "Packages", view: { script: "widget.js" } } };
const LATER = { ...CLOCK, id: "plugin.me.later", title: "Came later", manifest: { ...CLOCK.manifest, title: "Came later" } };
const DOWN = () => Response.json({ error: "can't be read", code: "store_unreadable" }, { status: 503 });
const NOTICE = "Couldn't read your installed widgets";

let widgets: () => Response;
let packages: () => Response;
let asked: number;
let useAddPanel: typeof import("@/components/studio/use-add-panel").useAddPanel;
let AddPanel: typeof import("@/components/studio/add-panel").AddPanel;
beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  asked = 0;
  vi.stubGlobal("fetch", async (url: string) => {
    if (url !== "/api/widgets" && url !== "/api/packages") return new Response(null, { status: 404 });
    asked++;
    return url === "/api/widgets" ? widgets() : packages();
  });
  vi.resetModules();
  ({ useAddPanel } = await import("@/components/studio/use-add-panel"));
  ({ AddPanel } = await import("@/components/studio/add-panel"));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const config = defaultConfig();
function Host() {
  const add = useAddPanel({ config, addFromPanel: () => null, undo: () => {} });
  return <AddPanel catalog={add.catalog} unread={add.unread} onRetry={add.retry} recent={[]} onClearTarget={() => {}} onAdd={() => {}} onRenamePreset={() => {}} onDeletePreset={() => {}} density="comfortable" previewOnHover={false} />;
}
const has = (name: string) => {
  fireEvent.change(screen.getByRole("combobox"), { target: { value: name } });
  return screen.queryAllByText(name).length > 0;
};
const notice = () => screen.queryByRole("status")?.textContent ?? "";

describe("the Add panel over lists that couldn't be read", () => {
  it.each(["widgets", "packages"])("says so for the %s, keeps its rows, and is right again after Try again", async (which) => {
    widgets = () => Response.json([]);
    packages = () => Response.json([CLOCK]);
    render(<Host />);
    await waitFor(() => expect(has("My clock")).toBe(true));
    expect(notice()).toBe("");

    if (which === "widgets") widgets = DOWN;
    else packages = DOWN;
    const store = await import("@/widgets/recipe/use-recipes");
    const pkgs = await import("@/widgets/scripted/packages");
    await act(async () => {
      await pkgs.refreshPackages();
      store.reloadRecipes();
    });
    await waitFor(() => expect(notice()).toContain(NOTICE));
    expect(has("My clock")).toBe(true);

    widgets = () => Response.json([]);
    packages = () => Response.json([CLOCK, LATER]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(notice()).toBe(""));
    await waitFor(() => expect(has("Came later")).toBe(which === "packages"));
    expect(has("My clock")).toBe(true);
  });

  it("clears by itself once the lists can be read, without asking all the time", async () => {
    widgets = packages = DOWN;
    render(<Host />);
    await waitFor(() => expect(notice()).toContain(NOTICE));
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(asked).toBeLessThan(40);
    widgets = () => Response.json([]);
    packages = () => Response.json([CLOCK]);
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    await waitFor(() => expect(notice()).toBe(""));
    await waitFor(() => expect(has("My clock")).toBe(true));
    const n = asked;
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(asked).toBe(n);
  });
});
