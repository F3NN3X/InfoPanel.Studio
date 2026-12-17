// @vitest-environment happy-dom
// The Widgets page when the server can't read its widgets, or one of them: what is listed and said, and that nothing is removed or replaced
// on the word of an old list.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WidgetsPage from "@/components/widgets-page/widgets-page";
import { exportPackage } from "@/widgets/recipe/package";
import { forgetRecipe } from "@/widgets/recipe/store";
import { fixtureFiles } from "../../widgets/recipe/fixture-files";
import { bodyReads } from "../../setup/body-reads";

const { settled } = bodyReads(act);

vi.mock("@/components/studio/add-preview", () => ({ WidgetStage: () => null }));
vi.mock("@/components/widgets-page/recipe-preview", async (actual) => ({ ...(await actual<object>()), RecipePreview: () => null }));

const FILES = fixtureFiles("cpu-card");
const CARD = { id: "recipe:cpu-card", kind: "recipe", name: "CPU card", version: "1.0.0", size: 10, origin: "studio", trust: "unsigned" };
const HELD = { ...CARD, name: CARD.id, version: "", trust: "refused:it can't be read right now", unreadable: true };
const DOWN = () => Response.json({ error: "can't be read", code: "store_unreadable" }, { status: 503 });

const CODE = { id: "ext:test.example", kind: "code", name: "CPU ring", version: "1.0.0", size: 10, origin: "import", trust: "user:Test" };
const SWITCHES = () => Response.json({ on: true, env: true, off: ["ext:other.one"] });

let list: () => Response;
let switches: () => Response | Promise<Response>;
let writes: string[];
/** The code widgets whose manifest was asked for: by a load, or by a check after a switch. */
let checked: string[];
/** The bodies of the writes to the switches. */
let switched: unknown[];
/** The recipe's files as the server holds them, and the one it can't read now. */
let stored: typeof FILES;
let unreadFile: string | undefined;
beforeEach(() => {
  stored = FILES;
  writes = [];
  checked = [];
  switched = [];
  switches = SWITCHES;
  unreadFile = undefined;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (init?.method === "PUT") switched.push(JSON.parse(String(init.body)));
    if (init?.method && init.method !== "GET") return writes.push(`${init.method} ${url}`), new Response(init.method === "DELETE" ? null : "{}", { status: init.method === "DELETE" ? 204 : 200 });
    if (url === "/api/widgets") return list();
    if (url === "/api/widgets/code") return switches();
    const manifest = /^\/api\/widgets\/(ext\..+)\/manifest\.json$/.exec(url);
    if (manifest) checked.push(manifest[1]);
    if (unreadFile && url.endsWith(unreadFile)) return DOWN();
    const file = stored.find((f) => url.startsWith("/api/widgets/recipe.") && url.endsWith(`/${f.path}`));
    return file ? new Response(file.bytes as BodyInit) : /\/widgets\/(recipe|ext)\./.test(url) ? new Response(null, { status: 404 }) : Response.json([]);
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  forgetRecipe(CARD.id);
});

const toast = vi.fn();
async function mount() {
  toast.mockClear();
  const r = render(<WidgetsPage bridge={{ toast, config: { profiles: [] } } as never} onShowEdit={() => {}} onOpenSources={() => {}} tab="widgets" onTab={() => {}} onRequestHandled={() => {}} gauges={{} as never} />);
  await act(async () => {});
  return r;
}
const card = () => document.querySelector<HTMLElement>(`[data-widget-card="${CARD.id}"]`);
const pickMenu = async (name: string) => {
  fireEvent.click(card()!);
  fireEvent.click(await screen.findByRole("button", { name: "More widget actions" }));
  fireEvent.click(await screen.findByRole("menuitem", { name }));
};
const importCard = () => act(async () => void fireEvent.change(screen.getByLabelText("Import a widget package"), { target: { files: [new File([exportPackage(FILES) as BlobPart], "cpu.widget.zip")] } }));

describe("the Widgets page while the switches' file is damaged", () => {
  it("says why every code widget is off and what switching them on does, until it has", async () => {
    list = () => Response.json([]);
    switches = () => Response.json({ on: false, env: true, off: [], damaged: true });
    await mount();
    const said = await screen.findByRole("status");
    expect(said.textContent).toContain("is damaged, so all of them are off");
    expect(said.textContent).toContain("every code widget stored here off by itself");
    const master = screen.getByRole("switch", { name: "Third-party code widgets" });
    expect(master.getAttribute("aria-checked")).toBe("false");
    list = () => Response.json([{ ...CODE, off: true }]);
    switches = () => Response.json({ on: true, env: true, off: [CODE.id] });
    await act(async () => void fireEvent.click(master));
    expect(switched).toEqual([{ on: true }]);
    expect(toast).toHaveBeenCalledWith("Third-party code widgets are on, each of them still off by itself");
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });
});

describe("the Widgets page while widgets can't be read", () => {
  it("says so instead of listing none, keeps the list it had, and reads it again on Try again", async () => {
    list = () => Response.json([CARD]);
    const first = await mount();
    await waitFor(() => expect(card()).toBeTruthy());
    first.unmount();
    list = DOWN;
    await mount();
    expect((await screen.findByRole("status")).textContent).toContain("Your widgets can't be read right now, so these are from the last time they could.");
    expect(card()).toBeTruthy();
    expect(screen.queryByText(/No imported widgets/)).toBeNull();
    list = () => Response.json([]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(card()).toBeNull());
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText(/No imported widgets/)).toBeTruthy();
  });

  it("gives one that can't be read no verdict on its signature", async () => {
    list = () => Response.json([HELD]);
    await mount();
    await waitFor(() => expect(card()).toBeTruthy());
    fireEvent.click(card()!);
    expect(document.querySelector('[data-trust="unreadable"]')?.textContent).toContain("Can't be read right now");
    expect(document.body.textContent).not.toMatch(/signature does not check out|Refused/);
    // and once it reads it is drawn: nothing kept its files for missing
    list = () => Response.json([CARD]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Edit recipe" })).toBeTruthy());
    expect((screen.getByRole("button", { name: "Edit recipe" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("a list that is old by now", () => {
  it.each([
    ["can't be read", DOWN, "Not removed: your widgets can't be read right now"],
    ["holds another version", () => Response.json([{ ...CARD, version: "2.0.0" }]), "Not removed: CPU card has changed since it was listed here. Look at it again first"],
  ])("removes nothing when the store %s", async (_, now, said) => {
    list = () => Response.json([CARD]);
    await mount();
    await waitFor(() => expect(card()).toBeTruthy());
    list = now;
    await pickMenu("Remove");
    await waitFor(() => expect(toast).toHaveBeenCalledWith(said));
    expect(writes).toEqual([]);
    list = () => Response.json([CARD]);
  });

  it("removes the one shown when the store still holds it", async () => {
    list = () => Response.json([CARD]);
    await mount();
    await waitFor(() => expect(card()).toBeTruthy());
    await pickMenu("Remove");
    await waitFor(() => expect(writes).toEqual(["DELETE /api/widgets/recipe.cpu-card"]));
  });

  it("replaces nothing it doesn't list without the question, and imports nothing when it can't know", async () => {
    list = () => Response.json([]);
    await mount();
    list = DOWN;
    await importCard();
    expect((await screen.findByRole("alert")).textContent).toContain("it isn't known what this would replace");
    // another window has stored one since
    list = () => Response.json([{ ...CARD, version: "0.9.0" }]);
    stored = FILES.map((f) => (f.path === "manifest.json" ? { ...f, bytes: new TextEncoder().encode(JSON.stringify({ files: [] })) } : f));
    await importCard();
    expect((await screen.findByRole("alertdialog")).textContent).toContain("Installed: CPU card 0.9.0 (yours)");
    // and by the time of the answer, another one again
    list = () => Response.json([{ ...CARD, version: "0.9.5" }]);
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Not replaced: CPU card has changed since it was listed here. Look at it again first"));
    expect(writes).toEqual([]);
  });
});

describe("turning a code widget off", () => {
  const code = () => document.querySelector<HTMLElement>(`[data-widget-card="${CODE.id}"]`);
  const turnOff = async () => {
    await waitFor(() => expect(code()).toBeTruthy());
    fireEvent.click(code()!);
    fireEvent.click(await screen.findByRole("button", { name: "More widget actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Turn this widget off" }));
  };

  it.each([
    ["the server fails", DOWN],
    ["there is no network", () => Promise.reject(new TypeError("no network"))],
    ["the answer isn't one", () => Response.json([])],
  ])("writes no list while the switches can't be read (%s), and then keeps the others off", async (_, now) => {
    list = () => Response.json([CODE]);
    switches = now;
    await mount();
    await turnOff();
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Not switched: which widgets are off can't be read right now. Try again in a moment"));
    expect(switched).toEqual([]);
    switches = SWITCHES;
    await turnOff();
    await waitFor(() => expect(switched).toEqual([{ off: ["ext:other.one", CODE.id] }]));
  });

  it("goes by the switches as they are now, not as they were when the page opened", async () => {
    list = () => Response.json([CODE]);
    await mount();
    switches = () => Response.json({ on: true, env: true, off: ["ext:other.one", "ext:another.two"] });
    await turnOff();
    await waitFor(() => expect(switched).toEqual([{ off: ["ext:other.one", "ext:another.two", CODE.id] }]));
  });
});

describe("the switch for all code widgets", () => {
  it("has every one of them checked at once", async () => {
    const ids = ["ext:test.one", "ext:test.two", "ext:test.three"];
    list = () => Response.json(ids.map((id) => ({ ...CODE, id, name: id })));
    await mount();
    await waitFor(() => expect(document.querySelectorAll('[data-widget-card^="ext:"]')).toHaveLength(3));
    await settled();
    checked = [];
    await act(async () => void fireEvent.click(screen.getByRole("switch", { name: "Third-party code widgets" })));
    await settled();
    expect(switched).toEqual([{ on: false }]);
    expect(checked.sort()).toEqual(["ext.test.one", "ext.test.three", "ext.test.two"]);
  });
});

describe("exporting a widget with a file that can't be read", () => {
  const made = vi.fn(() => "blob:x");
  beforeEach(() => {
    made.mockClear();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: made, revokeObjectURL: () => {} }));
  });
  const PICTURED = fixtureFiles("gpu-card");
  const picture = PICTURED.find((f) => f.path.startsWith("images/"))!.path;
  const W = { ...CARD, id: "recipe:gpu-card", name: "GPU card" };
  const exportIt = async () => {
    const at = () => document.querySelector<HTMLElement>(`[data-widget-card="${W.id}"]`);
    await waitFor(() => expect(at()).toBeTruthy());
    fireEvent.click(at()!);
    fireEvent.click(await screen.findByRole("button", { name: "Export" }));
  };
  afterEach(() => forgetRecipe(W.id));

  it.each(["manifest.json", "recipe.json", picture])("hands out no file while %s can't be read, and the whole package once it can", async (file) => {
    list = () => Response.json([W]);
    stored = PICTURED;
    await mount();
    await settled();
    unreadFile = file;
    await exportIt();
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Not exported: a file of it can't be read right now. Try again in a moment"));
    expect(made).not.toHaveBeenCalled();
    unreadFile = undefined;
    await exportIt();
    await waitFor(() => expect(made).toHaveBeenCalledTimes(1));
  });

  it("says why when the stored files are no package any more", async () => {
    list = () => Response.json([W]);
    stored = PICTURED;
    await mount();
    await settled();
    stored = PICTURED.filter((f) => f.path !== picture);
    await exportIt();
    await waitFor(() => expect(toast.mock.calls.flat().join()).toMatch(/Not exported: .*images\//));
    expect(made).not.toHaveBeenCalled();
  });
});
