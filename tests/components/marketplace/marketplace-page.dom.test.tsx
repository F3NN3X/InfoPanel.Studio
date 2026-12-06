// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MarketplacePage from "@/components/marketplace/marketplace-page";
import type { StudioBridge } from "@/components/library/library-actions";
import { ToastProvider } from "@/components/ui/toast-provider";

const LISTING = {
  id: "plugin.alice.gpu",
  kind: "widget",
  title: "GPU temperatures",
  author: { login: "alice", verified: true },
  latest: "1.0.0",
  offered: "1.0.0",
  installed: null,
  origin: null,
  state: null,
  fromMarketplace: false,
  update: false,
  newGrants: [],
  versions: [{ version: "1.0.0", minAppVersion: null, reviewLevel: "reviewed", grants: ["sensors:libre.", "host:https://api.example.com"], size: 13982 }],
  pulled: [],
  stats: { downloads: 1200, rating: { average: 4.5, count: 8 }, price: 0, isFree: true, shortDescription: "Temperatures at a glance.", releasedAt: "2026-11-30T00:00:00Z" },
};

/** A stand-in for the app's server: the marketplace routes as marketplace.rs answers them. */
function server(install: (body: string) => Response, packages: unknown[] = [LISTING]) {
  const calls: { url: string; method: string; body?: string }[] = [];
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "Content-Type": "application/json" } });
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ url, method, body: typeof init?.body === "string" ? init.body : undefined });
    if (url.startsWith("/api/marketplace/details")) return json({ id: LISTING.id, description: "Your GPU's temperatures.", isFree: true, price: 0, author: { name: "Alice", url: null }, versions: [], url: "https://themely.dev/product/gpu" });
    if (url === "/api/marketplace/account" && method === "GET") return json({ configured: true, signedIn: false, expiresAt: null, pending: null });
    if (url === "/api/marketplace/account/signin")
      return json({ configured: true, signedIn: false, expiresAt: null, pending: { userCode: "BCDF-2345", verificationUri: "https://themely.dev/device", verificationUriComplete: null, expiresAt: "2026-11-30T12:10:00Z", interval: 5 } });
    if (url === "/api/marketplace/install") return install(String(init?.body));
    if (url.startsWith("/api/marketplace")) return json({ configured: true, appVersion: "1.4.0", current: true, sequence: 2, autoUpdate: true, lastCheck: null, signedIn: false, packages });
    if (url === "/api/packages") return json([]);
    return json({}, 404);
  });
  vi.stubGlobal("fetch", fetch);
  return calls;
}

const bridge = { profile: { name: "Desk", placements: [] }, updateProfile: vi.fn(), select: vi.fn() } as unknown as StudioBridge;

function page() {
  return render(
    <ToastProvider>
      <MarketplacePage bridge={bridge} onShowEdit={vi.fn()} />
    </ToastProvider>,
  );
}

describe("the Marketplace page", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it("lists the catalog, shows a package's permissions, and asks before it installs", async () => {
    const calls = server(() => new Response(JSON.stringify({ id: LISTING.id, version: "1.0.0" }), { status: 200 }));
    page();
    expect(await screen.findByRole("heading", { name: "GPU temperatures" })).toBeTruthy();
    expect(await screen.findByText("Your GPU's temperatures.")).toBeTruthy();
    expect(screen.getAllByText("Reach https://api.example.com from the app's server").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "Install 1.0.0" }));
    expect(await screen.findByText("Install GPU temperatures?")).toBeTruthy();
    expect(calls.some((c) => c.url === "/api/marketplace/install")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Install" }));
    await waitFor(() => expect(calls.some((c) => c.url === "/api/marketplace/install" && c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.url === "/api/marketplace/install")?.body).toBe(JSON.stringify({ id: LISTING.id, version: "1.0.0" }));
  });

  it("switches between list and grid, and highlights the popular", async () => {
    server(() => new Response("{}"));
    page();
    expect(await screen.findByTestId("popular-row")).toBeTruthy();
    expect(screen.getAllByTestId("popular-badge").length).toBeGreaterThan(0);
    expect(screen.getAllByTestId("listing").length).toBe(1);
    fireEvent.click(screen.getByRole("radio", { name: "Grid view" }));
    expect(screen.getByRole("list", { name: "Packages" }).getAttribute("data-layout")).toBe("grid");
    expect(localStorage.getItem("studio.marketplace.layout")).toBe("grid");
    fireEvent.change(screen.getByLabelText("Sort by"), { target: { value: "downloads" } });
    expect(localStorage.getItem("studio.marketplace.sort")).toBe("downloads");
    expect(screen.getAllByText("1.2k").length).toBeGreaterThan(0);
  });

  it("drops a listing of a kind it doesn't install, even a popular one, instead of calling it a widget", async () => {
    const plugin = { ...LISTING, id: "f3nn3x.themely.fps", kind: "plugin", title: "FPS plugin", stats: { ...LISTING.stats, downloads: 9000 } };
    server(() => new Response("{}"), [plugin, LISTING]);
    page();
    expect(await screen.findByRole("heading", { name: "GPU temperatures" })).toBeTruthy();
    expect(screen.getAllByTestId("listing").length).toBe(1);
    expect(screen.queryByText("FPS plugin")).toBeNull();
  });

  it("starts the Themely sign-in when a paid download needs it", async () => {
    server(() => new Response(JSON.stringify({ error: "This package is paid: sign in to Themely to download it", code: "sign_in" }), { status: 401 }));
    page();
    fireEvent.click(await screen.findByRole("button", { name: "Install 1.0.0" }));
    fireEvent.click(await screen.findByRole("button", { name: "Install" }));
    expect(await screen.findByTestId("device-code")).toBeTruthy();
    expect(screen.getByTestId("device-code").textContent).toBe("BCDF-2345");
    expect(screen.getByRole("link", { name: /Open themely\.dev/ }).getAttribute("href")).toBe("https://themely.dev/device");
  });

  it("opens the Developer section to test a local folder", async () => {
    const calls = server(() => new Response("{}"));
    page();
    await screen.findByRole("heading", { name: "GPU temperatures" });
    await act(async () => fireEvent.click(screen.getByRole("radio", { name: "Developer" })));
    expect(screen.getByTestId("developer-panel")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Package folder path"), { target: { value: "/home/me/my-widget" } });
    fireEvent.click(screen.getByRole("button", { name: "Load" }));
    await waitFor(() => expect(calls.some((c) => c.url === "/api/packages/unpacked" && c.body === JSON.stringify({ path: "/home/me/my-widget" }))).toBe(true));
  });
});
