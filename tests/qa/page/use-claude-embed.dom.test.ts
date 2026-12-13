// @vitest-environment happy-dom
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RelayPage } from "@/qa/page/relay";
import { useClaudeChannel } from "@/qa/page/use-claude";

// An embedded page (a Compare column's iframe) must never be the page that receives Claude's commands: it does not ask the server for the
// channel and does not open its event stream.

afterEach(() => vi.unstubAllGlobals());

describe("the Claude channel of an embedded page", () => {
  it("makes no request and stays off when it is not enabled", async () => {
    const get = vi.fn(async (_url: string | URL | Request) => new Response("{}"));
    vi.stubGlobal("fetch", get);
    const { result } = renderHook(() => useClaudeChannel(() => ({}) as RelayPage, false));
    await new Promise((r) => setTimeout(r, 50));
    expect(get).not.toHaveBeenCalled();
    expect(result.current.status).toBe("off");
    expect(result.current.live).toBe(false);
  });

  it("asks the server when it is enabled, as the page does", async () => {
    const get = vi.fn(async (_url: string | URL | Request) => new Response(JSON.stringify({ items: [] })));
    vi.stubGlobal("fetch", get);
    renderHook(() => useClaudeChannel(() => ({}) as RelayPage));
    await vi.waitFor(() => expect(get).toHaveBeenCalled());
    expect(String(get.mock.calls[0][0])).toContain("/api/qa/inbox");
  });
});
