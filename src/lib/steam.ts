/**
 * Steam from the studio (sidegrid-server's steam module): the source's state (`GET /api/steam`), the Steam client's accounts on this
 * PC (`GET /api/steam/accounts`), a pasted account resolved to a SteamID64 (`POST /api/steam/resolve`) and "Sign in through
 * Steam" (`POST /api/steam/signin` answers with Steam's OpenID page; Steam sends the browser back to the server, which keeps the
 * account). The Web API key is saved with the integrations (`steam.key`) and never comes back: the studio sees `hasKey`.
 */

import { useEffect, useState } from "react";

export const STEAM_URL = "/api/steam";
/** Where a user gets their Web API key. */
export const STEAM_KEY_PAGE = "https://steamcommunity.com/dev/apikey";

/** What the server says about the source; null fields when it doesn't know. */
export interface SteamStatus {
  connected: boolean;
  /** `off` (not connected), `paused` (nothing placed reads Steam), `waiting`, `ok`, `limited` (backing off) or `error`. */
  status: string;
  /** The last error, said to this computer only (or with remote editing on). */
  error: string | null;
  /** What Steam keeps private from the key: `games`, `friends`. */
  private: string[];
  /** The account's persona name, once Steam answered (to this computer only, or with remote editing on). */
  player: string | null;
  /** Whether a stored placement reads Steam (the server reads it only then). */
  polling: boolean;
}

/** One account the Steam client on this PC knows. */
export interface SteamAccount {
  steamId: string;
  personaName: string;
  /** The account the running client is signed in to. */
  active: boolean;
}

export type SteamResult<T> = ({ ok: true } & T) | { ok: false; error: string };

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** The server's state read tolerantly; a server that predates Steam (or any failure) is null. */
export function steamStatusOf(raw: unknown): SteamStatus | null {
  if (typeof raw !== "object" || raw === null || typeof (raw as { status?: unknown }).status !== "string") return null;
  const s = raw as Record<string, unknown>;
  return {
    connected: s.connected === true,
    status: String(s.status),
    error: str(s.error),
    private: Array.isArray(s.private) ? s.private.filter((p): p is string => typeof p === "string") : [],
    player: str(s.player),
    polling: s.polling === true,
  };
}

export async function fetchSteamStatus(): Promise<SteamStatus | null> {
  try {
    const res = await fetch(STEAM_URL, { cache: "no-store" });
    return res.ok ? steamStatusOf(await res.json()) : null;
  } catch {
    return null;
  }
}

/** The Steam client's accounts on this PC, the one to suggest first; none without Steam or on any failure. */
export async function fetchSteamAccounts(): Promise<SteamAccount[]> {
  try {
    const res = await fetch(`${STEAM_URL}/accounts`, { cache: "no-store" });
    if (!res.ok) return [];
    const body = (await res.json()) as { accounts?: unknown };
    return (Array.isArray(body.accounts) ? body.accounts : []).flatMap((a): SteamAccount[] => {
      const steamId = str((a as { steamId?: unknown })?.steamId);
      return steamId && /^\d{17}$/.test(steamId) ? [{ steamId, personaName: str((a as { personaName?: unknown }).personaName) ?? "", active: (a as { active?: unknown }).active === true }] : [];
    });
  } catch {
    return [];
  }
}

const post = (path: string, body: unknown) =>
  fetch(`${STEAM_URL}/${path}`, {
    method: "POST",
    // The custom header makes a cross-site POST preflight (see the server's request guard).
    headers: { "Content-Type": "application/json", "X-Dashboard-Control": "1" },
    body: JSON.stringify(body),
  });

/** A pasted profile address, SteamID64 or custom URL name as a SteamID64; `key` is a key typed but not saved yet. */
export async function resolveSteamAccount(input: string, key?: string): Promise<SteamResult<{ steamId: string }>> {
  try {
    const res = await post("resolve", { input, ...(key ? { key } : {}) });
    if (!res.ok) return { ok: false, error: (await res.text()) || `Steam lookup failed (${res.status})` };
    const steamId = str(((await res.json()) as { steamId?: unknown }).steamId);
    return steamId ? { ok: true, steamId } : { ok: false, error: "The server sent no SteamID." };
  } catch {
    return { ok: false, error: "The dashboard server didn't answer." };
  }
}

/** The address to open: Steam's own OpenID page over https. Whatever else the server sent (a bad or hijacked reply) is null. */
export function safeSteamUrl(uri: unknown): string | null {
  if (typeof uri !== "string") return null;
  try {
    const url = new URL(uri);
    return url.protocol === "https:" && !url.username && !url.password && url.hostname === "steamcommunity.com" && url.pathname === "/openid/login" ? url.href : null;
  } catch {
    return null;
  }
}

/** Starts "Sign in through Steam". Never throws: a refusal is the server's message. */
export async function steamSignin(): Promise<SteamResult<{ authUrl: string }>> {
  try {
    const res = await post("signin", {});
    if (!res.ok) return { ok: false, error: (await res.text()) || `Steam sign-in failed (${res.status})` };
    const authUrl = safeSteamUrl(((await res.json()) as { authUrl?: unknown }).authUrl);
    return authUrl ? { ok: true, authUrl } : { ok: false, error: "The server sent no Steam address." };
  } catch {
    return { ok: false, error: "The dashboard server didn't answer." };
  }
}

/** How often the state is asked for while the Steam fold is open. */
export const STATUS_POLL_MS = 3000;

/** The source's state, asked for now and every few seconds while `active`. */
export function useSteamStatus(active: boolean): SteamStatus | null {
  const [status, setStatus] = useState<SteamStatus | null>(null);
  useEffect(() => {
    if (!active) return;
    let alive = true;
    const read = () => void fetchSteamStatus().then((s) => alive && setStatus(s));
    read();
    const t = setInterval(read, STATUS_POLL_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [active]);
  return status;
}
