// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InstalledPanel } from "@/components/marketplace/installed-panel";
import { QaServedContext } from "@/components/studio/qa-served";
import { refreshPackages } from "@/widgets/scripted/packages";

const THEME = { id: "theme.alice.night", kind: "theme", title: "Night", version: "1.0.0", origin: "import", grants: ["permission:fonts"], trust: { state: "verified", signer: "themely", reason: null }, manifest: {} };
const LOCAL = { id: "plugin.me.test", kind: "widget", title: "Test", version: "0.1.0", origin: "unpacked", grants: [], trust: { state: "unverified", signer: null, reason: null }, manifest: { title: "Test", size: { default: [2, 2], min: [1, 1] }, view: { script: "widget.js" } } };
const PULLED = { ...THEME, id: "theme.alice.old", title: "Old", trust: { state: "revoked", signer: "themely", reason: "Themely pulled this version: broke contrast" } };

function server() {
  const calls: { url: string; method: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET" });
      if (url === "/api/packages") return new Response(JSON.stringify([THEME, LOCAL, PULLED]));
      if (url === "/api/packages?check=1")
        return new Response(JSON.stringify({ id: "plugin.bob.clock", kind: "widget", title: "Clock", version: "2.0.0", origin: "import", grants: ["sensors:libre.", "host:https://api.example.com"], trust: { state: "unverified", signer: null, reason: null }, checkOnly: true, installed: null }));
      if (url === "/api/packages" && init?.method === "POST") return new Response(JSON.stringify({ id: "plugin.bob.clock", kind: "widget", title: "Clock" }));
      return new Response("[]");
    }),
  );
  return calls;
}

describe("the Installed section", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("lists every package with where it came from", async () => {
    server();
    await refreshPackages();
    render(<InstalledPanel onAdd={vi.fn()} toast={vi.fn()} />);
    expect(await screen.findByText("From Themely, reviewed")).toBeTruthy();
    expect(screen.getByText("Local folder")).toBeTruthy();
    expect(screen.getByText("Pulled")).toBeTruthy();
    expect(screen.getByText("Themely pulled this version: broke contrast")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Stop testing" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Add to screen" }).length).toBe(1);
  });

  it("checks a file and shows the install sheet before it installs", async () => {
    const calls = server();
    render(<InstalledPanel onAdd={vi.fn()} toast={vi.fn()} />);
    const file = new File([new Uint8Array([80, 75, 3, 4])], "clock.zip", { type: "application/zip" });
    fireEvent.change(screen.getByLabelText("Package file"), { target: { files: [file] } });
    expect(await screen.findByText("Install Clock 2.0.0?")).toBeTruthy();
    expect(screen.getByText("Unsigned file")).toBeTruthy();
    expect(screen.getByText("Reach https://api.example.com from the app's server")).toBeTruthy();
    expect(calls.filter((c) => c.url === "/api/packages" && c.method === "POST")).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Install" }));
    await waitFor(() => expect(calls.some((c) => c.url === "/api/packages" && c.method === "POST")).toBe(true));
  });

  it("offers Check in Widget QA on a package in debug mode only, opening ?qa on a theme's Look and on a widget", async () => {
    server();
    await refreshPackages();
    const open = vi.fn(() => null);
    vi.stubGlobal("open", open);
    const { unmount } = render(<InstalledPanel onAdd={vi.fn()} toast={vi.fn()} />);
    await screen.findByText("From Themely, reviewed");
    expect(screen.queryByRole("button", { name: "Check in Widget QA" })).toBeNull();
    unmount();
    render(
      <QaServedContext value={true}>
        <InstalledPanel onAdd={vi.fn()} toast={vi.fn()} />
      </QaServedContext>,
    );
    // Night and Test run; Old is pulled, so it offers none
    const row = async (title: string) => within((await screen.findByText(title)).closest("li")!);
    expect(await screen.findAllByRole("button", { name: "Check in Widget QA" })).toHaveLength(2);
    expect((await row("Old")).queryByRole("button", { name: "Check in Widget QA" })).toBeNull();
    fireEvent.click((await row("Night")).getByRole("button", { name: "Check in Widget QA" }));
    expect(open).toHaveBeenCalledWith(`${window.location.origin}/?qa&look=theme.alice.night`, "infopanel-qa");
    fireEvent.click((await row("Test")).getByRole("button", { name: "Check in Widget QA" }));
    expect(open).toHaveBeenLastCalledWith(`${window.location.origin}/?qa&w=plugin.me.test`, "infopanel-qa");
  });
});
