// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MarketplacePage from "@/components/marketplace/marketplace-page";
import type { StudioBridge } from "@/components/library/library-actions";
import { ToastProvider } from "@/components/ui/toast-provider";
import { bodyReads } from "../../setup/body-reads";

const { settled } = bodyReads(act);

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
function server(install: (body: string) => Response, packages: unknown[] = [LISTING], opts: { updates?: unknown; lastCheck?: unknown; lastGoodCheck?: unknown; remove?: () => Response; waiting?: string; down?: boolean } = {}) {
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
    if (url === "/api/marketplace/updates") return json(opts.updates ?? { at: "2026-11-30T12:00:00Z", results: [], summary: { checked: 0, current: 0, available: 0, needsApproval: 0, updated: 0, failed: 0, skipped: 0, complete: true } });
    if (url.startsWith("/api/marketplace")) return json({ configured: true, appVersion: "1.4.0", current: true, sequence: 2, autoUpdate: true, lastCheck: opts.lastCheck ?? null, lastGoodCheck: opts.lastGoodCheck ?? null, signedIn: false, packages });
    if (url === "/api/packages" && opts.down) return Response.json({ error: "can't be read", code: "store_unreadable" }, { status: 503 });
    if (url === "/api/packages") return Response.json([], { headers: opts.waiting ? { "X-Recovery-Pending": opts.waiting } : {} });
    if (method === "DELETE" && opts.remove) return opts.remove();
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

const SUM = { checked: 0, current: 0, available: 0, needsApproval: 0, updated: 0, failed: 0, skipped: 0, complete: true };
const failedRow = { id: "plugin.alice.gpu", title: "GPU temperatures", from: "1.0.0", to: "1.1.0", status: "failed", error: "HTTP 502", code: "http" };
const updatedRow = { id: "plugin.bob.clock", title: "Clock", from: "1.0.0", to: "1.2.0", status: "updated" };
const approvalRow = { id: "plugin.eve.net", title: "Net", from: "1.0.0", to: "2.0.0", status: "needs_approval", newGrants: ["host:https://x.example"] };
const currentRow = { id: "plugin.bob.clock", title: "Clock", from: "1.2.0", to: "1.2.0", status: "current" };
const check = (results: unknown[], summary: Record<string, unknown>) => ({ at: "2026-11-30T12:00:00Z", results, summary: { ...SUM, ...summary } });

/** The listing as the view shows it once 1.0.0 is installed from Themely and 1.1.0 is offered. */
const UPDATABLE = { ...LISTING, installed: "1.0.0", offered: "1.1.0", latest: "1.1.0", origin: "import", state: "verified", fromMarketplace: true, ownership: "verified", update: true };

async function runCheck(opts: Parameters<typeof server>[2], packages: unknown[] = [UPDATABLE]) {
  const calls = server(() => new Response(JSON.stringify({ id: LISTING.id, version: "1.1.0" }), { status: 200 }), packages, opts);
  page();
  await screen.findByRole("heading", { name: "GPU temperatures" });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Check for updates" })));
  // its buttons are off until the check has ended
  await settled();
  return calls;
}
const toastText = () => screen.getAllByRole("status").map((n) => n.textContent).join(" | ");

describe("an update check", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it("a batch where every update failed never says everything is up to date, and names the package and why", async () => {
    await runCheck({ updates: check([failedRow], { checked: 1, failed: 1, complete: false }) });
    await waitFor(() => expect(toastText()).toContain("GPU temperatures"));
    expect(toastText()).toContain("HTTP 502");
    expect(toastText()).toContain("1 failed");
    expect(screen.queryByText(/Everything is up to date/)).toBeNull();
  });

  it("a mixed batch reports the update and the failure together", async () => {
    await runCheck({ updates: check([updatedRow, failedRow], { checked: 2, updated: 1, failed: 1, complete: false }) });
    await waitFor(() => expect(toastText()).toContain("Updated 1"));
    expect(toastText()).toContain("1 failed: GPU temperatures");
  });

  it("a batch that only waits for approval says so", async () => {
    await runCheck({ updates: check([approvalRow], { checked: 1, needsApproval: 1 }) });
    await waitFor(() => expect(toastText()).toContain("1 update waiting for you"));
  });

  it("an empty batch says nothing was checked, not that everything is current", async () => {
    await runCheck({ updates: check([], {}) });
    await waitFor(() => expect(toastText()).toContain("Nothing from Themely to check"));
    expect(screen.queryByText(/Everything is up to date/)).toBeNull();
  });

  it("a complete batch of current packages says everything is up to date", async () => {
    await runCheck({ updates: check([currentRow], { checked: 1, current: 1 }) });
    await waitFor(() => expect(toastText()).toContain("Everything is up to date"));
  });

  it("an answer without results or totals is unknown, not current", async () => {
    await runCheck({ updates: { at: "2026-11-30T12:00:00Z" } });
    await waitFor(() => expect(toastText()).toContain("Couldn't tell whether anything is out of date"));
    expect(screen.queryByText(/Everything is up to date/)).toBeNull();
  });

  it("retrying a failure installs only that package at the offered version, then checks again", async () => {
    const calls = await runCheck({ updates: check([approvalRow, updatedRow, failedRow], { checked: 3, needsApproval: 1, updated: 1, failed: 1, complete: false }), lastCheck: check([approvalRow, updatedRow, failedRow], { checked: 3, needsApproval: 1, updated: 1, failed: 1, complete: false }) });
    const retry = await screen.findByRole("button", { name: "Retry GPU temperatures" });
    const before = calls.filter((c) => c.url === "/api/marketplace/install").length;
    await act(async () => fireEvent.click(retry));
    await waitFor(() => expect(calls.filter((c) => c.url === "/api/marketplace/install").length).toBe(before + 1));
    const installs = calls.filter((c) => c.url === "/api/marketplace/install");
    expect(installs.at(-1)?.body).toBe(JSON.stringify({ id: "plugin.alice.gpu", version: "1.1.0" }));
    expect(installs.some((c) => c.body?.includes("plugin.eve.net"))).toBe(false);
    await waitFor(() => expect(toastText()).toContain("Updated GPU temperatures"));
  });

  const FAILED_CHECK = check([failedRow], { checked: 1, failed: 1, complete: false });
  const installs = (calls: { url: string }[]) => calls.filter((c) => c.url === "/api/marketplace/install").length;

  it("does not install a failed package that has been removed since the check", async () => {
    const calls = await runCheck({ updates: FAILED_CHECK, lastCheck: FAILED_CHECK }, [{ ...LISTING }]);
    await act(async () => fireEvent.click(await screen.findByRole("button", { name: "Retry GPU temperatures" })));
    await waitFor(() => expect(toastText()).toContain("no longer installed"));
    expect(installs(calls)).toBe(0);
  });

  it("does not install over a package that is already at the version it failed to reach, or newer", async () => {
    const newer = { ...UPDATABLE, installed: "1.2.0", offered: "1.2.0", update: false };
    const calls = await runCheck({ updates: FAILED_CHECK, lastCheck: FAILED_CHECK }, [newer]);
    await act(async () => fireEvent.click(await screen.findByRole("button", { name: "Retry GPU temperatures" })));
    await waitFor(() => expect(toastText()).toContain("already up to date"));
    expect(installs(calls)).toBe(0);
  });

  it("asks before a retry that would add permissions", async () => {
    const asks = { ...UPDATABLE, newGrants: ["host:https://new.example.com"] };
    const calls = await runCheck({ updates: FAILED_CHECK, lastCheck: FAILED_CHECK }, [asks]);
    await act(async () => fireEvent.click(await screen.findByRole("button", { name: "Retry GPU temperatures" })));
    expect(await screen.findByText("Update GPU temperatures to 1.1.0?")).toBeTruthy();
    expect(installs(calls)).toBe(0);
  });

  it("keeps the last successful check apart from the last attempt", async () => {
    server(() => new Response("{}"), [LISTING], { lastCheck: { at: "2026-11-30T12:00:00Z", error: "offline", results: [] }, lastGoodCheck: { at: "2026-11-28T12:00:00Z", summary: SUM } });
    page();
    expect(await screen.findByText(/Last check failed .*offline/)).toBeTruthy();
    expect(screen.getByText(/Last successful check/)).toBeTruthy();
  });
});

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

  it("asks before an install that deletes kept copies, even of one that wants no permission", async () => {
    const calls = server(() => Response.json({ id: LISTING.id, version: "1.0.0" }), [{ ...LISTING, versions: LISTING.versions.map((v) => ({ ...v, grants: [] })) }], { waiting: LISTING.id });
    page();
    fireEvent.click(await screen.findByRole("button", { name: "Install 1.0.0" }));
    const sheet = (await screen.findByRole("alertdialog")).textContent;
    expect(sheet).toContain("Installing deletes the copies kept of it");
    expect(sheet).not.toContain("It can:");
    expect(calls.some((c) => c.url === "/api/marketplace/install")).toBe(false);
  });

  it("asks before an install when it can't tell whether copies were kept", async () => {
    const calls = server(() => Response.json({ id: LISTING.id, version: "1.0.0" }), [{ ...LISTING, versions: LISTING.versions.map((v) => ({ ...v, grants: [] })) }], { down: true });
    page();
    fireEvent.click(await screen.findByRole("button", { name: "Install 1.0.0" }));
    expect((await screen.findByRole("alertdialog")).textContent).toContain("The app can't tell right now whether copies of it were kept");
    expect(calls.some((c) => c.url === "/api/marketplace/install")).toBe(false);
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

  it("offers a new record when the one there is damaged, and reads the page again", async () => {
    let damaged = true;
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push(`${init?.method ?? "GET"} ${url}`);
        if (url === "/api/marketplace/record") {
          damaged = false;
          return new Response(null, { status: 204 });
        }
        if (url === "/api/marketplace") return Response.json({ configured: true, packages: damaged ? [] : [LISTING], recordDamaged: damaged, ...(damaged ? { error: "the record is damaged" } : {}) });
        return url === "/api/packages" ? Response.json([]) : Response.json({ error: "not here" }, { status: 404 });
      }),
    );
    page();
    const said = (await screen.findByRole("alert")).textContent;
    expect(said).toContain("record of what came from Themely is damaged");
    expect(said).toContain("a version Themely pulled may not be turned off");
    expect(said).toContain("automatic updates go off");
    expect(screen.queryByText(/catalog couldn't be read/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Start a new record" }));
    expect(await screen.findByRole("heading", { name: "GPU temperatures" })).toBeTruthy();
    expect(calls).toContain("POST /api/marketplace/record");
    expect(screen.queryByRole("button", { name: "Start a new record" })).toBeNull();
  });

  it("removes the copy the listing shows, and reads the catalog again whether or not it could", async () => {
    const sha = "b".repeat(64);
    let status = 409;
    const remove = () => new Response(status === 409 ? JSON.stringify({ error: "it changed since it was listed", code: "package_changed" }) : null, { status });
    const calls = server(() => new Response("{}"), [{ ...UPDATABLE, update: false, offered: "1.0.0", manifestSha256: sha }], { remove });
    page();
    const reads = () => calls.filter((c) => c.url === "/api/marketplace").length;
    for (const said of ["Not removed: it changed since it was listed", "Removed GPU temperatures"]) {
      const open = await screen.findByRole("button", { name: "Remove…" });
      await waitFor(() => expect((open as HTMLButtonElement).disabled).toBe(false));
      fireEvent.click(open);
      expect((await screen.findByRole("alertdialog")).textContent).toContain("any copies kept of it");
      const button = screen.getByRole("button", { name: "Remove" });
      await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
      const before = reads();
      fireEvent.click(button);
      await waitFor(() => expect(toastText()).toContain(said));
      await waitFor(() => expect(reads()).toBe(before + 1));
      status = 204;
    }
    const deletes = calls.filter((c) => c.method === "DELETE").map((c) => c.url);
    expect(deletes).toEqual(Array(2).fill(`/api/packages/plugin.alice.gpu?origin=import&manifestSha256=${sha}`));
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
