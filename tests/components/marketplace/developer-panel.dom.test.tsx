// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DeveloperPanel } from "@/components/marketplace/developer-panel";
import { refreshPackages } from "@/widgets/scripted/packages";

const FOLDER = { id: "plugin.me.clock", kind: "widget", title: "My clock", version: "0.2.0", origin: "unpacked", grants: ["sensors:libre."], trust: { state: "unverified", signer: null, reason: null }, manifest: { title: "My clock", size: { default: [2, 1], min: [1, 1] }, view: { script: "widget.js" } } };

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
