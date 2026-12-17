// @vitest-environment happy-dom
// The packages a change was cut short for, in the Installed section: what is said, Put back after the sheet, and Remove.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InstalledPanel } from "@/components/marketplace/installed-panel";
import { refreshPackages } from "@/widgets/scripted/packages";
import { bodyReads } from "../../setup/body-reads";

// the section reads on after a test has seen enough
bodyReads(act);

const ID = "plugin.me.clock";
const SHA = "a".repeat(64);
const copy = (over: object) => ({ manifestSha256: SHA, copySha256: "b".repeat(64), name: "My clock", kind: "widget", version: "1.0.0", grants: ["sensors:libre."], trust: { state: "unverified", signer: null, reason: null }, problems: [], installedAt: "2026-12-01T10:00:00Z", ...over });
const BROKEN = copy({ manifestSha256: null, copySha256: "c".repeat(64), name: null, version: null, trust: null, problems: ["widget.json is not JSON"] });
const PULLED = copy({ copySha256: "d".repeat(64), version: "0.9.0", trust: { state: "revoked", signer: "themely", reason: "Themely pulled this version" } });

/** packages.rs, as far as these rows go. */
function server(opts: { list?: object[]; copies?: object[]; waiting?: boolean; unread?: boolean; widget?: string; inPlace?: object; refuse?: { status: number; body: object } } = {}) {
  const state = { waiting: opts.waiting ?? !opts.widget, widget: opts.widget, list: opts.list ?? [] };
  const writes: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (url.startsWith("/api/packages?check=1")) return Response.json({ ...copy({}), id: ID, title: "My clock", checkOnly: true, installed: null, origin: "import" });
      if (method !== "GET") {
        writes.push(`${method} ${url}`);
        if (opts.refuse) return Response.json(opts.refuse.body, { status: opts.refuse.status });
        state.waiting = false;
        state.widget = undefined;
        if (method === "POST") state.list = [{ id: ID, kind: "widget", title: "My clock", origin: "import", trust: { state: "unverified" }, manifest: {} }];
        return method === "POST" ? Response.json(state.list[0]) : new Response(null, { status: 204 });
      }
      if (opts.unread && url.endsWith("/copies")) return Response.json({ error: "the packages folder can't be read", code: "store_unreadable" }, { status: 503 });
      if (url === `/api/packages/${ID}/copies`) return Response.json(opts.copies ?? [copy({}), BROKEN, PULLED]);
      if (url === "/api/widgets") return Response.json(state.widget && opts.inPlace ? [opts.inPlace] : [], { headers: state.widget ? { "X-Recovery-Pending": state.widget } : {} });
      if (url === "/api/packages") return Response.json(state.list, { headers: state.waiting ? { "X-Recovery-Pending": ID } : {} });
      return Response.json([]);
    }),
  );
  return writes;
}

async function panel() {
  await refreshPackages();
  const toast = vi.fn();
  render(<InstalledPanel onAdd={vi.fn()} toast={toast} />);
  const row = await screen.findByTestId("waiting-package");
  return { toast, row };
}

describe("a package whose change was cut short", () => {
  beforeEach(() => vi.unstubAllGlobals());
  afterEach(() => vi.unstubAllGlobals());

  it("says what happened and what each copy is, with Put back for the one that could run", async () => {
    server();
    const { row } = await panel();
    expect(row.textContent).toContain("A change to this package was cut short. Its copies were kept");
    expect(row.textContent).toContain("Unsigned file");
    expect(row.textContent).toContain("widget.json is not JSON");
    expect(row.textContent).toContain("Themely pulled this version");
    expect(screen.getAllByRole("button", { name: "Put back…" })).toHaveLength(1);
  });

  it("puts an unsigned copy back only after the sheet says nobody signed it and what it can do", async () => {
    const writes = server();
    const { toast } = await panel();
    fireEvent.click(screen.getByRole("button", { name: "Put back…" }));
    const sheet = await screen.findByRole("alertdialog");
    expect(sheet.textContent).toContain("Nobody signed it");
    expect(sheet.textContent).toContain("It can:");
    expect(writes).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Put back" }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Put back My clock 1.0.0"));
    expect(writes).toEqual([`POST /api/packages/${ID}/restore?manifestSha256=${SHA}&copySha256=${"b".repeat(64)}`]);
    await waitFor(() => expect(screen.queryByTestId("waiting-package")).toBeNull());
    expect(screen.getByTestId("installed-package").textContent).toContain("My clock");
  });

  it("gives no verdict on a copy that can't be read right now, and says so before all are removed", async () => {
    const held = copy({ manifestSha256: null, copySha256: null, name: null, version: null, trust: null, unreadable: true, problems: ["widget.css: can't be read: Access is denied."] });
    const writes = server({ copies: [held] });
    const { row } = await panel();
    expect(row.textContent).toContain("Can't be read right now");
    expect(row.textContent).not.toMatch(/damaged|Refused|Access is denied/i);
    expect(screen.queryByRole("button", { name: "Put back…" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove…" }));
    expect((await screen.findByRole("alertdialog")).textContent).toContain("may be whole");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(writes).toEqual([]);
  });

  it("names a stored widget whose copies wait, and removes them", async () => {
    const writes = server({ widget: "recipe:clock" });
    const { row, toast } = await panel();
    expect(row.textContent).toContain("recipe:clock");
    expect(row.textContent).toContain("A change to this stored widget was cut short");
    expect(row.textContent).toContain("They are deleted when a widget with this id is imported or saved");
    fireEvent.click(screen.getByRole("button", { name: "Remove…" }));
    const asks = (await screen.findByRole("alertdialog")).textContent;
    expect(asks).toContain("deletes all kept copies");
    // one made in the builder has no file
    expect(asks).toContain("A widget you made here can't be brought back");
    expect(asks).not.toContain("You can import the widget again");
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Removed recipe:clock"));
    expect(writes).toEqual(["DELETE /api/widgets/recipe.clock"]);
    await waitFor(() => expect(screen.queryByTestId("waiting-package")).toBeNull());
  });

  it("says when the refused widget in its place goes too, which is whole", async () => {
    server({ widget: "recipe:clock", inPlace: { id: "recipe:clock", kind: "recipe", name: "Clock", version: "1.0.0", size: 1, origin: "import", trust: "refused:its key was removed" } });
    await panel();
    fireEvent.click(screen.getByRole("button", { name: "Remove…" }));
    expect((await screen.findByRole("alertdialog")).textContent).toContain("and the widget in its place too, which is whole but refused: its key was removed.");
  });

  it("asks before a package that can't be read right now is removed", async () => {
    const writes = server({ waiting: false, list: [{ id: ID, origin: "import", unreadable: true, problems: ["widget.css: can't be read"] }] });
    await refreshPackages();
    render(<InstalledPanel onAdd={vi.fn()} toast={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove…" }));
    const asks = (await screen.findByRole("alertdialog")).textContent;
    expect(asks).toContain("may be whole");
    expect(asks).toContain("any copies kept of it");
    expect(writes).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(writes).toEqual([`DELETE /api/packages/${ID}?origin=import&manifestSha256=none`]));
  });

  it.each([
    ["one that can be put back", {}, "put it back under Installed instead"],
    ["none that can be put back", { copies: [BROKEN, PULLED] }, "None of them can be put back."],
    ["one that can't be read", { copies: [BROKEN, copy({ manifestSha256: null, trust: null, unreadable: true })] }, "One of them can't be read right now and may be whole"],
    ["copies that can't be listed", { unread: true }, "They can't be read right now and may be whole"],
  ])("says on the install sheet that the kept copies go: %s", async (_, opts, said) => {
    server(opts);
    await panel();
    fireEvent.change(screen.getByLabelText("Package file"), { target: { files: [new File(["zip"], "clock.zip")] } });
    const sheet = (await screen.findByRole("alertdialog")).textContent;
    expect(sheet).toContain("Installing deletes the copies kept of it");
    expect(sheet).toContain(said);
    expect(sheet!.includes("put it back under Installed")).toBe(said.includes("put it back under Installed"));
  });

  it("reads the copies again after a refusal: they may have changed", async () => {
    server({ refuse: { status: 409, body: { error: "changed since it was listed", code: "package_changed" } } });
    const { toast } = await panel();
    const reads = () => vi.mocked(fetch).mock.calls.filter(([url]) => url === `/api/packages/${ID}/copies`).length;
    const before = reads();
    fireEvent.click(screen.getByRole("button", { name: "Put back…" }));
    fireEvent.click(await screen.findByRole("button", { name: "Put back" }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Not put back: changed since it was listed"));
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
  });

  it("offers nothing for copies it can't show", async () => {
    server({ unread: true });
    const { row } = await panel();
    expect(row.textContent).toContain("They can't be read right now");
    expect(row.querySelector("button")).toBeNull();
  });

  it("offers nothing while a folder with the id is under test", async () => {
    server({ list: [{ id: ID, kind: "widget", title: "My clock", origin: "unpacked", trust: { state: "unverified" } }] });
    const { row } = await panel();
    await waitFor(() => expect(row.textContent).toContain("Stop testing the folder with this id first"));
    expect(row.querySelector("button")).toBeNull();
  });

  it("says why the server refused, and keeps the row", async () => {
    server({ refuse: { status: 409, body: { error: "signed by someone else", code: "refused" } } });
    const { toast } = await panel();
    fireEvent.click(screen.getByRole("button", { name: "Put back…" }));
    fireEvent.click(await screen.findByRole("button", { name: "Put back" }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Not put back: signed by someone else"));
    expect(screen.getByTestId("waiting-package")).toBeTruthy();
  });

  it("removes the copies, naming the damaged one in their place when the list shows it", async () => {
    const writes = server();
    const { toast } = await panel();
    fireEvent.click(screen.getByRole("button", { name: "Remove…" }));
    expect((await screen.findByRole("alertdialog")).textContent).toContain("deletes all 3 kept copies");
    expect(writes).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Removed My clock"));
    expect(writes).toEqual([`DELETE /api/packages/${ID}?origin=pending&manifestSha256=none`]);
    await waitFor(() => expect(screen.queryByTestId("waiting-package")).toBeNull());
  });

  it("removes a damaged copy in its place as that one, from the row that asks first only", async () => {
    const writes = server({ list: [{ id: ID, origin: "import", problems: ["widget.json is not JSON"] }], copies: [copy({}), BROKEN] });
    await panel();
    await waitFor(() => expect(screen.getByTestId("installed-package").querySelector("button")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Remove…" }));
    expect((await screen.findByRole("alertdialog")).textContent).toContain("deletes both kept copies and the one in its place");
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(writes).toEqual([`DELETE /api/packages/${ID}?origin=import&manifestSha256=none`]));
  });
});
