// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatRefusal, type ChatMessage, type ChatState } from "@/lib/chat";
import { EMPTY_EXTRAS, EMPTY_TWITCH, EMPTY_YOUTUBE, type Extras } from "@/lib/extras";

const mocks = vi.hoisted(() => ({ extras: null as Extras | null, chat: null as ChatState | null, send: vi.fn() }));

vi.mock("@/widgets/time-hooks", async (original) => ({ ...(await original<typeof import("@/widgets/time-hooks")>()), useExtras: () => mocks.extras }));
vi.mock("@/lib/chat", async (original) => ({ ...(await original<typeof import("@/lib/chat")>()), useChat: () => mocks.chat, chatSend: mocks.send }));

import StreamChat, { readableName } from "@/widgets/stream-chat/StreamChat";

const m = (id: string, ts: number, user: string, text: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ id, platform: "twitch", user, text, color: "", badge: "", ts, ...extra });
const state = (messages: ChatMessage[], connected = true): ChatState => ({ messages, platforms: { twitch: { connected, channel: "me" } } });

beforeEach(() => {
  mocks.extras = { ...EMPTY_EXTRAS, twitch: { ...EMPTY_TWITCH, signedIn: true, login: "me", connected: true, live: true, viewers: 7 } };
  mocks.chat = state([m("a", 1, "Alice", "hello @me", { badge: "mod", color: "#ff0000" }), m("b", 2, "Bob", "plain")]);
  mocks.send.mockReset();
  chatRefusal.set(false);
});

afterEach(cleanup);

describe("StreamChat", () => {
  it("lists the messages oldest first with badges and colours, and tints a mention of the signed-in name", () => {
    const { container } = render(<StreamChat data={{}} />);
    const lines = [...container.querySelectorAll("div.shrink-0")];
    expect(lines.map((l) => l.textContent)).toEqual(["Alice hello @me", "Bob plain"]);
    expect(lines[0].querySelector("[title=mod]")).not.toBeNull();
    // the chatter's own colour, held to a lightness that reads on the card (`readableName`: light-dark(), which happy-dom does not parse)
    const name = lines[0].querySelector("span.font-semibold") as HTMLElement;
    expect(name.dataset.themeData).toBe("the chatter's own colour");
    expect(readableName("#ff0000")).toBe("light-dark(oklch(from #ff0000 min(l, 0.48) c h), oklch(from #ff0000 max(l, 0.72) c h))");
    expect(lines.map((l) => l.hasAttribute("data-mention"))).toEqual([true, false]);
    expect(screen.getByText(/7 watching/)).toBeTruthy();
  });

  it("shows the TW tag only when both platforms are on, and keeps the newest max messages", () => {
    mocks.chat = state([m("a", 1, "Alice", "one"), m("b", 2, "Bob", "two"), m("c", 3, "Cy", "three")]);
    const { container, rerender } = render(<StreamChat data={{}} />);
    expect(container.textContent).not.toContain("TW");
    rerender(<StreamChat data={{}} source="both" maxMessages={2} />);
    expect(container.textContent).toContain("TW");
    expect(container.textContent).not.toContain("one");
    expect(container.textContent).toContain("three");
  });

  it("merges both platforms by time with their tags, adds their viewers and sends to the chosen one", async () => {
    mocks.extras = { ...EMPTY_EXTRAS, twitch: { ...EMPTY_TWITCH, signedIn: true, connected: true, live: true, viewers: 7 }, youtube: { ...EMPTY_YOUTUBE, signedIn: true, live: true, viewers: 5, connected: true } };
    mocks.chat = {
      messages: [m("t2", 30, "Tess", "later"), m("y1", 10, "Yan", "first", { platform: "youtube" }), m("t1", 20, "Tom", "middle")],
      platforms: { twitch: { connected: true, channel: "me" }, youtube: { connected: true, channel: "Yan" } },
    };
    mocks.send.mockResolvedValue({ ok: true });
    const { container } = render(<StreamChat data={{}} source="both" sendTo="youtube" />);
    const lines = [...container.querySelectorAll("div.shrink-0")].map((l) => l.textContent);
    expect(lines).toEqual(["YTYan first", "TWTom middle", "TWTess later"]);
    expect(screen.getByText(/12 watching/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Chat message"), { target: { value: "hey" } });
    fireEvent.click(screen.getByLabelText("Send"));
    await waitFor(() => expect(mocks.send).toHaveBeenCalledWith("youtube", "hey"));
  });

  it("says where to sign in, or that there are no messages", () => {
    mocks.chat = state([]);
    mocks.extras = EMPTY_EXTRAS;
    const { rerender } = render(<StreamChat data={{}} />);
    expect(screen.getByText("Sign in to Twitch in Settings › Connections")).toBeTruthy();
    mocks.extras = { ...EMPTY_EXTRAS, twitch: { ...EMPTY_TWITCH, signedIn: true } };
    rerender(<StreamChat data={{}} />);
    expect(screen.getByText("No messages yet")).toBeTruthy();
  });

  it("makes the send button a 44 px touch target", () => {
    render(<StreamChat data={{}} />);
    const send = screen.getByLabelText("Send");
    expect(send.className).toContain("h-11");
    expect(send.className).toContain("w-11");
  });

  it("has a send box only when sending can work", () => {
    const { rerender } = render(<StreamChat data={{}} />);
    expect(screen.getByLabelText("Chat message")).toBeTruthy();
    rerender(<StreamChat data={{}} showInput={false} />);
    expect(screen.queryByLabelText("Chat message")).toBeNull();
    mocks.chat = state([], false);
    rerender(<StreamChat data={{}} />);
    expect(screen.queryByLabelText("Chat message")).toBeNull();
    mocks.chat = state([]);
    mocks.extras = EMPTY_EXTRAS;
    rerender(<StreamChat data={{}} />);
    expect(screen.queryByLabelText("Chat message")).toBeNull();
  });

  it("hides the send box after the server refuses writes", () => {
    render(<StreamChat data={{}} />);
    expect(screen.getByLabelText("Chat message")).toBeTruthy();
    chatRefusal.set(true);
    cleanup();
    render(<StreamChat data={{}} />);
    expect(screen.queryByLabelText("Chat message")).toBeNull();
  });

  it("sends on Enter, clears on success and shows a short error otherwise", async () => {
    mocks.send.mockResolvedValueOnce({ ok: false, reason: "busy", message: "Slow down, Twitch limits chat." }).mockResolvedValueOnce({ ok: true });
    render(<StreamChat data={{}} />);
    const input = screen.getByLabelText("Chat message") as HTMLInputElement;
    fireEvent.change(input, { target: { value: " hi there " } });
    fireEvent.submit(input.closest("form") as HTMLFormElement);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Slow down, Twitch limits chat."));
    expect(mocks.send).toHaveBeenCalledWith("twitch", "hi there");
    expect(input.value).toBe(" hi there ");
    fireEvent.submit(input.closest("form") as HTMLFormElement);
    await waitFor(() => expect(input.value).toBe(""));
    expect(input.placeholder).toBe("Send a message");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  describe("overlapping sends (a deferred sender, never a real message)", () => {
    const deferred = () => {
      let resolve!: (r: unknown) => void;
      const promise = new Promise((r) => (resolve = r));
      return { promise, resolve };
    };
    const setup = () => {
      render(<StreamChat data={{}} />);
      const input = screen.getByLabelText("Chat message") as HTMLInputElement;
      const form = input.closest("form") as HTMLFormElement;
      return { input, form, type: (v: string) => fireEvent.change(input, { target: { value: v } }) };
    };

    it("keeps a newer draft when the earlier send succeeds", async () => {
      const d = deferred();
      mocks.send.mockReturnValueOnce(d.promise);
      const { input, form, type } = setup();
      type("A");
      fireEvent.submit(form);
      type("B");
      expect(form.getAttribute("aria-busy")).toBe("true");
      expect(input.disabled).toBe(false);
      await act(async () => d.resolve({ ok: true }));
      expect(input.value).toBe("B");
      expect(form.getAttribute("aria-busy")).toBe("false");
      expect(mocks.send).toHaveBeenCalledTimes(1);
      expect(mocks.send).toHaveBeenCalledWith("twitch", "A");
    });

    it("keeps a newer draft and shows the error when the earlier send fails", async () => {
      const d = deferred();
      mocks.send.mockReturnValueOnce(d.promise);
      const { input, form, type } = setup();
      type("A");
      fireEvent.submit(form);
      type("B");
      await act(async () => d.resolve({ ok: false, reason: "failed", message: "The message wasn't sent." }));
      expect(input.value).toBe("B");
      expect(screen.getByRole("alert").textContent).toBe("The message wasn't sent.");
    });

    it("sends once on a rapid second Enter, then allows the next message", async () => {
      const d = deferred();
      mocks.send.mockReturnValueOnce(d.promise).mockResolvedValueOnce({ ok: true });
      const { input, form, type } = setup();
      type("A");
      fireEvent.submit(form);
      fireEvent.submit(form);
      expect(mocks.send).toHaveBeenCalledTimes(1);
      await act(async () => d.resolve({ ok: true }));
      expect(input.value).toBe("");
      type("C");
      fireEvent.submit(form);
      await waitFor(() => expect(mocks.send).toHaveBeenCalledTimes(2));
    });

    it("does not clear text edited away and back to the sent value", async () => {
      const d = deferred();
      mocks.send.mockReturnValueOnce(d.promise);
      const { input, form, type } = setup();
      type("A");
      fireEvent.submit(form);
      type("AB");
      type("A");
      await act(async () => d.resolve({ ok: true }));
      expect(input.value).toBe("A");
    });

    it("keeps the draft after a failure and a retry clears it", async () => {
      mocks.send.mockResolvedValueOnce({ ok: false, reason: "failed", message: "The message wasn't sent." }).mockResolvedValueOnce({ ok: true });
      const { input, form, type } = setup();
      type("A");
      fireEvent.submit(form);
      await waitFor(() => screen.getByRole("alert"));
      expect(input.value).toBe("A");
      fireEvent.submit(form);
      await waitFor(() => expect(input.value).toBe(""));
      expect(screen.queryByRole("alert")).toBeNull();
      expect(mocks.send).toHaveBeenCalledTimes(2);
    });
  });
});
