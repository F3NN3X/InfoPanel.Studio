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

const noWait = async () => {};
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

  it("is expired only when the server says so; a request past its time stays open to the server's answer", () => {
    expect(setupRequestReducer(pending, { type: "tick", now: 130_000 })).toEqual(pending);
    expect(setupRequestReducer(pending, { type: "state", id: ticket.id, state: "expired", now: 130_001 })).toEqual({ phase: "expired" });
    // A late "consumed" still wins: a delivered request is never shown as a failure.
    expect(setupRequestReducer(pending, { type: "state", id: ticket.id, state: "consumed", now: 131_000 })).toEqual({ phase: "delivered" });
  });

  it("says unknown, not failed, when the server cannot say what became of it", () => {
    expect(setupRequestReducer(pending, { type: "state", id: ticket.id, state: "unknown", now: 1 })).toEqual({ phase: "unknown" });
    expect(setupRequestReducer(pending, { type: "tick", now: 130_000 + 14_999 })).toEqual(pending);
    expect(setupRequestReducer(pending, { type: "tick", now: 130_000 + 15_000 })).toEqual({ phase: "unknown" });
  });

  it("a request a newer one replaced is neither delivered nor failed", () => {
    expect(setupRequestReducer(pending, { type: "state", id: ticket.id, state: "replaced", now: 1 })).toEqual({ phase: "replaced" });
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
    expect(setupStatusText({ phase: "delivered" })).toEqual({ text: "The setup opened in Studio.", retry: false, label: "" });
    expect(setupStatusText({ phase: "expired" })).toMatchObject({ text: expect.stringMatching(/No Studio picked the setup up/), retry: true, label: "Try again" });
    expect(setupStatusText({ phase: "expired" }, { openStudio: true })).toMatchObject({ retry: true, label: "Open Studio and try again" });
    expect(setupStatusText({ phase: "unknown" })).toMatchObject({ text: expect.stringMatching(/didn't say whether/), retry: true });
    expect(setupStatusText({ phase: "unknown" })?.text).not.toMatch(/could not|didn't open|failed/i);
    expect(setupStatusText({ phase: "replaced" })).toMatchObject({ text: expect.stringMatching(/newer setup request/), retry: false });
    expect(setupStatusText({ phase: "failed", error: "Nope." })).toEqual({ text: "The setup could not be started: Nope.", retry: true, label: "Try again" });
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

  it("says in words that another device cannot ask, and that an older server cannot take it", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 403 })));
    await expect(browserSetupClient.request()).rejects.toThrow(/only for the computer the app runs on/);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
    await expect(browserSetupClient.request()).rejects.toThrow(/older than the app.*Open Studio.*Run setup again/);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500 })));
    await expect(browserSetupClient.request()).rejects.toThrow(/500/);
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
    expect(await ackSetup("abc", "browser", noWait)).toBe(true);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ consumed: false }), { status: 200 })));
    expect(await ackSetup("abc", "browser", noWait)).toBe(false);
  });

  it("asks again after a network error or a server error, a bounded number of times, and takes no answer for another", async () => {
    const answers = [() => Promise.reject(new TypeError("offline")), () => new Response("", { status: 503 }), () => new Response(JSON.stringify({ consumed: true }), { status: 200 })];
    const fetch = vi.fn(async () => answers.shift()!());
    vi.stubGlobal("fetch", fetch);
    expect(await ackSetup("abc", "browser", noWait)).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(3);
    // Three failures in a row is where it stops.
    const down = vi.fn(async () => Promise.reject(new TypeError("offline")));
    vi.stubGlobal("fetch", down);
    expect(await ackSetup("abc", "browser", noWait)).toBe(false);
    expect(down).toHaveBeenCalledTimes(3);
    // A refusal is an answer: no retry.
    const refused = vi.fn(async () => new Response("", { status: 403 }));
    vi.stubGlobal("fetch", refused);
    expect(await ackSetup("abc", "browser", noWait)).toBe(false);
    expect(refused).toHaveBeenCalledTimes(1);
  });

  // The server held the first acknowledgement and only its reply was lost (F-020, the accepted low): the repeat is answered
  // "not consumed", so this studio does not open the setup. Neither a second window nor the server is disturbed.
  it("is told no on the repeat of an acknowledgement whose reply was lost", async () => {
    let held = true;
    const fetch = vi.fn(async () => {
      const consumed = held;
      held = false;
      if (consumed) throw new TypeError("connection reset after the server took it");
      return new Response(JSON.stringify({ consumed }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetch);
    expect(await ackSetup("abc", "browser", noWait)).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
