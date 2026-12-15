/**
 * "Run setup again" (Help, Settings › General): the request is a one-use intent held by the server (the control store),
 * so it reaches the studio the setting selects whatever it runs in: the app window, an Edge app or a browser, open now
 * or opened later. The first studio to acknowledge it opens the setup; it expires after a couple of minutes, and the
 * page that asked shows what happened with a way to try again.
 */
import { isTauri } from "./desktop";

/** Which kind of studio may take a request: the app's own window, or a page in a browser (an Edge app is one). */
export type StudioKind = "native" | "browser";
export type SetupState = "pending" | "consumed" | "expired" | "replaced" | "unknown";

/** How long past its expiry a request waits for the server to say what became of it before the page gives up asking. */
const ANSWER_GRACE_MS = 15_000;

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
  /** A newer request took its place: the outcome belongs to that one. */
  | { phase: "replaced" }
  /** The server could not say (it restarted, or stopped answering): neither delivered nor failed. */
  | { phase: "unknown" }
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
  // Only the server says a request ran out: a studio may have taken it just before. A server that stays silent
  // past the expiry plus a grace leaves the outcome unknown.
  if (e.type === "tick") return e.now >= s.ticket.expiresAt + ANSWER_GRACE_MS ? { phase: "unknown" } : s;
  switch (e.state) {
    case "consumed":
      return { phase: "delivered" };
    case "expired":
      return { phase: "expired" };
    case "replaced":
      return { phase: "replaced" };
    case "unknown":
      return { phase: "unknown" };
    default:
      return s;
  }
}

/**
 * The line shown beside the button, and whether it offers a retry (with its label); null while nothing was asked. A page
 * that cannot open Studio itself (browser Help) says so in the label with `openStudio`.
 */
export function setupStatusText(s: SetupRequest, opts: { openStudio?: boolean } = {}): { text: string; retry: boolean; label: string } | null {
  const retry = (text: string) => ({ text, retry: true, label: opts.openStudio ? "Open Studio and try again" : "Try again" });
  switch (s.phase) {
    case "idle":
      return null;
    case "pending":
      return { text: "Waiting for Studio to open the setup.", retry: false, label: "" };
    case "delivered":
      return { text: "The setup opened in Studio.", retry: false, label: "" };
    case "expired":
      return retry("No Studio picked the setup up in time. Open Studio, then try again.");
    case "replaced":
      return { text: "A newer setup request took the place of this one.", retry: false, label: "" };
    case "unknown":
      return retry("Studio didn't say whether the setup opened. If it did not, try again.");
    case "failed":
      return { text: `The setup could not be started: ${s.error}`, retry: true, label: "Try again" };
  }
}

/** How a page asks the server: the desktop app's commands, or the server's own control route from a browser page. */
export interface SetupClient {
  request(): Promise<SetupTicket>;
  state(id: string): Promise<SetupState>;
}

const SETUP_URL = "/api/control/setup";
const HEADERS = { "Content-Type": "application/json", "X-Dashboard-Control": "1" };

const OLDER_SERVER = "This studio server is older than the app and can't take the request. Open Studio, then choose Run setup again in its Help.";

/** A refusal in words a person can act on. */
function refusal(status: number): Error {
  if (status === 403) return new Error("Run setup is only for the computer the app runs on. Open Studio there.");
  if (status === 404) return new Error(OLDER_SERVER);
  return new Error(`the server answered ${status}`);
}

async function post<T>(body: object): Promise<T> {
  const res = await fetch(SETUP_URL, { method: "POST", headers: HEADERS, body: JSON.stringify(body) });
  if (!res.ok) throw refusal(res.status);
  return (await res.json()) as T;
}

/** Help in a browser tab: the same origin as the server, so it asks directly. */
export const browserSetupClient: SetupClient = {
  request: () => post<SetupTicket>({ action: "request", kind: "browser" }),
  async state(id) {
    const res = await fetch(`${SETUP_URL}?id=${encodeURIComponent(id)}`);
    if (!res.ok) throw refusal(res.status);
    return ((await res.json()) as { state: SetupState }).state;
  },
};

/** Whether this studio is the app's own window or a page in a browser. */
export const studioKind = (): StudioKind => (isTauri() ? "native" : "browser");

const ACK_DELAYS_MS = [300, 1000];
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * A studio takes request `id`. True only when the server says this acknowledgement was the one that consumed it. A network
 * error or a server error asks again (twice more, after a short wait); an answer, even a refusal, is final.
 */
export async function ackSetup(id: string, kind: StudioKind, sleep: (ms: number) => Promise<void> = wait): Promise<boolean> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(SETUP_URL, { method: "POST", headers: HEADERS, body: JSON.stringify({ action: "ack", id, kind }) });
      if (res.ok) return ((await res.json()) as { consumed?: boolean }).consumed === true;
      if (res.status < 500) return false;
    } catch {
      // A dropped connection or a server restarting: ask again below.
    }
    if (attempt >= ACK_DELAYS_MS.length) return false;
    await sleep(ACK_DELAYS_MS[attempt]);
  }
}
