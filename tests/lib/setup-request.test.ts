import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ackSetup,
  browserSetupClient,
  setupRequestReducer,
  setupStatusText,
  type SetupRequest,
  type SetupTicket,
} from "@/lib/setup-request";

const ticket: SetupTicket = { id: "a".repeat(32), kind: "browser", expiresAt: 130_000 };
const idle: SetupRequest = { phase: "idle" };
const pending: SetupRequest = { phase: "pending", ticket };

afterEach(() => vi.unstubAllGlobals());

describe("the setup request lifecycle", () => {
  it("goes idle, pending, delivered when the studio takes it", () => {
    let s = setupRequestReducer(idle, { type: "requested", ticket });
    expect(s).toEqual(pending);
    s = setupRequestReducer(s, { type: "state", id: ticket.id, state: "pending", now: 5_000 });
    expect(s).toEqual(pending);
    s = setupRequestReducer(s, { type: "state", id: ticket.id, state: "consumed", now: 6_000 });
    expect(s).toEqual({ phase: "delivered" });
  });

  it("expires at the ticket's time, and when the server says expired or has forgotten it", () => {
    expect(setupRequestReducer(pending, { type: "tick", now: 129_999 })).toEqual(pending);
    expect(setupRequestReducer(pending, { type: "tick", now: 130_000 })).toEqual({ phase: "expired" });
    expect(setupRequestReducer(pending, { type: "state", id: ticket.id, state: "expired", now: 1 })).toEqual({ phase: "expired" });
    expect(setupRequestReducer(pending, { type: "state", id: ticket.id, state: "unknown", now: 1 })).toEqual({ phase: "expired" });
  });

  it("an answer for an earlier request does not settle a newer one", () => {
    expect(setupRequestReducer(pending, { type: "state", id: "b".repeat(32), state: "consumed", now: 1 })).toBe(pending);
  });

  it("a failed request is a failure with its reason", () => {
    expect(setupRequestReducer(idle, { type: "failed", error: "The server isn't running." })).toEqual({ phase: "failed", error: "The server isn't running." });
  });

  it("a stale answer changes nothing once settled, and a new request starts again", () => {
    const delivered: SetupRequest = { phase: "delivered" };
    expect(setupRequestReducer(delivered, { type: "state", id: ticket.id, state: "expired", now: 1 })).toBe(delivered);
    expect(setupRequestReducer(delivered, { type: "tick", now: 999_999 })).toBe(delivered);
    const expired: SetupRequest = { phase: "expired" };
    expect(setupRequestReducer(expired, { type: "requested", ticket })).toEqual(pending);
    // A new request replaces a pending one: the earlier ticket's answers no longer apply.
    const newer = { ...ticket, id: "b".repeat(32) };
    expect(setupRequestReducer(pending, { type: "requested", ticket: newer })).toEqual({ phase: "pending", ticket: newer });
  });

  it("words each phase, and only a lapsed or failed one asks for a retry", () => {
    expect(setupStatusText(idle)).toBeNull();
    expect(setupStatusText(pending)).toMatchObject({ retry: false });
    expect(setupStatusText({ phase: "delivered" })).toEqual({ text: "The setup opened in Studio.", retry: false });
    expect(setupStatusText({ phase: "expired" })).toMatchObject({ text: expect.stringMatching(/didn't open/), retry: true });
    expect(setupStatusText({ phase: "failed", error: "Nope." })).toEqual({ text: "The setup could not be started: Nope.", retry: true });
  });
});

describe("the browser client", () => {
  it("asks for a browser setup with the control headers and reads the ticket", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(ticket), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    expect(await browserSetupClient.request()).toEqual(ticket);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/control/setup");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ "Content-Type": "application/json", "X-Dashboard-Control": "1" });
    expect(JSON.parse(init.body as string)).toEqual({ action: "request", kind: "browser" });
  });

  it("rejects when the server refuses, so the lifecycle fails visibly", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 403 })));
    await expect(browserSetupClient.request()).rejects.toThrow(/403/);
  });

  it("reads a request's state", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ state: "consumed" }), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    expect(await browserSetupClient.state("abc")).toBe("consumed");
    expect((fetch.mock.calls[0] as unknown as [string])[0]).toBe("/api/control/setup?id=abc");
  });
});

describe("a studio taking a request", () => {
  it("opens the setup only when the server says this studio consumed it", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ consumed: true }), { status: 200 })));
    expect(await ackSetup("abc", "browser")).toBe(true);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ consumed: false }), { status: 200 })));
    expect(await ackSetup("abc", "browser")).toBe(false);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500 })));
    expect(await ackSetup("abc", "browser")).toBe(false);
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("offline"))));
    expect(await ackSetup("abc", "browser")).toBe(false);
  });
});
