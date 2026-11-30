// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ConnectionSection, { keyLabel, needsKey, needsUser } from "@/components/marketplace/connection-section";
import { refreshPackages } from "@/widgets/scripted/packages";

const PKG = "plugin.test.pve";
const manifest = (sources?: unknown) => ({ title: "Nodes", size: { default: [3, 2], min: [1, 1] }, view: { script: "widget.js" }, ...(sources ? { sources } : null), data: [{ id: "nodes", path: "api2/json/nodes", every: 5 }] });
const SOURCES = { auth: { header: "Authorization", format: "PVEAPIToken={user}={key}" }, setup: { intro: "Make an API token in Proxmox.", credential: { label: "Token secret" } } };

function server(sources: unknown, saved: unknown[] = []) {
  const calls: { url: string; method: string; body?: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET", body: init?.body as string | undefined });
      if (url === "/api/packages") return new Response(JSON.stringify([{ id: PKG, kind: "widget", origin: "import", trust: { state: "verified" }, manifest: manifest(sources) }]));
      if (url.startsWith("/api/connections?")) return new Response(JSON.stringify(saved));
      if (url === "/api/connections" && init?.method === "POST") return new Response(JSON.stringify({ id: "c1", package: PKG, type: null, name: "Lab", address: "https://10.0.0.5:8006", username: "root@pam!studio", ownCertificate: true, hasCredential: true }));
      if (url.endsWith("/test")) return new Response(JSON.stringify({ ok: true, results: [{ path: "api2/json/version", ok: true }] }));
      return new Response("{}");
    }),
  );
  return calls;
}

describe("the auth forms", () => {
  it("say what the form asks for", () => {
    expect(needsUser("basic")).toBe(true);
    expect(needsUser({ header: "Authorization", format: "PVEAPIToken={user}={key}" })).toBe(true);
    expect(needsUser({ header: "X-Api-Key" })).toBe(false);
    expect(needsUser({ login: { path: "api/login", fields: { username: "{user}", password: "{key}" }, session: "cookie" } })).toBe(true);
    expect(needsUser({ login: { path: "api/login", fields: { token: "{key}" }, session: "cookie" } })).toBe(false);
    expect(keyLabel({ login: {} })).toBe("Password");
    expect(keyLabel("bearer")).toBe("API key");
    expect(needsKey("none")).toBe(false);
    expect(needsKey("bearer")).toBe(true);
  });
});

describe("the Connection section", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is not there for a widget that reads no server", async () => {
    server(undefined);
    await refreshPackages();
    const { container } = render(<ConnectionSection pkg={PKG} value={undefined} onChange={vi.fn()} />);
    await new Promise((r) => setTimeout(r, 20));
    expect(container.querySelector("[data-testid=connection-section]")).toBeNull();
  });

  it("makes a connection with the package's texts, sends the key once, and never shows it", async () => {
    const calls = server(SOURCES);
    await refreshPackages();
    const onChange = vi.fn();
    render(<ConnectionSection pkg={PKG} value={undefined} onChange={onChange} />);
    fireEvent.change(await screen.findByRole("combobox", { name: "Connection" }), { target: { value: "+new" } });
    expect(screen.getByText("Make an API token in Proxmox.")).toBeTruthy();
    expect(screen.getByText("Token secret")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Address"), { target: { value: "https://10.0.0.5:8006" } });
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "root@pam!studio" } });
    const key = screen.getByLabelText("API key") as HTMLInputElement;
    expect(key.type).toBe("password");
    fireEvent.change(key, { target: { value: "secret-uuid" } });
    fireEvent.click(screen.getByRole("switch", { name: "Accept this server's own certificate" }));
    fireEvent.click(screen.getByRole("button", { name: "Save and test" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("c1"));
    const sent = JSON.parse(calls.find((c) => c.url === "/api/connections" && c.method === "POST")!.body!);
    expect(sent).toMatchObject({ package: PKG, address: "https://10.0.0.5:8006", username: "root@pam!studio", credential: "secret-uuid", ownCertificate: true });
    expect(await screen.findByText("Saved and connected")).toBeTruthy();
    expect(document.body.textContent).not.toContain("secret-uuid");
  });

  it("keeps a saved key unless it is replaced or removed", async () => {
    const saved = [{ id: "c1", package: PKG, type: null, name: "Lab", address: "https://10.0.0.5:8006", username: "root@pam!studio", ownCertificate: false, hasCredential: true }];
    const calls = server(SOURCES, saved);
    await refreshPackages();
    render(<ConnectionSection pkg={PKG} value="c1" onChange={vi.fn()} />);
    expect(await screen.findByText("Key saved")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect((screen.getByLabelText("API key") as HTMLInputElement).placeholder).toBe("Saved · type to replace");
    fireEvent.click(screen.getByRole("button", { name: "Save and test" }));
    await waitFor(() => expect(calls.some((c) => c.url === "/api/connections" && c.method === "POST")).toBe(true));
    expect(JSON.parse(calls.find((c) => c.url === "/api/connections" && c.method === "POST")!.body!)).not.toHaveProperty("credential");
  });
});

describe("several connections", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("adds another up to the widget's max, kept in order", async () => {
    const saved = ["c1", "c2", "c3"].map((id, k) => ({ id, package: PKG, type: null, name: `Lab ${k + 1}`, address: `https://10.0.0.${k + 1}:8006`, username: "u", ownCertificate: false, hasCredential: true }));
    server({ ...SOURCES, max: 2 }, saved);
    await refreshPackages();
    const onChange = vi.fn();
    const { rerender } = render(<ConnectionSection pkg={PKG} value="c1" onChange={onChange} />);
    fireEvent.click(await screen.findByRole("button", { name: "Add another connection" }));
    expect(onChange).toHaveBeenLastCalledWith("c1,c2");
    rerender(<ConnectionSection pkg={PKG} value="c1,c2" onChange={onChange} />);
    expect(screen.getByRole("combobox", { name: "Connection 2" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add another connection" })).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "Remove" })[0]);
    expect(onChange).toHaveBeenLastCalledWith("c1");
  });
});

