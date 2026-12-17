// @vitest-environment happy-dom
// The uploaded files popover's clean up: the list it shows can be minutes old when the delete is confirmed, so every file is
// checked again then, by this browser (its unsaved edits and drafts) and by the server (everything saved).
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MediaLibrary } from "@/components/studio/media-library";
import { clearDraft, newDraftKey, writeDraft } from "@/lib/config-drafts";
import type { EditorOpen } from "@/lib/gauge-studio/open";
import { closeSession, keepCopy, openSession } from "@/lib/gauge-studio/session";
import type { DashboardConfig } from "@/lib/layout";
import { bodyReads } from "../../setup/body-reads";

const { settled } = bodyReads(act);

const id = (c: string) => `${c.repeat(64)}.png`;
const asset = (c: string) => ({ id: id(c), url: `/api/assets/${id(c)}`, type: "image/png", kind: "image", size: 10, mtime: 1 });
const naming = (c: string) => ({ profiles: [{ id: "desk", background: { type: "image", src: `/api/assets/${id(c)}` } }] }) as unknown as DashboardConfig;

/** The server: the files it holds, those something saved names by now, and what it was asked to delete. */
let held: string[];
let used: Set<string>;
let deletes: string[];
/** What is saved can't all be read. */
let unreadable: boolean;
/** Holds the clean up's answer back until it resolves. */
let answer: Promise<void>;
/** The same for the list, and whether it can be read at all. */
let listed: Promise<void>;
let listFails: boolean;
beforeEach(() => {
  held = ["a", "b", "c"];
  used = new Set();
  deletes = [];
  unreadable = false;
  answer = Promise.resolve();
  listed = Promise.resolve();
  listFails = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, "http://x");
      if (url.pathname === "/api/assets/clean-up") {
        await answer;
        if (unreadable) return new Response("", { status: 503 });
        const ids = (JSON.parse(String(init?.body)) as { ids: string[] }).ids.filter((i) => held.includes(i[0]));
        deletes.push(`${ids.map((i) => i[0]).join(" ")} if unused`);
        const deleted = ids.filter((i) => !used.has(i[0]));
        held = held.filter((c) => !deleted.includes(id(c)));
        return Response.json({ deleted, used: ids.filter((i) => used.has(i[0])), failed: [] });
      }
      if (init?.method === "DELETE") {
        const c = url.pathname.split("/").pop()![0];
        deletes.push(c);
        held = held.filter((h) => h !== c);
        return new Response(null, { status: 204 });
      }
      const only = url.searchParams.get("unused") === "1";
      await listed;
      if (listFails) return new Response("", { status: 503 });
      if (only && unreadable) return new Response("", { status: 503 });
      return Response.json(held.filter((c) => !only || !used.has(c)).map(asset));
    })
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** Opens the popover and asks for the clean up, up to its confirm. */
async function askToCleanUp() {
  render(<MediaLibrary kind="image" value={undefined} onPick={() => {}} />);
  fireEvent.click(screen.getByTitle("Uploaded files"));
  await screen.findByText("3 unused (images and videos)");
  fireEvent.click(screen.getByRole("button", { name: "Clean up unused…" }));
  return () => fireEvent.click(screen.getByRole("button", { name: "Delete 3" }));
}

describe("cleaning up the uploaded files", () => {
  it("keeps a file another editor has saved since the list was read, deletes the rest and says so", async () => {
    const confirm = await askToCleanUp();
    used.add("a");
    confirm();
    expect((await screen.findByRole("status")).textContent).toBe("Deleted 2 files. Kept 1 that is in use now.");
    await settled();
    expect(held).toEqual(["a"]);
    expect(deletes).toEqual(["a b c if unused"]);
    expect(screen.getByText("in use")).toBeTruthy();
  });

  it("keeps a file a draft written since names, without asking the server to delete it", async () => {
    const confirm = await askToCleanUp();
    // another window's: only its storage is shared with this one
    localStorage.setItem("infopanel-dashboard:draft:v1:other", JSON.stringify({ base: null, config: naming("b"), time: 1 }));
    confirm();
    await screen.findByRole("status");
    expect(deletes).toEqual(["a c if unused"]);
    expect(held).toEqual(["b"]);
  });

  it("keeps a file this window's unsaved edit names, even when the draft could not be stored", async () => {
    const confirm = await askToCleanUp();
    const key = newDraftKey();
    const storage = localStorage;
    vi.stubGlobal("localStorage", {
      setItem: () => {
        throw new DOMException("Full", "QuotaExceededError");
      },
    });
    expect(writeDraft(key, "base", naming("c"))).toBe(false);
    vi.stubGlobal("localStorage", storage);
    confirm();
    await screen.findByRole("status");
    expect(held).toEqual(["c"]);
    clearDraft(key);
  });

  it("deletes nothing while this browser's drafts can't be read, and works again once they can", async () => {
    const confirm = await askToCleanUp();
    localStorage.setItem("infopanel-dashboard:draft:v1:other", JSON.stringify({ base: null, config: naming("b"), time: 1 }));
    const storage = localStorage;
    vi.stubGlobal("localStorage", {
      "infopanel-dashboard:draft:v1:other": "",
      getItem: () => {
        throw new Error("unavailable");
      },
    });
    confirm();
    expect((await screen.findByRole("alert")).textContent).toMatch(/unsaved drafts/);
    await settled();
    expect(deletes).toEqual([]);
    // the files still show; none is offered as unused
    expect(screen.getAllByTitle("Use this image")).toHaveLength(3);
    expect(screen.getByText("0 unused (images and videos)")).toBeTruthy();
    vi.stubGlobal("localStorage", storage);
    cleanup();
    render(<MediaLibrary kind="image" value={undefined} onPick={() => {}} />);
    fireEvent.click(screen.getByTitle("Uploaded files"));
    expect(await screen.findByText("2 unused (images and videos)")).toBeTruthy();
  });

  it("keeps the new frames of a gauge left open in the editor, which only its working copy names", async () => {
    const confirm = await askToCleanUp();
    const { id: editor } = openSession({ kind: "frames" } as unknown as EditorOpen);
    keepCopy(editor, { state: { frames: [{ id: id("a") }] } });
    confirm();
    await screen.findByRole("status");
    expect(held).toEqual(["a"]);
    closeSession();
    cleanup();
    render(<MediaLibrary kind="image" value={undefined} onPick={() => {}} />);
    fireEvent.click(screen.getByTitle("Uploaded files"));
    expect(await screen.findByText("1 unused (images and videos)")).toBeTruthy();
  });

  it("says why nothing is offered, or deleted, while the server can't read everything", async () => {
    const confirm = await askToCleanUp();
    unreadable = true;
    confirm();
    expect((await screen.findByRole("alert")).textContent).toMatch(/server can't read everything/);
    expect(held).toEqual(["a", "b", "c"]);
    cleanup();
    render(<MediaLibrary kind="image" value={undefined} onPick={() => {}} />);
    fireEvent.click(screen.getByTitle("Uploaded files"));
    expect((await screen.findByRole("alert")).textContent).toMatch(/server can't read everything/);
    await settled();
    expect(await screen.findByText("0 unused (images and videos)")).toBeTruthy();
    expect(screen.getAllByTitle("Use this image")).toHaveLength(3);
  });

  it("lets no file be picked while a clean up runs: it may be the one that goes", async () => {
    const confirm = await askToCleanUp();
    let go = () => {};
    answer = new Promise((resolve) => (go = resolve));
    confirm();
    const tiles = () => screen.getAllByTitle("Use this image") as HTMLButtonElement[];
    await waitFor(() => expect(tiles().every((t) => t.disabled)).toBe(true));
    for (const name of ["Delete 3", "Cancel"]) expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getAllByTitle("Delete from the server") as HTMLButtonElement[]).every((b) => b.disabled)).toBe(true);
    used.add("a");
    go();
    await screen.findByRole("status");
    await waitFor(() => expect(tiles().map((t) => t.disabled)).toEqual([false]));
  });

  it("still deletes one picked file on its own, used or not: that is asked for by name", async () => {
    await askToCleanUp();
    used.add("a");
    const [bin] = screen.getAllByTitle("Delete from the server");
    fireEvent.click(bin);
    fireEvent.click(screen.getByTitle("Click again to delete"));
    await waitFor(() => expect(deletes).toEqual(["a"]));
  });

  it("keeps the files in view while the list is read again after a delete, and offers none when that fails", async () => {
    await askToCleanUp();
    let go = () => {};
    listed = new Promise((resolve) => (go = resolve));
    fireEvent.click(screen.getAllByTitle("Delete from the server")[0]);
    fireEvent.click(screen.getByTitle("Click again to delete"));
    await waitFor(() => expect(deletes).toEqual(["a"]));
    expect(screen.getAllByTitle("Use this image")).toHaveLength(3);
    listFails = true;
    go();
    await screen.findByRole("alert");
    expect(screen.queryAllByTitle("Use this image")).toHaveLength(0);
  });
});
