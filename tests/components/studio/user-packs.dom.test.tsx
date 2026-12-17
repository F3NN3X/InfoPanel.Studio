// @vitest-environment happy-dom
// The pack importer behind Browse themes: an import shows the validator's issues in plain words and stores only a pack with no
// error; removing a pack that a level wears takes it off that level (Classic is drawn there) and says so.
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useImportedPacks } from "@/components/studio/use-imported-packs";
import { UserPacks, type PackImporterHandle } from "@/components/studio/user-packs";
import { forgetUserPack } from "@/looks/user-packs";
import { readPackDir } from "../../../tools/validate-pack.mjs";
import { bodyReads } from "../../setup/body-reads";

const { settled } = bodyReads(act);

// biome-ignore lint/suspicious/noExplicitAny: fixtures edit parsed JSON of any shape.
type Json = any;
const enc = (s: string) => new TextEncoder().encode(s);

/** Field Kit's files as a user's own pack `mine`, as `File`s with their folder path. */
function files(edit: (all: Map<string, Uint8Array>, pack: Json, look: Json) => void = () => {}): File[] {
  const src = readPackDir("tests/fixtures/packs/sample/field-kit", /\.tsx?$/);
  const all = new Map<string, Uint8Array>(src.files.filter((f: Json) => f.path !== "pack.css").map((f: Json) => [f.path, f.bytes]));
  const pack = structuredClone(src.pack) as Json;
  const look = structuredClone(src.look) as Json;
  pack.id = look.id = "mine";
  pack.fonts = pack.fonts.map((f: Json) => ({ ...f, family: f.family.replace("pack-", "pack-mine-") }));
  for (const k of Object.keys(look.fonts)) look.fonts[k] = look.fonts[k].replace("pack-", "pack-mine-");
  pack.assets = [...all].filter(([p]) => p.startsWith("assets/")).map(([p, b]) => ({ file: p.slice(7), bytes: b.length }));
  edit(all, pack, look);
  all.set("pack.json", enc(JSON.stringify(pack)));
  all.set("look.json", enc(JSON.stringify(look)));
  return [...all].map(([path, bytes]) => {
    const file = new File([bytes as BlobPart], path.split("/").pop()!);
    Object.defineProperty(file, "webkitRelativePath", { value: `mine/${path}` });
    return file;
  });
}

/** The files of a pick by their path in the pack (its folder taken off), as the server serves a staged import's. */
const staged = async (list: File[]) =>
  new Map(await Promise.all(list.map(async (f) => [(f as File & { webkitRelativePath: string }).webkitRelativePath.replace(/^mine\//, ""), new Uint8Array(await f.arrayBuffer())] as const)));

/** The fake server: a list of packs, a log of the requests, and the files of an import it stages (read back by its op). */
function server(list: { id: string; name: string; size: number }[], served = new Map<string, Uint8Array>()) {
  const log: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    log.push(`${init?.method ?? "GET"} ${url}`);
    if (url === "/api/packs" && (init?.method ?? "GET") === "GET") return new Response(JSON.stringify(list));
    if (url === "/api/packs/mine/stage") return Response.json({ id: "mine", name: "Mine", op: "op-1" });
    if (url === "/api/packs/mine/commit") return Response.json({ id: "mine", name: "Mine" });
    if (url === "/api/packs/mine/abort") return new Response(null, { status: 204 });
    const read = /^\/api\/packs\/mine\/(.+)\?op=op-1$/.exec(url)?.[1];
    const bytes = read ? served.get(read) : undefined;
    if (bytes) return new Response(bytes as BodyInit);
    if (init?.method === "DELETE") {
      list.splice(0, list.length);
      return new Response(null, { status: 204 });
    }
    return new Response("", { status: 404 });
  });
  return log;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  forgetUserPack("mine");
});

/** The importer with a ref, as Browse holds it (its Remove button is the detail pane's). */
function mount(onRemove: () => number = () => 0) {
  const ref = createRef<PackImporterHandle>();
  render(<UserPacks ref={ref} onChange={() => {}} onRemove={onRemove} />);
  return ref;
}

const pick = async (label: string, list: File[]) => {
  const input = screen.getByLabelText(label) as HTMLInputElement;
  Object.defineProperty(input, "files", { value: list, configurable: true });
  await act(async () => void fireEvent.change(input));
  await settled();
};

describe("importing a pack", () => {
  it("a hostile pack is refused with the issue in words, and nothing is sent", async () => {
    const log = server([]);
    mount();
    await act(async () => {});
    await pick("Pack folder", files((all) => all.set("assets/hazard.svg", enc("<svg><script>alert(1)</script></svg>"))));
    const report = screen.getByRole("alert");
    expect(report.textContent).toContain("can't be imported");
    expect(report.textContent).toContain("assets/hazard.svg");
    expect(log.some((l) => l.startsWith("POST"))).toBe(false);
  });

  it("a pack with its own style sheet is refused, a good one is staged, read back and committed", async () => {
    const good = files();
    const log = server([], await staged(good));
    mount();
    await act(async () => {});
    const css = new File(["a{}"], "pack.css");
    Object.defineProperty(css, "webkitRelativePath", { value: "mine/pack.css" });
    await pick("Pack folder", [...files(), css]);
    expect(screen.getByRole("alert").textContent).toContain("cannot bring its own stylesheet");
    expect(log.some((l) => l.startsWith("POST"))).toBe(false);
    await pick("Pack folder", good);
    await waitFor(() => expect(log.filter((l) => l.startsWith("POST"))).toEqual(["POST /api/packs/mine/stage", "POST /api/packs/mine/commit"]));
    expect(log.some((l) => l.startsWith("DELETE"))).toBe(false);
    expect(screen.getByRole("status").textContent).toContain("Imported");
  });
});

describe("the pack-script switch", () => {
  it("is the server's: turned off here with the write header, and shown off when PACK_SCRIPTS is", async () => {
    const puts: string[] = [];
    let env = true;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (url !== "/api/pack-scripts") return new Response("[]");
      if (init?.method === "PUT") puts.push(`${(init.headers as Record<string, string>)["X-Dashboard-Pack"]} ${init.body}`);
      const on = init?.method === "PUT" ? JSON.parse(init.body as string).on : true;
      return new Response(JSON.stringify({ on, env, fetching: false, stale: false }));
    });
    mount();
    await settled();
    const toggle = screen.getByRole("switch", { name: "Pack effect scripts" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    await act(async () => void fireEvent.click(toggle));
    await settled();
    expect(puts).toEqual(['1 {"on":false}']);
    expect(screen.getByRole("switch", { name: "Pack effect scripts" }).getAttribute("aria-checked")).toBe("false");
    cleanup();
    env = false;
    mount();
    await settled();
    expect((screen.getByRole("switch", { name: "Pack effect scripts" }) as HTMLButtonElement).disabled).toBe(true);
    expect(document.querySelector("[data-pack-scripts]")?.textContent).toContain("PACK_SCRIPTS=off");
  });
});

describe("user packs switched off on the server", () => {
  it("is reported as off, so Browse shows no import and says so", async () => {
    vi.stubGlobal("fetch", async () => new Response("[]", { headers: { "X-User-Packs": "off" } }));
    const { result } = renderHook(() => useImportedPacks());
    // the hook reads the packs and the theme packages: it settles once both have answered
    await waitFor(() => expect(result.current.off).toBe(true));
    expect(result.current.packs).toEqual([]);
  });
});

describe("the list of imported packs", () => {
  const a = { id: "pack-a", name: "A", size: 1 };
  const b = { id: "pack-b", name: "B", size: 1 };
  const names = (r: { current: ReturnType<typeof useImportedPacks> }) => r.current.packs.map((p) => p.name);

  it("is kept when a later read fails, says so, and is read again on a retry", async () => {
    let answer = () => Response.json([a]);
    vi.stubGlobal("fetch", async (url: string) => (url === "/api/packs" ? answer() : url === "/api/packages" ? Response.json([]) : new Response("", { status: 404 })));
    const { result } = renderHook(() => useImportedPacks());
    await waitFor(() => expect(names(result)).toEqual(["A"]));
    expect(result.current.unread).toBe(false);
    for (const fails of [() => new Response("", { status: 500 }), () => new Response("not json"), () => { throw new TypeError("no network"); }]) {
      answer = fails;
      await act(async () => void (await result.current.refresh()));
      expect(names(result)).toEqual(["A"]);
      expect(result.current.unread).toBe(true);
    }
    answer = () => Response.json([a, b]);
    await act(async () => void (await result.current.refresh()));
    expect(names(result)).toEqual(["A", "B"]);
    expect(result.current.unread).toBe(false);
    answer = () => Response.json([]);
    await act(async () => void (await result.current.refresh()));
    expect(names(result), "an empty answer is an answer").toEqual([]);
    expect(result.current.unread).toBe(false);
  });

  it("says so when the theme packages could not be read", async () => {
    vi.stubGlobal("fetch", async (url: string) => (url === "/api/packs" ? Response.json([a]) : new Response("", { status: 500 })));
    const { result } = renderHook(() => useImportedPacks());
    await waitFor(() => expect(names(result)).toEqual(["A"]));
    expect(result.current.unread).toBe(true);
  });

  it("is asked for once a read, and an older read that ends last changes nothing", async () => {
    const asked: ((r: Response) => void)[] = [];
    vi.stubGlobal("fetch", (url: string) => (url === "/api/packs" ? new Promise<Response>((r) => asked.push(r)) : Promise.resolve(url === "/api/packages" ? Response.json([]) : new Response("", { status: 404 }))));
    const { result } = renderHook(() => useImportedPacks());
    await waitFor(() => expect(asked).toHaveLength(1));
    act(() => void result.current.refresh());
    await waitFor(() => expect(asked).toHaveLength(2));
    await act(async () => asked[1](Response.json([a, b])));
    await waitFor(() => expect(names(result)).toEqual(["A", "B"]));
    await act(async () => asked[0](Response.json([a])));
    await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
    expect(names(result)).toEqual(["A", "B"]);
    expect(asked).toHaveLength(2);
  });
});

describe("a pack a later build's built-in shadows", () => {
  it("removing it leaves the levels that wear the built-in alone", async () => {
    const log = server([{ id: "tui", name: "My TUI", size: 10 }]);
    const onRemove = vi.fn(() => 2);
    const ref = mount(onRemove);
    await act(async () => {});
    await act(async () => void (await ref.current!.remove({ id: "tui", name: "My TUI" })));
    await act(async () => {});
    expect(log).toContain("DELETE /api/packs/tui");
    expect(onRemove).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toBe("Removed My TUI.");
  });
});

describe("a pack whose staged copy cannot be read back", () => {
  it("is not stored: the staged copy is abandoned, nothing is deleted, and the report says the pack you had is unchanged", async () => {
    // the server stages it but serves none of its files back
    const log = server([]);
    mount();
    await act(async () => {});
    await pick("Pack folder", files());
    await waitFor(() => expect(log).toContain("POST /api/packs/mine/abort"));
    expect(log.some((l) => l.startsWith("DELETE") || l.endsWith("/commit"))).toBe(false);
    expect(screen.getByRole("alert").textContent).toContain("The pack you had is unchanged.");
  });
});

describe("removing a pack", () => {
  it.each([
    ["can't be read", () => Response.json({ error: "down" }, { status: 503 }), "your packs can't be read right now"],
    ["holds another version by now", () => Response.json([{ id: "mine", name: "Mine", size: 20 }]), "has changed since it was listed here"],
    ["only has kept copies of it", () => Response.json([], { headers: { "X-Recovery-Pending": "mine" } }), "has changed since it was listed here"],
  ])("removes nothing when the store %s", async (_, answer, said) => {
    const deletes: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => (init?.method === "DELETE" ? (deletes.push(url), new Response(null, { status: 204 })) : url === "/api/packs" ? answer() : new Response("", { status: 404 })));
    const onRemove = vi.fn(() => 1);
    const ref = mount(onRemove);
    await act(async () => {});
    await act(async () => void (await ref.current!.remove({ id: "mine", name: "Mine", size: 10 })));
    expect(screen.getByRole("status").textContent).toContain(said);
    expect([deletes, onRemove.mock.calls]).toEqual([[], []]);
  });

  it("one that a level wears is taken off it, with a notice that Classic is drawn there", async () => {
    const list = [{ id: "mine", name: "Mine", size: 10 }];
    const log = server(list);
    const onRemove = vi.fn(() => 2);
    const ref = mount(onRemove);
    await act(async () => {});
    await act(async () => void (await ref.current!.remove({ id: "mine", name: "Mine" })));
    await act(async () => {});
    expect(onRemove).toHaveBeenCalledWith("mine");
    expect(log).toContain("DELETE /api/packs/mine");
    expect(screen.getByRole("status").textContent).toBe("Removed Mine. 2 places that wore it now draw Classic.");
  });

  it("a removal the server refuses leaves the config as it was and says so", async () => {
    const log: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      log.push(`${init?.method ?? "GET"} ${url}`);
      if (init?.method === "DELETE") return new Response("user packs are off", { status: 403 });
      return new Response(JSON.stringify([{ id: "mine", name: "Mine", size: 10 }]));
    });
    const onRemove = vi.fn(() => 2);
    const ref = mount(onRemove);
    await act(async () => {});
    await act(async () => void (await ref.current!.remove({ id: "mine", name: "Mine" })));
    await act(async () => {});
    expect(log).toContain("DELETE /api/packs/mine");
    expect(onRemove).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toBe("Couldn't remove Mine. It is still stored, and nothing that wears it was changed.");
  });

  it("a pack the server no longer has (404) is taken off the studio and out of the config like any removal", async () => {
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => (init?.method === "DELETE" ? new Response("", { status: 404 }) : new Response(JSON.stringify([{ id: "mine", name: "Mine", size: 10 }]))));
    const onRemove = vi.fn(() => 1);
    const ref = mount(onRemove);
    await act(async () => {});
    await act(async () => void (await ref.current!.remove({ id: "mine", name: "Mine" })));
    await act(async () => {});
    expect(onRemove).toHaveBeenCalledWith("mine");
    expect(screen.getByRole("status").textContent).toBe("Removed Mine. A place that wore it now draws Classic.");
  });

  it("one nothing wears is removed without that line", async () => {
    server([{ id: "mine", name: "Mine", size: 10 }]);
    const ref = mount();
    await act(async () => {});
    await act(async () => void (await ref.current!.remove({ id: "mine", name: "Mine" })));
    await act(async () => {});
    expect(screen.getByRole("status").textContent).toBe("Removed Mine.");
  });
});
