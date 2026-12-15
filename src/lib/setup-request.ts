/**
 * "Run setup again" (Help, Settings › General): the request is a one-use intent held by the server (the control store),
 * so it reaches the studio the setting selects whatever it runs in: the app window, an Edge app or a browser, open now
 * or opened later. The first studio to acknowledge it opens the setup; it expires after a couple of minutes, and the
 * page that asked shows what happened with a way to try again.
 */
import { isTauri } from "./desktop";

/** Which kind of studio may take a request: the app's own window, or a page in a browser (an Edge app is one). */
export type StudioKind = "native" | "browser";
export type SetupState = "pending" | "consumed" | "expired" | "unknown";

/** A request the server holds until a studio takes it or `expiresAt` (epoch ms) passes. */
export interface SetupTicket {
  id: string;
  kind: StudioKind;
  expiresAt: number;
}

/** What the page that asked knows about its request. */
export type SetupRequest =
  | { phase: "idle" }
  | { phase: "pending"; ticket: SetupTicket }
  | { phase: "delivered" }
  | { phase: "expired" }
  | { phase: "failed"; error: string };

export type SetupEvent =
  | { type: "requested"; ticket: SetupTicket }
  | { type: "failed"; error: string }
  | { type: "state"; id: string; state: SetupState; now: number }
  | { type: "tick"; now: number };

/** The lifecycle of one asking page. Only a pending request moves on an answer; a new request always starts afresh. */
export function setupRequestReducer(s: SetupRequest, e: SetupEvent): SetupRequest {
  if (e.type === "requested") return { phase: "pending", ticket: e.ticket };
  if (e.type === "failed") return { phase: "failed", error: e.error };
  if (s.phase !== "pending") return s;
  if (e.type === "state" && e.id !== s.ticket.id) return s;
  if (e.type === "tick") return e.now >= s.ticket.expiresAt ? { phase: "expired" } : s;
  if (e.state === "consumed") return { phase: "delivered" };
  // An unknown request is one the server forgot (it restarted): it will not arrive.
  if (e.state === "expired" || e.state === "unknown" || e.now >= s.ticket.expiresAt) return { phase: "expired" };
  return s;
}

/** The line shown beside the button, and whether it offers "Try again"; null while nothing was asked. */
export function setupStatusText(s: SetupRequest): { text: string; retry: boolean } | null {
  switch (s.phase) {
    case "idle":
      return null;
    case "pending":
      return { text: "Waiting for Studio to open the setup.", retry: false };
    case "delivered":
      return { text: "The setup opened in Studio.", retry: false };
    case "expired":
      return { text: "The setup didn't open in Studio. Open Studio, then try again.", retry: true };
    case "failed":
      return { text: `The setup could not be started: ${s.error}`, retry: true };
  }
}

/** How a page asks the server: the desktop app's commands, or the server's own control route from a browser page. */
export interface SetupClient {
  request(): Promise<SetupTicket>;
  state(id: string): Promise<SetupState>;
}

const SETUP_URL = "/api/control/setup";
const HEADERS = { "Content-Type": "application/json", "X-Dashboard-Control": "1" };

async function post<T>(body: object): Promise<T> {
  const res = await fetch(SETUP_URL, { method: "POST", headers: HEADERS, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`the server answered ${res.status}`);
  return (await res.json()) as T;
}

/** Help in a browser tab: the same origin as the server, so it asks directly. */
export const browserSetupClient: SetupClient = {
  request: () => post<SetupTicket>({ action: "request", kind: "browser" }),
  async state(id) {
    const res = await fetch(`${SETUP_URL}?id=${encodeURIComponent(id)}`);
    if (!res.ok) throw new Error(`the server answered ${res.status}`);
    return ((await res.json()) as { state: SetupState }).state;
  },
};

/** Whether this studio is the app's own window or a page in a browser. */
export const studioKind = (): StudioKind => (isTauri() ? "native" : "browser");

/** A studio takes request `id`. True only when the server says this acknowledgement was the one that consumed it. */
export async function ackSetup(id: string, kind: StudioKind): Promise<boolean> {
  try {
    return (await post<{ consumed: boolean }>({ action: "ack", id, kind })).consumed === true;
  } catch {
    return false;
  }
}
