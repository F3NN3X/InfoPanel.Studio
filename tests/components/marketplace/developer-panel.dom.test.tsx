// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DeveloperPanel } from "@/components/marketplace/developer-panel";
import { refreshPackages } from "@/widgets/scripted/packages";

const FOLDER = { id: "plugin.me.clock", kind: "widget", title: "My clock", version: "0.2.0", origin: "unpacked", grants: ["sensors:libre."], trust: { state: "unverified", signer: null, reason: null }, manifest: { title: "My clock", size: { default: [2, 1], min: [1, 1] }, view: { script: "widget.js" } } };

describe("Stop testing", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("forgets the folder the row shows, or says why not and reads the list again", async () => {
    let list: unknown[] = [FOLDER];
    const deletes: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method !== "DELETE") return new Response(url === "/api/packages" ? JSON.stringify(list) : "[]");
        deletes.push(url);
        list = [];
        return new Response(JSON.stringify({ error: "plugin.me.clock changed since it was listed", code: "package_changed" }), { status: 409 });
      }),
    );
    await refreshPackages();
    const toast = vi.fn();
    render(<DeveloperPanel onAdd={vi.fn()} toast={toast} />);
    fireEvent.click(await screen.findByRole("button", { name: "Stop testing" }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Not removed: plugin.me.clock changed since it was listed"));
    // a folder that doesn't pass its check is listed without a hash, and says so
    expect(deletes).toEqual(["/api/packages/plugin.me.clock?origin=unpacked&manifestSha256=none"]);
    await waitFor(() => expect(screen.queryByTestId("local-package")).toBeNull());
  });
});

describe("folders that can't be read now", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("stay listed, with a notice until they are read again", async () => {
    let down = false;
    vi.stubGlobal("fetch", vi.fn(async () => (down ? new Response(null, { status: 503 }) : Response.json([FOLDER]))));
    await refreshPackages();
    render(<DeveloperPanel onAdd={vi.fn()} toast={vi.fn()} />);
    expect(await screen.findByTestId("local-package")).toBeTruthy();
    down = true;
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    expect((await screen.findByRole("status")).textContent).toContain("can't be read right now");
    expect(screen.getByTestId("local-package")).toBeTruthy();
    down = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });
});

describe("Package for Themely", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("says what Themely needs, then packs the folder", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push(`${init?.method ?? "GET"} ${url}`);
        if (url === "/api/packages") return new Response(JSON.stringify([FOLDER]));
        if (url.endsWith("/pack")) return new Response(new Uint8Array([80, 75]), { headers: { "Content-Disposition": 'attachment; filename="me-clock-0.2.0.zip"', "X-Package-SHA256": "ab".repeat(32) } });
        return new Response("[]");
      }),
    );
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} }));
    await refreshPackages();
    render(<DeveloperPanel onAdd={vi.fn()} toast={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Package for Themely…" }));
    expect(screen.getByTestId("submit-checklist").textContent).toContain("It isn't signed yet");
    expect(screen.getByRole("link", { name: /Open Themely/ }).getAttribute("href")).toBe("https://themely.dev/author/settings/packages");
    fireEvent.click(screen.getByRole("button", { name: "Save ZIP" }));
    expect(await screen.findByText(/Saved me-clock-0.2.0.zip/)).toBeTruthy();
    await waitFor(() => expect(calls).toContain("POST /api/packages/plugin.me.clock/pack"));
  });
});
