// @vitest-environment happy-dom
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { OBSERVED_SIZE } from "@tests/setup/dom-setup";
import { HelpApp } from "@/help/app";
import { buildHelp } from "@/help/build";
import { browserEnv, EnvProvider } from "@/help/env";

const file = (id: string, title: string, body: string) => `---\nid: ${id}\ntitle: ${title}\nicon: dns\nverified: 1\n---\n${body}`;

const content = buildHelp(
  {
    "./articles/welcome.md": file("welcome", "Welcome", "Start here."),
    "./articles/kiosk.md": file("kiosk", "Kiosk and server", "The local server hosts your dashboard.\n\n## The kiosk URL\n\nCopy it.\n\n## Changing the port\n\nPick a port from 1024 to 65535."),
  },
  [
    { label: "Start here", articles: ["welcome"] },
    { label: "Run", articles: ["kiosk"] },
  ]
);

// happy-dom does no layout: give each heading a position so the scroll offset can be checked.
const offsetTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetTop");
Object.defineProperty(HTMLElement.prototype, "offsetTop", {
  configurable: true,
  get(this: HTMLElement) {
    return this.dataset.hid === "changing-the-port" ? 480 : 0;
  },
});

afterEach(() => {
  window.history.replaceState(null, "", "/");
  OBSERVED_SIZE.width = 800;
});

describe("Run setup again", () => {
  const ticket = { id: "a".repeat(32), kind: "browser", expiresAt: Date.now() + 120_000 };
  afterEach(() => vi.unstubAllGlobals());

  it("asks the server, says it is waiting, and says so when the request could not be filed, with a way to try again", async () => {
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      void init;
      return fetch.mock.calls.length === 1 ? new Response("no", { status: 500 }) : new Response(JSON.stringify(ticket), { status: 200 });
    });
    vi.stubGlobal("fetch", fetch);
    const user = userEvent.setup({ delay: null });
    render(
      <EnvProvider value={browserEnv}>
        <HelpApp content={content} />
      </EnvProvider>
    );
    expect(screen.queryByText(/Waiting for Studio|could not be started/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Run setup again" }));
    const failed = (await screen.findByText(/could not be started/)).closest("span") as HTMLElement;
    // The old unconditional promise is gone.
    expect(screen.queryByText("The setup opens in Studio.")).toBeNull();
    await user.click(within(failed).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/Waiting for Studio/)).toBeTruthy();
    expect(JSON.parse((fetch.mock.calls[1][1] as RequestInit).body as string)).toEqual({ action: "request", kind: "browser" });
  });
});

describe("the help window", () => {
  it("searches, opens a result scrolled to its heading, and lights it in the TOC on a wide pane", async () => {
    OBSERVED_SIZE.width = 1200;
    const user = userEvent.setup({ delay: null });
    render(
      <EnvProvider value={browserEnv}>
        <HelpApp content={content} />
      </EnvProvider>
    );
    expect(screen.getByRole("heading", { name: "How can we help?" })).toBeTruthy();

    // Home has a search field of its own; the sidebar's stays on screen.
    const search = within(document.querySelector("aside") as HTMLElement).getByRole("textbox", { name: "Search help" });
    await user.type(search, "pick port");
    expect(screen.getByRole("heading", { name: "1 result" })).toBeTruthy();
    const pane = document.querySelector("main") as HTMLElement;
    await user.click(within(pane).getByRole("button", { name: /Kiosk and server/ }));

    expect(screen.getByRole("heading", { level: 1, name: "Kiosk and server" })).toBeTruthy();
    expect((search as HTMLInputElement).value).toBe("");
    // The pane scrolls to the heading minus 20, and the TOC marks it as the place.
    expect(pane.scrollTop).toBe(460);
    expect(screen.getByRole("button", { name: "Changing the port" }).getAttribute("aria-current")).toBe("location");
    expect(screen.getByRole("button", { name: "The kiosk URL" }).getAttribute("aria-current")).toBeNull();
    expect(window.location.hash).toBe("#kiosk/changing-the-port");
  });

  it("keeps focus in Home's own field while typing, with the results under it", async () => {
    const user = userEvent.setup({ delay: null });
    render(
      <EnvProvider value={browserEnv}>
        <HelpApp content={content} />
      </EnvProvider>
    );
    const pane = document.querySelector("main") as HTMLElement;
    const field = within(pane).getByRole("textbox", { name: "Search help" });
    await user.type(field, "pick port");
    expect(screen.getByRole("heading", { name: "1 result" })).toBeTruthy();
    expect(within(pane).getByRole("textbox", { name: "Search help" })).toBe(field);
    expect(document.activeElement).toBe(field);
    expect((field as HTMLInputElement).value).toBe("pick port");
  });

  it("opens a task card at its article's heading", async () => {
    const user = userEvent.setup({ delay: null });
    render(
      <EnvProvider value={browserEnv}>
        <HelpApp />
      </EnvProvider>
    );
    await user.click(within(document.querySelector("main") as HTMLElement).getByRole("button", { name: /Connect OBS/ }));
    expect(window.location.hash).toBe("#connections/obs");
    expect(screen.getByRole("heading", { level: 1, name: "Connections" })).toBeTruthy();
  });

  it("lists every topic on Home under All topics, for a window where the sidebar is icons only", async () => {
    const user = userEvent.setup({ delay: null });
    render(
      <EnvProvider value={browserEnv}>
        <HelpApp content={content} />
      </EnvProvider>
    );
    const pane = document.querySelector("main") as HTMLElement;
    await user.click(within(pane).getByText("All topics"));
    await user.click(within(pane).getByRole("button", { name: "Kiosk and server" }));
    expect(screen.getByRole("heading", { level: 1, name: "Kiosk and server" })).toBeTruthy();
  });

  it("keeps the search when a late hashchange names the page already shown", async () => {
    const user = userEvent.setup({ delay: null });
    render(
      <EnvProvider value={browserEnv}>
        <HelpApp content={content} />
      </EnvProvider>
    );
    const field = within(document.querySelector("main") as HTMLElement).getByRole("textbox", { name: "Search help" });
    await user.type(field, "pick");
    act(() => void window.dispatchEvent(new Event("hashchange")));
    expect((field as HTMLInputElement).value).toBe("pick");
  });

  it("opens an article at the top for a crafted heading in the hash", () => {
    window.history.replaceState(null, "", '/#kiosk/a"b');
    render(
      <EnvProvider value={browserEnv}>
        <HelpApp content={content} />
      </EnvProvider>
    );
    expect(screen.getByRole("heading", { level: 1, name: "Kiosk and server" })).toBeTruthy();
    expect((document.querySelector("main") as HTMLElement).scrollTop).toBe(0);
  });
});

afterAll(() => {
  if (offsetTop) Object.defineProperty(HTMLElement.prototype, "offsetTop", offsetTop);
});
