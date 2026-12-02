import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchSteamAccounts, resolveSteamAccount, safeSteamUrl, steamSignin, steamStatusOf } from "@/lib/steam";

afterEach(() => {
  vi.unstubAllGlobals();
});

const AUTH = "https://steamcommunity.com/openid/login?openid.mode=checkid_setup";

describe("the Steam client calls", () => {
  it("opens only Steam's own OpenID page over https, whatever the server sent", async () => {
    expect(safeSteamUrl(AUTH)).toBe(AUTH);
    for (const bad of ["http://steamcommunity.com/openid/login", "https://steamcommunity.com.evil.example/openid/login", "https://steamcommunity.com/login", "https://u:p@steamcommunity.com/openid/login", "javascript:alert(1)", 5, null]) {
      expect(safeSteamUrl(bad)).toBeNull();
    }
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ authUrl: "https://evil.example/openid/login" }) })));
    expect(await steamSignin()).toMatchObject({ ok: false });
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ authUrl: AUTH }) })));
    expect(await steamSignin()).toEqual({ ok: true, authUrl: AUTH });
  });

  it("resolves a pasted account with the server, sending a typed key only when there is one, and passes a refusal on", async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, json: async () => ({ steamId: "76561197960287930" }) }));
    vi.stubGlobal("fetch", fetch);
    expect(await resolveSteamAccount("gaben")).toEqual({ ok: true, steamId: "76561197960287930" });
    const init = fetch.mock.calls[0][1] ?? {};
    expect(JSON.parse(String(init.body))).toEqual({ input: "gaben" });
    expect((init.headers as Record<string, string>)["X-Dashboard-Control"]).toBe("1");
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404, text: async () => 'No Steam profile has the custom URL name "x".' })));
    expect(await resolveSteamAccount("x", "KEY")).toEqual({ ok: false, error: 'No Steam profile has the custom URL name "x".' });
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("down"))));
    expect(await resolveSteamAccount("x")).toEqual({ ok: false, error: "The dashboard server didn't answer." });
  });

  it("reads the state and the detected accounts tolerantly", async () => {
    expect(steamStatusOf({ status: "ok", connected: true, private: ["games", 3], player: "Gabe", polling: true, error: null })).toEqual({ connected: true, status: "ok", error: null, private: ["games"], player: "Gabe", polling: true });
    // what a LAN device gets: no name, no error
    expect(steamStatusOf({ status: "error", connected: true, private: [], polling: true })).toMatchObject({ status: "error", error: null, player: null });
    expect(steamStatusOf({ obs: {} })).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ installed: true, accounts: [{ steamId: "76561197960287930", personaName: "Gabe", active: true }, { steamId: "x" }] }) })));
    expect(await fetchSteamAccounts()).toEqual([{ steamId: "76561197960287930", personaName: "Gabe", active: true }]);
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 403 })));
    expect(await fetchSteamAccounts()).toEqual([]);
  });
});
