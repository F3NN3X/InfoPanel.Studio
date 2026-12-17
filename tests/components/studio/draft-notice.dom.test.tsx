// @vitest-environment happy-dom
// The Studio's notice when a save is refused for files deleted from the server: where they are used, and the ways on.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import DraftNotice from "@/components/studio/draft-notice";
import { placesOfFiles } from "@/components/studio/missing-files";
import type { Draft } from "@/lib/config-drafts";
import { defaultConfig, type DashboardConfig } from "@/lib/layout";

afterEach(cleanup);

const A = "a".repeat(64);
const B = "b".repeat(64);

/** Two screens: the first shows A behind everything, a widget on the second shows B. */
function config(): DashboardConfig {
  const base = defaultConfig();
  const [screen0] = base.profiles;
  const widget = { ...screen0.pages[0].placements[0], name: "Logo bar", settings: { logo: `/api/assets/${B}.png` } };
  return {
    ...base,
    profiles: [
      { ...screen0, name: "Desk", background: { type: "image", src: `/api/assets/${A}.png` } },
      { ...screen0, id: "wall", name: "Wall", pages: [{ ...screen0.pages[0], name: "Main", placements: [widget] }] },
    ],
  } as DashboardConfig;
}

it("finds a file in a screen's background, in a widget, and outside the screens", () => {
  expect(placesOfFiles(config(), [A])).toEqual(["Desk"]);
  expect(placesOfFiles(config(), [A, B])).toEqual(["Desk", "Wall › Main › Logo bar"]);
  expect(placesOfFiles({ ...config(), panelPresets: [{ src: A }] } as unknown as DashboardConfig, [A])).toEqual(["Desk", "a saved preset"]);
  expect(placesOfFiles(config(), ["c".repeat(64)])).toEqual([]);
});

const show = (over: Partial<Parameters<typeof DraftNotice>[0]>) => {
  const onSaveAgain = vi.fn();
  render(<DraftNotice config={config()} conflict="" loadFailed={false} storageFailed={false} onSaveAgain={onSaveAgain} onDismiss={() => {}} onRestore={() => {}} {...over} />);
  return onSaveAgain;
};

it("says what is missing and where, that the edits are kept, and saves again or without it", () => {
  const onSaveAgain = show({ missing: [B] });
  const text = screen.getByRole("alert").textContent;
  expect(text).toContain("a file your edits use was deleted from the server (Wall › Main › Logo bar)");
  expect(text).toContain("Your edits are kept in this browser.");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(onSaveAgain).toHaveBeenLastCalledWith(false);
  fireEvent.click(screen.getByRole("button", { name: "Save anyway" }));
  expect(onSaveAgain).toHaveBeenLastCalledWith(true);
  expect(screen.getByRole("button", { name: "Export draft" })).toBeTruthy();
});

it("says it when the server can't check whether a file was deleted, with the same ways on", () => {
  const onSaveAgain = show({ missing: [B], unchecked: true });
  const text = screen.getByRole("alert").textContent;
  expect(text).toContain("Not saved: the server can't check right now whether a file your edits use was deleted (Wall › Main › Logo bar). Choose Try again in a moment.");
  expect(text).toContain("Your edits are kept in this browser.");
  expect(text).not.toContain("deleted from the server");
  const anyway = screen.getByRole("button", { name: "Save anyway" });
  expect(anyway.title).toBe("Saves your edits; a file that was deleted stays blank");
  fireEvent.click(anyway);
  expect(onSaveAgain).toHaveBeenLastCalledWith(true);
  cleanup();
  show({ missing: [A, B], unchecked: true });
  expect(screen.getByRole("alert").textContent).toContain("whether 2 files your edits use were deleted (");
});

it("doesn't promise the edits are kept when they could not be stored, and is quiet with nothing missing", () => {
  show({ missing: [A, B], storageFailed: true });
  expect(screen.getByRole("alert").textContent).toContain("2 files your edits use were deleted");
  expect(screen.getByRole("alert").textContent).not.toContain("kept in this browser");
  cleanup();
  show({ storageFailed: true });
  expect(screen.queryByRole("button", { name: "Save anyway" })).toBeNull();
});

it("asks before it discards a draft, also in the desktop app, whose confirm answers later", async () => {
  vi.stubGlobal("confirm", vi.fn(async () => false));
  const draft = { key: "infopanel-dashboard:draft:t", time: 1, base: null, config: config() } as unknown as Draft;
  localStorage.setItem(draft.key, JSON.stringify(draft));
  const onDismiss = vi.fn();
  show({ draft, onDismiss });
  const ask = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Discard draft" }));
    return within(await screen.findByRole("alertdialog"));
  };
  fireEvent.click((await ask()).getByRole("button", { name: "Keep draft" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(localStorage.getItem(draft.key)).not.toBeNull();
  expect(onDismiss).not.toHaveBeenCalled();
  fireEvent.click((await ask()).getByRole("button", { name: "Discard draft" }));
  expect(localStorage.getItem(draft.key)).toBeNull();
  expect(onDismiss).toHaveBeenCalledTimes(1);
  vi.unstubAllGlobals();
});
