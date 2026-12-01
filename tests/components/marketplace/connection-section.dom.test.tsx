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

  it("saves a sign-in file's connection with nothing typed, at the file's one origin", async () => {
    const file = { file: { path: "~/.claude/.credentials.json", origin: "https://api.anthropic.com", headers: { Authorization: "Bearer {/claudeAiOauth/accessToken}" } } };
    const calls = server({ min: 1, auth: "none", address: "origin", types: [{ id: "claude", label: "Claude", auth: file, test: ["api/oauth/usage"] }] });
    await refreshPackages();
    const onChange = vi.fn();
    render(<ConnectionSection pkg={PKG} value={undefined} onChange={onChange} />);
    fireEvent.change(await screen.findByRole("combobox", { name: "Connection" }), { target: { value: "+new" } });
    expect(screen.queryByLabelText("Address")).toBeNull();
    const save = screen.getByRole("button", { name: "Save and test" }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("c1"));
    const sent = JSON.parse(calls.find((c) => c.url === "/api/connections" && c.method === "POST")!.body!);
    expect(sent).toMatchObject({ package: PKG, type: "claude", address: "https://api.anthropic.com" });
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

describe("an SNMP connection", () => {
  afterEach(() => vi.unstubAllGlobals());
  const SNMP = {
    protocol: "snmp",
    auth: "snmp-community",
    types: [
      { id: "v2c", label: "SNMP v2c" },
      { id: "v3", label: "SNMP v3", auth: "snmp-usm", setup: { privacy: { label: "Privacy key", hint: "From the NAS's SNMP page." } } },
    ],
  };

  it("asks for a community for v2c, and an SNMPv3 user's level, protocols and both passphrases for v3", async () => {
    const calls = server(SNMP);
    await refreshPackages();
    render(<ConnectionSection pkg={PKG} value={undefined} onChange={vi.fn()} />);
    fireEvent.change(await screen.findByRole("combobox", { name: "Connection" }), { target: { value: "+new" } });
    expect((screen.getByLabelText("Address") as HTMLInputElement).placeholder).toBe("192.168.1.20 or nas.local:161");
    expect((screen.getByLabelText("Community") as HTMLInputElement).type).toBe("password");
    expect(screen.queryByLabelText("Username")).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();

    fireEvent.change(screen.getByRole("combobox", { name: "Kind" }), { target: { value: "v3" } });
    expect(screen.getByLabelText("Username")).toBeTruthy();
    expect(screen.getByText("Privacy key")).toBeTruthy();
    expect(screen.getByText("From the NAS's SNMP page.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Address"), { target: { value: "nas.local" } });
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "studio" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Authentication protocol" }), { target: { value: "SHA-512" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Privacy protocol" }), { target: { value: "AES-256" } });
    fireEvent.change(screen.getByLabelText("Authentication passphrase"), { target: { value: "auth-pass-1" } });
    fireEvent.change(screen.getByLabelText("Privacy passphrase"), { target: { value: "priv-pass-2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save and test" }));
    await waitFor(() => expect(calls.some((c) => c.url === "/api/connections" && c.method === "POST")).toBe(true));
    const sent = JSON.parse(calls.find((c) => c.url === "/api/connections" && c.method === "POST")!.body!);
    expect(sent).toMatchObject({ type: "v3", address: "nas.local", username: "studio", credential: "auth-pass-1", privacy: "priv-pass-2", snmp: { level: "authPriv", auth: "SHA-512", priv: "AES-256" } });
  });

  it("asks for no passphrase at noAuthNoPriv, and keeps saved ones on an edit", async () => {
    const saved = [{ id: "c1", package: PKG, type: "v3", name: "", address: "nas.local:161", username: "studio", ownCertificate: false, hasCredential: true, hasPrivacy: true, snmp: { level: "authPriv", auth: "SHA-256", priv: "AES-128" } }];
    const calls = server(SNMP, saved);
    await refreshPackages();
    render(<ConnectionSection pkg={PKG} value="c1" onChange={vi.fn()} />);
    expect(await screen.findByText("SNMPv3 user studio, passphrases saved")).toBeTruthy();
    expect(screen.getByRole("option", { name: "nas.local:161" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect((screen.getByLabelText("Privacy passphrase") as HTMLInputElement).placeholder).toBe("Saved · type to replace");
    fireEvent.change(screen.getByRole("combobox", { name: "Security level" }), { target: { value: "noAuthNoPriv" } });
    expect(screen.queryByLabelText("Authentication passphrase")).toBeNull();
    expect(screen.queryByLabelText("Privacy passphrase")).toBeNull();
    fireEvent.change(screen.getByRole("combobox", { name: "Security level" }), { target: { value: "authPriv" } });
    fireEvent.click(screen.getByRole("button", { name: "Save and test" }));
    await waitFor(() => expect(calls.some((c) => c.url === "/api/connections" && c.method === "POST")).toBe(true));
    const sent = JSON.parse(calls.find((c) => c.url === "/api/connections" && c.method === "POST")!.body!);
    expect(sent).not.toHaveProperty("credential");
    expect(sent).not.toHaveProperty("privacy");
    expect(sent.snmp).toEqual({ level: "authPriv", auth: "SHA-256", priv: "AES-128" });
  });
});

