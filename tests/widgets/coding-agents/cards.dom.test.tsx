// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANSWER_ELSEWHERE } from "@/lib/agent-requests";
import type { AgentSession } from "@/lib/agents";
import { doingLine, SessionCards, stateLine } from "@/widgets/coding-agents/cards";

// Coding Agents' Sessions view (pinned layer P8, owner Q7): a card per session. A card never answers a permission request
// (security review: it can't show everything the tool would get, and widget code runs on its page); a waiting card says
// where to answer.

const WAITING: AgentSession = { key: "abc", agent: "claude", project: "InfoPanel.Studio", state: "waiting", since: 0, tool: "Bash" };
const WORKING: AgentSession = { key: "def", agent: "codex", project: "InfoPanel.Studio", state: "working", since: 0, tool: "apply_patch" };

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("the session cards", () => {
  it("say what each session is doing", () => {
    expect(stateLine({ ...WORKING, state: "idle" })).toBe("idle");
    expect(doingLine(WAITING)).toBe("Wants to use Bash");
    expect(doingLine(WORKING)).toBe("Using apply_patch");
    expect(doingLine({ ...WORKING, state: "error" })).toBe("Stopped with an error");
  });

  it("offer no answer, even on the kiosk: a waiting card sends you to the prompt or the terminal", () => {
    window.history.replaceState(null, "", "/?kiosk=1");
    render(<SessionCards sessions={[WAITING, WORKING]} rows={3} />);
    expect(screen.getByText("One needs you")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getAllByText(ANSWER_ELSEWHERE)).toHaveLength(1);
    // and nothing is asked of the server for it
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps only the cards that end inside the list, measured on its first draw (the theme audit found every second card clipped)", () => {
    // the list is 246 px tall; each card is 149 px, 12 px apart: the second ends at 310, past its bottom
    const tall = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.tagName === "UL" ? 246 : 0;
    });
    const box = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const i = this.tagName === "LI" ? [...this.parentElement!.children].indexOf(this) : -1;
      const bottom = i < 0 ? 0 : 149 * (i + 1) + 12 * i;
      return { top: 0, bottom, left: 0, right: 0, width: 0, height: bottom, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    try {
      const { container } = render(<SessionCards sessions={[WAITING, WORKING, { ...WORKING, key: "ghi" }]} rows={3} />);
      expect(container.querySelectorAll("li")).toHaveLength(1);
    } finally {
      tall.mockRestore();
      box.mockRestore();
    }
  });
});
