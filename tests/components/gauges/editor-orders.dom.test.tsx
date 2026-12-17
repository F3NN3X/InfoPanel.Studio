// @vitest-environment happy-dom
// The gauge editor in random orders of what a user and a slow library do: edit, name, Save, Save as new, the rail, Discard,
// Back, another gauge, and each write landing, failing or refused. After every step what the editor says must be true.
// Seeded, so a failure repeats; ORDERS=500 runs more of them.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DRAFT_DELAY_MS } from "@/components/gauges/editor-shell";
import GaugesPage from "@/components/gauges/gauges-page";
import { ToastProvider } from "@/components/ui/toast-provider";
import { closeSession, openCopyText, sessionEditor } from "@/lib/gauge-studio/session";
import type { GaugeSource } from "@/lib/gauge-studio/model";
import { STARTERS } from "@/lib/infopanel/gauges/presets";
import { DeletedFilesError } from "@/lib/library";
import { DEFAULT_THEME } from "@/lib/theme";
import type { StudioBridge } from "@/components/library/library-actions";

const library = vi.hoisted(() => ({ listLibrary: vi.fn(), createLibraryItem: vi.fn(), getLibraryItem: vi.fn(), updateLibraryItem: vi.fn(), deleteLibraryItem: vi.fn() }));
vi.mock("@/lib/library", async (importOriginal) => ({ ...(await importOriginal<object>()), ...library }));

interface Item {
  id: string;
  name: string;
  data: { vector: unknown };
}

const bridge = {
  config: { profiles: [], panelPresets: [], stylePresets: [] },
  profile: { id: "p", name: "Main", placements: [] },
  profileId: "p",
  setConfig: vi.fn(),
  updateProfile: vi.fn(),
  selection: [],
  select: vi.fn(),
  toast: vi.fn(),
  addCopy: vi.fn(),
} as unknown as StudioBridge;

function Host({ initial }: { initial: GaugeSource | null }) {
  const [taken, setTaken] = useState<GaugeSource | null>(null);
  return (
    <ToastProvider>
      <GaugesPage
        bridge={bridge}
        theme={DEFAULT_THEME}
        initial={initial === taken ? null : initial}
        onOpened={() => setTaken(initial)}
        onShowCanvas={vi.fn()}
        onOpenZone={vi.fn()}
        onOpenRule={vi.fn()}
        onOpenSources={vi.fn()}
        chrome={{ widgets: 1, onTab: vi.fn(), onImportWidget: vi.fn() }}
        onRequestHandled={vi.fn()}
      />
    </ToastProvider>
  );
}

const realTimeout = globalThis.setTimeout;
/** A draft is written after this long here, so a run doesn't wait for the real delay. */
const DRAFT_MS = 30;
beforeEach(() => void vi.stubGlobal("setTimeout", (fn: () => void, ms?: number) => realTimeout(fn, ms === DRAFT_DELAY_MS ? DRAFT_MS : ms)));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const pause = (ms: number) => act(async () => void (await new Promise((r) => realTimeout(r, ms))));
const nameField = () => screen.queryByRole<HTMLInputElement>("textbox", { name: "Gauge name", hidden: true });
const button = (name: string | RegExp) => screen.queryAllByRole<HTMLButtonElement>("button", { name }).find((b) => !b.disabled);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** Whether the write being asked for is the draft's own (`writeDraft`), not one the user pressed for. */
const byDraft = () => /\bwriteDraft\b/.test(new Error().stack ?? "");

/** One order of steps; what was untrue and when, or null. `draftWrites` counts the writes told apart as the draft's own. */
async function play(seed: number, draftWrites: { n: number }): Promise<string | null> {
  let s = seed * 7919;
  const random = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  closeSession();
  const items = new Map<string, Item>();
  for (const [id, name] of [["g1", "Saved ring"], ["g2", "Second"]]) items.set(id, { id, name, data: { vector: STARTERS[0].gauge } });
  /** The items saved on purpose, which no draft may write over or delete. */
  const kept = new Set(items.keys());
  const drafts = new Set<string>();
  let made = 0;
  const waiting: { land: () => void; fail: (e: Error) => void }[] = [];
  const steps: string[] = [];
  const wrong: string[] = [];
  const full = (i: Item) => ({ kind: "gauge", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", files: [], meta: {}, copies: [], ...i });
  /** The library answers, and stores, only when a step lets it. */
  const later = (store: () => unknown) => new Promise((done, fail) => waiting.push({ land: () => done(store()), fail }));
  library.listLibrary.mockImplementation(async () => [...items.values()].map(full));
  library.getLibraryItem.mockImplementation(async (id: string) => full(items.get(id)!));
  library.createLibraryItem.mockImplementation(({ name, data }: Item) => {
    const draft = byDraft();
    if (draft) draftWrites.n++;
    return later(() => {
      const id = `n${++made}`;
      items.set(id, { id, name, data });
      const text = JSON.stringify([name, data]);
      if (!draft) kept.add(id);
      else if (drafts.has(text)) wrong.push("the same draft was made twice");
      else drafts.add(text);
      return full(items.get(id)!);
    });
  });
  library.updateLibraryItem.mockImplementation((id: string, { name, data }: Item) => {
    const draft = byDraft();
    if (draft) draftWrites.n++;
    const was = items.get(id);
    if (draft && kept.has(id) && !(was?.name === name && same(was.data, data))) wrong.push(`a draft wrote over ${id}, saved on purpose`);
    return later(() => {
      items.set(id, { id, name, data });
      if (!draft) kept.add(id);
      return full(items.get(id)!);
    });
  });
  library.deleteLibraryItem.mockImplementation((id: string) => {
    if (kept.has(id)) wrong.push(`${id}, saved on purpose, was deleted`);
    return later(() => void items.delete(id));
  });

  let view: ReturnType<typeof render> | null = null;
  const mount = async (initial: GaugeSource | null) => {
    view = render(<Host initial={initial} />);
    await pause(5);
  };
  if (seed % 2) {
    await mount(null);
    fireEvent.click(button(/new gauge/i)!);
    await pause(5);
  } else await mount({ kind: "library", itemId: "g1" });

  const check = () => {
    const field = view && nameField();
    if (!field) return;
    if (!sessionEditor() || !openCopyText()) return void wrong.push("an editor is drawn that was closed");
    if (waiting.length) return;
    const copy = JSON.parse(openCopyText()) as { name: string; gauge: unknown; origin: { itemId: string } | null };
    if (field.value !== copy.name) wrong.push(`it shows ${field.value} for ${copy.name}`);
    const says = ["Draft · saved", "Saved"].find((t) => screen.queryAllByText(t).some((e) => e.closest("span[title]")));
    const item = copy.origin && items.get(copy.origin.itemId);
    if (says && !(item && item.name === copy.name && same(item.data.vector, copy.gauge))) wrong.push(`it says ${says}, which the library hasn't`);
  };

  let typed = 0;
  /** What can be done now, likelier steps more than once. */
  const choices = () => {
    const out: [string, () => unknown][] = [];
    const add = (name: string, times: number, run: () => unknown) => out.push(...Array.from({ length: times }, (): [string, () => unknown] => [name, run]));
    if (waiting.length) {
      add("it lands", 3, () => waiting.shift()!.land());
      add("it fails", 1, () => waiting.shift()!.fail(new Error("disk full")));
      add("it is refused", 1, () => waiting.shift()!.fail(new DeletedFilesError(1, "token")));
    }
    if (!view) {
      add("come back", 4, () => mount(null));
      return out;
    }
    add("leave by the rail", 2, () => {
      view!.unmount();
      view = null;
    });
    add("wait", 1, () => pause(DRAFT_MS + 15));
    const dialog = screen.queryAllByRole("dialog").at(-1);
    if (dialog) {
      for (const b of within(dialog).getAllByRole<HTMLButtonElement>("button")) if (!b.disabled) add(`${b.textContent} (asked)`, 2, () => fireEvent.click(b));
      return out;
    }
    const anyway = button("Save anyway");
    if (anyway) add("Save anyway", 3, () => fireEvent.click(anyway));
    if (!nameField()) return out;
    add("name", 2, () => fireEvent.change(nameField()!, { target: { value: `Name ${++typed}` } }));
    add("edit", 2, () => {
      const parts = within(screen.getByRole("navigation", { name: "Parts" })).getAllByRole<HTMLButtonElement>("switch").filter((p) => !p.disabled);
      fireEvent.click(parts[Math.floor(random() * parts.length)]);
    });
    const save = button("Save to library");
    if (save) add("Save", 1, () => fireEvent.click(save));
    for (const [item, times] of [["Save as new", 2], ["Discard draft", 1]] as const) {
      add(item, times, async () => {
        fireEvent.click(button("More gauge actions")!);
        await pause(5);
        const found = screen.queryAllByRole("menuitem", { name: item }).find((m) => !m.hasAttribute("data-disabled"));
        if (found) fireEvent.click(found);
        else fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
      });
    }
    add("Back", 1, () => fireEvent.click(button("Back to Gauges")!));
    add("another gauge", 1, () => view!.rerender(<Host initial={{ kind: "library", itemId: "g2" }} />));
    return out;
  };

  for (let k = 0; k < 14 && !wrong.length; k++) {
    const all = choices();
    const [name, run] = all[Math.floor(random() * all.length)];
    steps.push(name);
    await act(async () => void (await run()));
    await pause(4);
    check();
  }
  // At the end the page is back and everything asked for has landed.
  if (!wrong.length) {
    if (!view) await mount(null);
    for (let k = 0; k < 6; k++) {
      await act(async () => {
        for (const w of waiting.splice(0)) w.land();
      });
      await pause(k < 2 ? DRAFT_MS + 15 : 4);
    }
    check();
  }
  cleanup();
  return wrong.length ? `seed ${seed}: ${wrong[0]}\n  after: ${steps.join(", ")}` : null;
}

// Three that once went wrong: an old version said to be saved, a closed editor still drawn, a draft made twice.
const SEEDS = process.env.ORDERS ? Array.from({ length: Number(process.env.ORDERS) }, (_, k) => k + 1) : [25, 191, 235];

it("says what is true after every step, and never writes a draft over, or deletes, a gauge saved on purpose", async () => {
  const draftWrites = { n: 0 };
  const wrong: string[] = [];
  for (const seed of SEEDS) wrong.push(...[await play(seed, draftWrites)].filter((w) => w !== null));
  expect(wrong).toEqual([]);
  // `byDraft` goes by a function's name: renamed, it would tell nothing apart
  expect(draftWrites.n).toBeGreaterThan(0);
}, 900_000);
