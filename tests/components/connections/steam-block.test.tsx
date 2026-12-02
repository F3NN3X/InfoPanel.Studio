// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SteamBlock, steamStatus, type SteamBlockProps } from "@/components/connections/steam-block";

afterEach(cleanup);

const ID = "76561197960287930";

const props = (over: Partial<SteamBlockProps> = {}): SteamBlockProps => ({
  stored: undefined,
  live: null,
  accounts: [],
  onSave: vi.fn(async () => true),
  onResolve: vi.fn(async () => ({ ok: true as const, steamId: ID })),
  onSignin: vi.fn(async () => ({ ok: true as const, authUrl: "https://steamcommunity.com/openid/login" })),
  onOpen: vi.fn(),
  ...over,
});

const live = { connected: true, status: "ok", error: null, private: [], player: "Gabe", polling: true };

describe("SteamBlock", () => {
  it("says what is missing and how it is doing", () => {
    expect(steamStatus(undefined, null)).toEqual({ tone: "idle", text: "Not set up" });
    expect(steamStatus({ steamId: ID, hasKey: false }, null).text).toBe("Needs a Web API key");
    expect(steamStatus({ steamId: "", hasKey: true }, null).text).toBe("Needs an account");
    expect(steamStatus({ steamId: ID, hasKey: true }, live)).toEqual({ tone: "ok", text: "Connected as Gabe" });
    // Settings opened from the LAN without remote editing: the server leaves the name out
    expect(steamStatus({ steamId: ID, hasKey: true }, { ...live, player: null })).toEqual({ tone: "ok", text: "Connected" });
    expect(steamStatus({ steamId: ID, hasKey: true }, { ...live, status: "waiting", polling: false }).text).toBe("Saved · no Steam widget placed");
  });

  it("resolves a pasted account, saves it with the key typed, and clears the key field", async () => {
    const p = props();
    render(<SteamBlock {...p} />);
    const key = screen.getByLabelText("Steam Web API key") as HTMLInputElement;
    expect(key.placeholder).toBe("Not set");
    fireEvent.change(key, { target: { value: " ABCDEF0123456789ABCDEF0123456789 " } });
    fireEvent.change(screen.getByLabelText("Steam account"), { target: { value: "https://steamcommunity.com/id/gaben" } });
    fireEvent.click(screen.getByText("Save Steam"));
    await waitFor(() => expect(p.onSave).toHaveBeenCalledWith({ steam: { key: "ABCDEF0123456789ABCDEF0123456789", steamId: ID } }));
    expect(p.onResolve).toHaveBeenCalledWith("https://steamcommunity.com/id/gaben", "ABCDEF0123456789ABCDEF0123456789");
    await waitFor(() => expect(key.value).toBe(""));
  });

  it("never shows a saved key, offers this PC's accounts and Steam's sign-in", async () => {
    const p = props({ stored: { steamId: ID, hasKey: true }, live, accounts: [{ steamId: "76561198000000001", personaName: "Second", active: true }] });
    render(<SteamBlock {...p} />);
    const key = screen.getByLabelText("Steam Web API key") as HTMLInputElement;
    expect(key.value).toBe("");
    expect(key.placeholder).toBe("Saved");
    expect(key.type).toBe("password");
    fireEvent.click(screen.getByText("Use Second (signed in now)"));
    expect((screen.getByLabelText("Steam account") as HTMLInputElement).value).toBe("76561198000000001");
    fireEvent.click(screen.getByText("Sign in through Steam"));
    await waitFor(() => expect(p.onOpen).toHaveBeenCalledWith("https://steamcommunity.com/openid/login"));
    fireEvent.click(screen.getByText("Remove key"));
    expect(p.onSave).toHaveBeenCalledWith({ steam: { key: "" } });
  });

  it("shows a refused lookup and what Steam keeps private", async () => {
    const p = props({ live: { ...live, private: ["friends"] }, onResolve: vi.fn(async () => ({ ok: false as const, error: "No Steam profile has that name." })) });
    render(<SteamBlock {...p} />);
    expect(screen.getByText(/keeps your friends list private/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Steam account"), { target: { value: "nobody" } });
    fireEvent.click(screen.getByText("Save Steam"));
    expect(await screen.findByText("No Steam profile has that name.")).toBeTruthy();
    expect(p.onSave).not.toHaveBeenCalled();
  });
});
