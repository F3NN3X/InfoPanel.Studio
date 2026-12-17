// @vitest-environment happy-dom
// Clear fixed, from the Notes screen and from the Notes tab: it asks in the page, and clears once, only when told to.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NotesScreen } from "@/qa/page/NotesScreen";
import { RightCard } from "@/qa/page/RightCard";
import type { QaPage } from "@/qa/page/use-qa-page";

const commit = vi.fn(async () => true);
const pageKeys = vi.fn();

/** What the two views read of the page, with two fixed notes and one open. */
const page = (over: Partial<QaPage> = {}) =>
  ({
    notesFile: { Clock: { "2x1": "Open.", "1x1": { text: "Done.", status: "fixed" }, "3x1": { text: "Done too.", status: "fixed" } } },
    agent: { proposals: [], lastCall: undefined },
    catalog: [],
    listed: [],
    findings: [],
    frames: [],
    labels: new Map(),
    targets: {},
    another: [],
    real: { items: [], causes: new Map() },
    openNotes: [{ widget: "Clock", key: "2x1", text: "Open." }],
    fixedNotes: 2,
    readOnly: false,
    notesKind: "app",
    tab: "notes",
    url: { canvas: "sizes", sel: "", w: "Clock" },
    selected: "",
    screenKeys: { current: undefined },
    composer: () => null,
    setComposing: () => {},
    commit,
    ...over,
  }) as unknown as QaPage;

beforeEach(() => {
  commit.mockClear();
  pageKeys.mockClear();
  // as in the desktop app, where confirm answers later: what it returns at once is no answer
  vi.stubGlobal("confirm", vi.fn(() => Promise.resolve(false)));
  window.addEventListener("keydown", pageKeys);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.removeEventListener("keydown", pageKeys);
});

describe.each([
  ["the Notes screen", NotesScreen],
  ["the Notes tab", RightCard],
])("Clear fixed on %s", (_where, View) => {
  const open = async (over?: Partial<QaPage>) => {
    const user = userEvent.setup({ delay: null });
    const { container, rerender } = render(<View {...page(over)} />);
    if (View === RightCard) await user.click(screen.getByRole("button", { name: /^All widgets/ }));
    const button = container.querySelector<HTMLElement>("[data-qa2-clear-fixed]")!;
    await user.click(button);
    return { user, button, becomes: (now: Partial<QaPage>) => rerender(<View {...page({ ...over, ...now })} />) };
  };
  const question = () => screen.findByRole("alertdialog", { name: "Remove the 2 fixed notes?" });

  it("clears nothing until it is confirmed, then once", async () => {
    await open();
    expect(commit).not.toHaveBeenCalled();
    const remove = within(await question()).getByRole("button", { name: "Remove notes" });
    fireEvent.click(remove);
    fireEvent.click(remove);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(commit.mock.calls).toEqual([[{ clear: "fixed" }, "Cleared 2 fixed notes."]]);
  });

  it("keeps the notes on Keep and on Escape, and gives the button the focus back", async () => {
    const { user, button } = await open();
    const keep = within(await question()).getByRole("button", { name: "Keep notes" });
    await waitFor(() => expect(document.activeElement).toBe(keep));
    await user.click(keep);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(button));

    await user.click(button);
    await question();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(button));
    expect(commit).not.toHaveBeenCalled();
  });

  it("keeps the page's keys out of it while it asks", async () => {
    const { user } = await open();
    const keep = within(await question()).getByRole("button", { name: "Keep notes" });
    await waitFor(() => expect(document.activeElement).toBe(keep));
    pageKeys.mockClear();
    await user.keyboard("cn{Escape}");
    expect(pageKeys).not.toHaveBeenCalled();
  });

  it.each([
    ["the fixed notes go", { fixedNotes: 0 }],
    ["the notes turn read-only", { readOnly: true }],
  ])("closes when %s while it asks, and doesn't come back by itself", async (_what, now) => {
    const { becomes } = await open();
    await question();
    becomes(now);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    becomes({});
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(commit).not.toHaveBeenCalled();
  });

  it("copies read-only notes without a question", async () => {
    await open({ readOnly: true, notesKind: "read-only" });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(commit).toHaveBeenCalledTimes(1);
  });
});
