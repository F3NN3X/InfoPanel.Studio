// @vitest-environment happy-dom
// A placed widget package (PackageWidget.tsx) while the server can't read its store, or that package: what is on screen stays, and one with
// nothing to draw yet asks until it can.
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// the guest runs in a worker; what it is given is what is tested here
vi.mock("@/widgets/scripted/ScriptedWidget", () => ({ default: (p: { source: string }) => <p data-testid="guest">{p.source}</p> }));

const ID = "plugin.me.clock";
const CLOCK = { id: ID, kind: "widget", title: "Clock", version: "1.0.0", origin: "import", manifestSha256: "a", trust: { state: "verified", signer: "themely", reason: null }, manifest: { title: "Clock", view: { script: "widget.js" } } };
const HELD = { id: ID, origin: "import", problems: ["widget.js: can't be read: Access is denied."], unreadable: true };
const DOWN = () => Response.json({ error: "can't be read", code: "store_unreadable" }, { status: 503 });

let list: () => Response;
let script: () => Response;
let store: typeof import("@/widgets/scripted/packages");
let PackageWidget: typeof import("@/widgets/scripted/PackageWidget").default;
beforeEach(async () => {
  vi.stubGlobal("fetch", async (url: string) => (url === "/api/packages" ? list() : url.endsWith("/widget.js") || url.endsWith("/recipe.json") ? script() : new Response(null, { status: 404 })));
  script = () => new Response("the clock");
  vi.resetModules();
  store = await import("@/widgets/scripted/packages");
  PackageWidget = (await import("@/widgets/scripted/PackageWidget")).default;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const read = () => act(() => store.refreshPackages());

describe("a placed widget package", () => {
  it("goes on with what it has while it can't be read, and when the whole store can't", async () => {
    list = () => Response.json([CLOCK]);
    render(<PackageWidget pkg={ID} data={{}} />);
    expect((await screen.findByTestId("guest")).textContent).toBe("the clock");
    for (const now of [() => Response.json([HELD]), DOWN]) {
      list = now;
      await read();
      expect(screen.getByTestId("guest").textContent).toBe("the clock");
    }
    // a refusal is one, and gone is gone
    list = () => Response.json([{ ...CLOCK, trust: { state: "revoked", signer: "themely", reason: "Themely pulled it" } }]);
    await read();
    expect(document.body.textContent).toContain("The package was refused: Themely pulled it");
    list = () => Response.json([]);
    await read();
    expect(document.body.textContent).toContain("This widget's package isn't installed.");
  });

  it.each([
    ["the store", DOWN],
    ["the package", () => Response.json([HELD])],
  ])("with nothing to draw yet says %s can't be read, and draws by itself once it can", async (_, now) => {
    list = now;
    render(<PackageWidget pkg={ID} data={{}} />);
    await waitFor(() => expect(document.body.textContent).toContain("Its package can't be read right now"));
    expect(document.body.textContent).not.toMatch(/refused|isn't installed/);
    list = () => Response.json([CLOCK]);
    expect((await screen.findByTestId("guest", undefined, { timeout: store.UNPACKED_POLL_MS * 2 })).textContent).toBe("the clock");
  });

  it.each([
    ["the server fails", DOWN],
    ["there is no network", () => Promise.reject(new TypeError("no network")) as never],
  ])("whose script can't be read though the list can (%s) draws by itself once it can", async (_, now) => {
    list = () => Response.json([CLOCK]);
    script = now;
    render(<PackageWidget pkg={ID} data={{}} />);
    await waitFor(() => expect(document.body.textContent).toContain("Its package can't be read right now"));
    script = () => new Response("the clock");
    expect((await screen.findByTestId("guest", undefined, { timeout: store.UNPACKED_POLL_MS * 2 })).textContent).toBe("the clock");
  });

  it("whose recipe can't be read though the list can isn't refused, and is read again", async () => {
    list = () => Response.json([{ ...CLOCK, manifest: { title: "Clock", view: { recipe: "recipe.json" } } }]);
    script = DOWN;
    render(<PackageWidget pkg={ID} data={{}} />);
    await waitFor(() => expect(document.body.textContent).toContain("Its package can't be read right now"));
    script = () => new Response("not json");
    await waitFor(() => expect(document.body.textContent).toContain("is not JSON"), { timeout: store.UNPACKED_POLL_MS * 2 });
  });

  it("whose script the store says isn't there says so", async () => {
    list = () => Response.json([CLOCK]);
    script = () => new Response(null, { status: 404 });
    render(<PackageWidget pkg={ID} data={{}} />);
    await waitFor(() => expect(document.body.textContent).toContain("widget.js: HTTP 404"));
  });
});
