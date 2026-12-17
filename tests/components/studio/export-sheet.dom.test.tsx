// @vitest-environment happy-dom
// The Export sheet's screen row: the file it saves is the text Copy JSON copies, and it says which images are not in it and why.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ExportSheet } from "@/components/studio/export-sheet";
import { parseProfileFile } from "@/components/studio/profile-file";
import { defaultConfig, type DashboardConfig } from "@/lib/layout";

const A = `${"a".repeat(64)}.png`;
const B = `${"b".repeat(64)}.png`;
const files = new Map<string, () => Response>();
const saved: Blob[] = [];
const copied = vi.fn(async (_text: string) => {});

/** A screen with one image behind everything and another behind its page. */
function config(): DashboardConfig {
  const base = defaultConfig();
  const [first] = base.profiles;
  const [page] = first.pages;
  return { ...base, profiles: [{ ...first, name: "Desk", background: { type: "image", src: `/api/assets/${A}` }, pages: [{ ...page, placements: [{ ...page.placements[0], settings: { logo: `/api/assets/${B}` } }] }] }] } as DashboardConfig;
}

beforeEach(() => {
  files.clear();
  saved.length = 0;
  copied.mockClear();
  vi.stubGlobal("fetch", vi.fn(async (url: string) => files.get(url.split("/").pop()!)?.() ?? new Response(null, { status: 404 })));
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => (saved.push(b as Blob), "blob:saved"));
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copied } });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const show = (c = config()) => {
  const toast = vi.fn();
  const sheet = (open: boolean) => <ExportSheet open={open} request={{}} config={c} screen={c.profiles[0]} pageName="Main" pageCanvas={undefined} onExportPage={() => {}} onClose={() => {}} toast={toast} />;
  const { rerender } = render(sheet(true));
  const row = within(screen.getByRole("region", { name: "Export this screen" }));
  const button = row.getByRole<HTMLButtonElement>("button", { name: "Export screen" });
  return { toast, row, button, close: () => rerender(sheet(false)), ready: () => waitFor(() => expect(button.disabled).toBe(false)) };
};
const image = (size: number) => () => new Response(new Uint8Array(size));

it("saves and copies the same text, with the screen's images in it, and says nothing is left out", async () => {
  files.set(A, image(300)).set(B, image(30));
  const { toast, row, button, ready } = show();
  await ready();
  expect(row.queryByText(/left out/i)).toBeNull();
  fireEvent.click(button);
  await waitFor(() => expect(toast).toHaveBeenCalledWith("Exported Desk"));
  fireEvent.click(row.getByRole("button", { name: "Copy JSON" }));
  expect(copied).toHaveBeenCalledWith(await saved[0].text());
  expect(await parseProfileFile(await saved[0].text())).toMatchObject({ assets: [{ id: B }, { id: A }] });
});

it("says an image was too large for the file only when it was", async () => {
  files.set(A, image(4 * 1024 * 1024)).set(B, image(30));
  const { toast, row, button, ready } = show();
  await ready();
  expect(row.getByText("Left out: an image that didn’t fit in the file’s 5 MB")).toBeTruthy();
  expect(row.queryByRole("button", { name: "Try again" })).toBeNull();
  fireEvent.click(button);
  await waitFor(() => expect(toast).toHaveBeenCalledWith("Exported Desk · left out: an image that didn’t fit in the file’s 5 MB"));
});

it("says an image couldn't be read, and Try again reads it", async () => {
  files.set(A, () => new Response(null, { status: 503 })).set(B, image(30));
  const { toast, row, button, ready } = show();
  await ready();
  expect(row.getByText("Left out: an image that couldn’t be read")).toBeTruthy();
  fireEvent.click(button);
  await waitFor(() => expect(toast).toHaveBeenCalledWith("Exported Desk · left out: an image that couldn’t be read"));
  files.set(A, image(300));
  fireEvent.click(row.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(row.queryByText(/left out/i)).toBeNull());
  await ready();
  fireEvent.click(button);
  await waitFor(() => expect(saved).toHaveLength(2));
  expect(await parseProfileFile(await saved[1].text())).toMatchObject({ assets: [{ id: B }, { id: A }] });
});

it("keeps the focus in its row when Try again goes", async () => {
  files.set(A, () => new Response(null, { status: 503 })).set(B, image(30));
  const { row, button, ready } = show();
  const again = await row.findByRole("button", { name: "Try again" });
  files.set(A, image(300));
  again.focus();
  fireEvent.click(again);
  const region = screen.getByRole("region", { name: "Export this screen" });
  expect(region.contains(document.activeElement)).toBe(true);
  await ready();
  expect(region.contains(document.activeElement)).toBe(true);
  expect(button.disabled).toBe(false);
});

it("stops reading the images when it closes", async () => {
  const signals: AbortSignal[] = [];
  vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) => new Promise((_, reject) => (signals.push(init.signal!), init.signal!.addEventListener("abort", () => reject(init.signal!.reason))))));
  const c = config();
  const [page] = c.profiles[0].pages;
  const many = Array.from({ length: 16 }, (_, k) => ({ ...page, id: `p${k}`, placements: [{ ...page.placements[0], settings: { logo: `/api/assets/${k.toString(16).repeat(64)}.png` } }] }));
  const { close } = show({ ...c, profiles: [{ ...c.profiles[0], pages: many }] });
  await waitFor(() => expect(signals.length).toBeGreaterThan(0));
  const asked = signals.length;
  close();
  await new Promise((r) => setTimeout(r, 20));
  expect(signals.every((s) => s.aborted)).toBe(true);
  expect(signals).toHaveLength(asked);
});

it("offers no retry for images that are gone from the server", async () => {
  const { row, ready } = show();
  await ready();
  expect(row.getByText("Left out: 2 images no longer on the server")).toBeTruthy();
  expect(row.queryByRole("button", { name: "Try again" })).toBeNull();
});
