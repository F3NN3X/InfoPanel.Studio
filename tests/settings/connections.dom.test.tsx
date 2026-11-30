// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_EXTRAS, EMPTY_TWITCH, type Extras } from "@/lib/extras";

const mocks = vi.hoisted(() => ({ extras: null as Extras | null }));

vi.mock("@/lib/extras", async (original) => ({
  ...(await original<typeof import("@/lib/extras")>()),
  extras: { getState: () => mocks.extras, subscribe: () => () => {} },
}));

import { FoundContext } from "@/settings/found";
import { ConnectionsSection } from "@/settings/sections/connections";

const stored = { obs: { host: "127.0.0.1", port: 4455, hasPassword: true }, calendar: { links: [] } };
const puts: { streaming?: unknown }[] = [];

beforeEach(() => {
  puts.length = 0;
  mocks.extras = {
    ...EMPTY_EXTRAS,
    obs: { ...EMPTY_EXTRAS.obs, configured: true, connected: true, scenes: [{ id: "u1", name: "Game", sub: "", icon: "" }], inputs: ["Mic/Aux", "Desktop Audio"] },
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        puts.push(JSON.parse(String(init.body)));
        return { ok: true, json: async () => stored };
      }
      return { ok: true, json: async () => stored };
    })
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Settings › Connections", () => {
  it("shows the OBS, Twitch and Calendar blocks once the server's settings load", async () => {
    render(<ConnectionsSection />);
    await screen.findByText("OBS WebSocket");
    expect(screen.getByText("Sign in with Twitch")).toBeTruthy();
    expect(screen.getByText("Calendar links")).toBeTruthy();
  });

  // It failed once under the full suite's load (`expected [] to have a length of 1`). The likely cause, not proven: a starved worker let
  // the default 1 s of `findBy` / `waitFor` run out before the mocked fetch and the render settled. The waits and the test are longer; the assertions are the same.
  it("saves the Twitch chat channel as a streaming patch", { timeout: 20_000 }, async () => {
    mocks.extras = { ...EMPTY_EXTRAS, twitch: { ...EMPTY_TWITCH, signedIn: true, login: "me" } };
    render(<ConnectionsSection />);
    fireEvent.change(await screen.findByLabelText("Twitch chat channel", {}, { timeout: 10_000 }), { target: { value: "other" } });
    fireEvent.click(screen.getByText("Save", { selector: "button" }));
    await waitFor(() => expect(puts).toHaveLength(1), { timeout: 10_000 });
    expect(puts[0]).toEqual({ streaming: { twitch: { channel: "other" } } });
  });
});

describe("Settings › Connections, OBS", () => {
  it("saves the mic and the scenes' looks beside the connection, without a password it was not given", async () => {
    render(<ConnectionsSection />);
    await screen.findByLabelText("OBS mic input");
    fireEvent.change(screen.getByLabelText("OBS mic input"), { target: { value: "Mic/Aux" } });
    fireEvent.change(screen.getByLabelText("Game line"), { target: { value: "Main cam" } });
    fireEvent.change(screen.getByLabelText("Game icon"), { target: { value: "videocam" } });
    fireEvent.click(screen.getByText("Save OBS"));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toEqual({
      obs: { host: "127.0.0.1", port: 4455 },
      streaming: { obs: { mic: "Mic/Aux", scenes: { u1: { sub: "Main cam", icon: "videocam" } } } },
    });
  });

  it("lists a saved mic OBS does not offer now, and keeps saved looks while OBS is closed", async () => {
    mocks.extras = EMPTY_EXTRAS;
    (fetch as ReturnType<typeof vi.fn>).mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        puts.push(JSON.parse(String(init.body)));
        return { ok: true, json: async () => stored };
      }
      return { ok: true, json: async () => ({ ...stored, streaming: { obs: { mic: "Old mic", scenes: { u9: { sub: "Kept", icon: "" } } } } }) };
    });
    render(<ConnectionsSection />);
    const select = (await screen.findByLabelText("OBS mic input")) as HTMLSelectElement;
    expect(select.value).toBe("Old mic");
    // A clean form has nothing to save; editing a look enables Save and keeps the saved mic.
    expect((screen.getByText("Save OBS") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("OBS host"), { target: { value: "192.168.1.5" } });
    expect((screen.getByText("Save OBS") as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByText("Save OBS"));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0].streaming).toEqual({ obs: { mic: "Old mic", scenes: { u9: { sub: "Kept", icon: "" } } } });
  });
});

describe("Settings › Connections, Stream Deck", () => {
  it("turns the connection on as a streaming patch", async () => {
    render(<ConnectionsSection />);
    fireEvent.click(await screen.findByRole("switch", { name: "Connect to the Stream Deck app" }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toEqual({ streaming: { streamdeck: { enabled: true } } });
  });

  it("keeps each block in a closed fold that says how the connection is doing", async () => {
    render(<ConnectionsSection />);
    const obs = (await screen.findByText("OBS WebSocket")).closest("details") as HTMLDetailsElement;
    expect(obs.open).toBe(false);
    expect(within(obs.querySelector("summary") as HTMLElement).getByText("Connected")).toBeTruthy();
    const twitch = screen.getByText("Sign in with Twitch").closest("details") as HTMLDetailsElement;
    expect(within(twitch.querySelector("summary") as HTMLElement).getByText("Signed out")).toBeTruthy();
    expect(within((screen.getByText("Calendar links").closest("details") as HTMLElement).querySelector("summary") as HTMLElement).getByText("Not set up")).toBeTruthy();
  });

  it("opens the block a search hit or a link points at, and no other", async () => {
    render(
      <FoundContext.Provider value={{ row: "twitch", n: 1 }}>
        <ConnectionsSection />
      </FoundContext.Provider>
    );
    const twitch = (await screen.findByText("Sign in with Twitch")).closest("details") as HTMLDetailsElement;
    expect(twitch.open).toBe(true);
    expect((screen.getByText("OBS WebSocket").closest("details") as HTMLDetailsElement).open).toBe(false);
  });
});
