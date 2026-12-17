// The Widgets page (Phase 5b; sidebar between Library and Alerts, with a Widgets / Gauges tab pair: browse and a builder view). Browse lists the
// user widgets the server holds (/api/widgets: Yours, saved from the builder here; Imported, from a package file) and the
// built-ins; Import reads a package (.zip), the validator's errors shown in plain words before anything is stored; Export writes
// one. The builder edits recipes and stores them through the same route. A lazy studio chunk: nothing here is in the kiosk entry.
// Code widgets (Phase 6b) are listed with the server's trust state; one that verified is loaded (`code/loader.ts`) for its preview
// and Add. "Third-party code widgets" and "Turn this widget off" are the server's switches (`/api/widgets/code`), so every page that
// asks this server obeys them, kiosks on other devices included.
// An open recipe closes, and its unsaved changes are discarded, only after the page has asked (Phase B1, G13).
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { removalText, RemoveSheet } from "@/components/marketplace/remove-sheet";
import { openImportDoor } from "@/components/studio/file-doors";
import type { WidgetsAction, WidgetsTab } from "@/components/studio/widgets-tab";
import type { GaugesPageProps } from "@/components/gauges/gauges-page";
import { useGaugeCount } from "@/components/gauges/use-gauge-count";
import { WidgetStage } from "@/components/studio/add-preview";
import { moduleItem } from "@/components/studio/add-catalog";
import { ALL_MODULES, type ModuleMeta } from "@/components/studio/studio-modules";
import { builtinPresets, useWidgetPresets } from "@/components/studio/widget-presets";
import { sensorName } from "@/components/studio/widget-kinds";
import * as studio from "@/components/studio/studio-actions";
import type { StudioBridge } from "@/components/library/library-actions";
import { useHoldZoneShortcuts } from "@/components/library/use-hold-zone-shortcuts";
import { download } from "@/components/infopanel/export-dialog";
import { useSensors } from "@/hooks/useSensors";
import { useQaServed } from "@/components/studio/qa-served";
import { openQa, openSettings } from "@/lib/desktop";
import { withHwinfoAliases } from "@/lib/hwinfo-aliases";
import { CARDS_ID } from "@/lib/layout";
import type { Appearance } from "@/lib/style-resolve";
import { modules } from "@/modules";
import { STANDARD_KEYS } from "@/modules/standard-settings";
import type { ModuleSettings } from "@/modules/types";
import { forgetCode, loadCode } from "@/widgets/code/loader";
import type { Data } from "@/widgets/core/types";
import { gridPresets } from "@/widgets/define";
import { exportPackage, importPackage, packageOf } from "@/widgets/recipe/package";
import { isRecipeId, recipeModule } from "@/widgets/recipe/resolve";
import { listUserWidgets, loadRecipe, readPackage, removeWidget, storedStill, storePackage, type UserWidgetInfo } from "@/widgets/recipe/store";
import type { PackageFile, Recipe } from "@/widgets/recipe/types";
import { checkPackage, jsonOf } from "@/widgets/recipe/validate";
import type { Manifest } from "@/widgets/recipe/types";
import { toFlat } from "@/widgets/shared/data-adapter";
import { blockCount, duplicateRecipe, newRecipe, nextVersion, packedImages, presetValues, recipeIdFor, valueText, withSample } from "./builder-model";
import type { Draft } from "./builder";
import { loadDrafts, saveDrafts } from "./drafts-store";
import { amend, commit, historyOf, redo, undo } from "./history";
import { START, whyNoStart } from "./start-points";
import { storedValues } from "./recipe-preview";
import { WidgetDetail, type WidgetDetailProps } from "./widget-detail";
import { WidgetsHeader } from "./widgets-header";
import { WidgetsBrowse, type BuiltInEntry } from "./widgets-browse";
import { copiedHistory, counts, isUnsaved, kindLine, sameOpening, savedHistory, screensLine, shown, trustOf, usesOf, type UserWidget, type WidgetFilter } from "./widgets-model";

/** The Gauges tab (A7), loaded when the page first shows it: a lazy chunk inside the Widgets page, not part of the studio entry. */
const GaugesPage = lazy(() => import("@/components/gauges/gauges-page"));

/** The builder comes with its first open. */
const Builder = lazy(() => import("./builder").then((m) => ({ default: m.Builder })));

/** The dev fixtures' code widgets (`?fixture=widgets/<state>`, dev and fixtures builds only: a release build drops the import). */
const FIXTURES = import.meta.env.DEV || import.meta.env.VITE_DEV_FIXTURES === "1";
const fixtureState = (): string | undefined => (FIXTURES ? /^widgets\/(.+)$/.exec(new URLSearchParams(window.location.search).get("fixture") ?? "")?.[1] : undefined);

/** The server's code widget switches (`GET/PUT /api/widgets/code`): all on, `env` false under USER_CODE_WIDGETS=off, the ids off. `damaged`: what
 * was stored can't be made out, so all are off until one is set here. */
interface Switches {
  on: boolean;
  env: boolean;
  off: string[];
  damaged?: boolean;
}
const SWITCHES = "/api/widgets/code";
/** The switches now; undefined when the server couldn't say, which is not "all on". */
const readSwitches = async (): Promise<Switches | undefined> => {
  try {
    const res = await fetch(SWITCHES, { cache: "no-store" });
    const v = (res.ok ? await res.json() : undefined) as Partial<Switches> | undefined;
    return v && Array.isArray(v.off) ? { on: v.on !== false, env: v.env !== false, off: v.off.filter((x) => typeof x === "string"), damaged: v.damaged === true } : undefined;
  } catch {
    return undefined;
  }
};
const DAMAGED =
  "The stored list of which third-party code widgets are on is damaged, so all of them are off. Switching them on starts a new list with every code widget stored here off by itself: turn on the ones you want. One that was off and isn't installed now is no longer listed as off. The damaged file is kept.";
/** Sets the switches; undefined when the server took it, else why not. */
const writeSwitches = async (patch: Partial<Pick<Switches, "on" | "off">>): Promise<string | undefined> => {
  const res = await fetch(SWITCHES, { method: "PUT", headers: { "Content-Type": "application/json", "X-Dashboard-Widget": "1" }, body: JSON.stringify(patch) }).catch(() => undefined);
  return res?.ok ? undefined : (await res?.text().catch(() => "")) || "the server did not answer";
};

/** A code widget's preview (the detail pane's, or a card's `small` one): its module drawn with the live readings. */
function CodePreview({ id, reads, small }: { id: string; reads: string[]; small?: boolean }) {
  const sensors = useSensors(reads);
  const mod = recipeModule(id);
  return <div className={small ? "h-33 w-65" : "h-40 w-60"}>{mod?.render(sensors, {}) ?? <span className="text-body text-ui-3">No readings yet</span>}</div>;
}

export interface WidgetsPageProps {
  bridge: StudioBridge;
  appearance?: Appearance;
  pageStyle?: CSSProperties;
  /** Edit, after Add to a screen. */
  onShowEdit: () => void;
  onOpenSources: () => void;
  /** Bumped when the sidebar's Widgets is picked again: the page goes back to browse (open recipes stay open). */
  home?: number;
  /** The tab on show (the one last used), and the tab pair's way to change it. */
  tab: WidgetsTab;
  onTab: (tab: WidgetsTab) => void;
  /** A link's action for this page (the palette's Import a widget package…, Import a gauge…, Older versions, View where they are); cleared once taken. */
  request?: { action?: WidgetsAction; seq: number };
  onRequestHandled: () => void;
  /** What the Gauges tab needs from the studio. */
  gauges: Pick<GaugesPageProps, "theme" | "initial" | "onOpened" | "onShowCanvas" | "onOpenZone" | "onOpenRule">;
}

/** A recipe's card line: its description's first words. */
const blurbOf = (r: Recipe): string => r.description?.split(/[.:]/)[0] ?? r.name;

/** Built-ins on the page: every registered widget, in the registry's order. */
const BUILT_INS: ModuleMeta[] = ALL_MODULES.filter((m) => m.id !== CARDS_ID && !isRecipeId(m.id));
/** A built-in's own settings, from its module. */
const settingsOf = (id: string) => modules.find((m) => m.id === id)?.settings ?? [];

/** A widget package file's name for a recipe. */
const fileName = (r: Recipe): string => `${r.id.slice(7)}-${r.version}.widget.zip`;

/** Whether two manifests list the same files, byte for byte (each file's path and SHA-256). */
export const sameFiles = (a: Pick<Manifest, "files"> | undefined, b: Pick<Manifest, "files"> | undefined): boolean => {
  const list = (m: typeof a) => JSON.stringify((m?.files ?? []).map((f) => `${f.path} ${f.sha256}`).sort());
  return !!a && !!b && list(a) === list(b);
};

/** A question about an open recipe, waiting for the person's answer: close it without saving, or discard its changes (G13). */
interface Asking {
  key: string;
  kind: "close" | "discard";
}

/** The page's inline question (an alert dialog in the page, as the import's replace question): its words and two answers. */
function Ask({ title, detail, keep, go, onKeep, onGo }: { title: string; detail: string; keep: string; go: string; onKeep: () => void; onGo: () => void }) {
  return (
    <div
      role="alertdialog"
      aria-label={title}
      data-ask=""
      onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), onKeep())}
      className="mx-7 mt-5 flex flex-wrap items-center gap-3 rounded-ui-lg border border-ui-warn/40 bg-ui-warn/10 px-4 py-3 text-caption text-ui-2"
    >
      <div className="min-w-0 flex-1">
        <p className="text-body text-ui-1">{title}</p>
        <p className="mt-1">{detail}</p>
      </div>
      <Button small autoFocus onClick={onKeep}>
        {keep}
      </Button>
      <Button small variant="primary" onClick={onGo}>
        {go}
      </Button>
    </div>
  );
}

/** An import that would replace a stored recipe, waiting for the person's answer (B8). */
interface Replacing {
  id: string;
  file: string;
  files: PackageFile[];
  stored: { name: string; version: string; yours: boolean; listed: UserWidgetInfo };
  incoming: { name: string; version: string };
}

export default function WidgetsPage({ bridge, appearance, pageStyle, onShowEdit, onOpenSources, home, tab, onTab, request, onRequestHandled, gauges }: WidgetsPageProps) {
  const presetMap = useWidgetPresets();
  const [user, setUser] = useState<UserWidget[]>([]);
  const [notice, setNotice] = useState<string>();
  const [unread, setUnread] = useState(false);
  /** An unreadable widget whose Remove waits for an answer. */
  const [removing, setRemoving] = useState<UserWidget | null>(null);
  const [importError, setImportError] = useState<{ file: string; lines: string[] } | null>(null);
  const [replacing, setReplacing] = useState<Replacing | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<WidgetFilter>("all");
  const [allBuiltIns, setAllBuiltIns] = useState(false);
  const [switches, setSwitches] = useState<Switches>({ on: true, env: true, off: [] });
  const thirdParty = switches.on && switches.env;
  const [selected, setSelected] = useState<string | null>(null);
  // open recipes with edits the server does not have come back from the autosave (`drafts-store.ts`), as the Gauges page's drafts do
  const [drafts, setDrafts] = useState<Draft[]>(loadDrafts);
  const [active, setActive] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const gaugeCount = useGaugeCount(tab === "widgets");
  /** "Import a widget package…" asked for from the Gauges tab: the Widgets tab holds the file input, so it opens once that tab shows. */
  const [pickPackage, setPickPackage] = useState(false);
  const toast = bridge.toast;
  const qaServed = useQaServed();
  // the studio's zone keys (Del, Ctrl+D, arrows …) would act on the screen hidden behind this page, as on Library and Gauges (B17)
  useHoldZoneShortcuts();
  // the live readings a save writes into the recipe's sample (only while the builder is open)
  const sensors = useSensors(active ? null : []);
  const liveData = useMemo(() => toFlat(withHwinfoAliases(sensors)) as Data, [sensors]);

  const latest = useRef(0);
  const refresh = async (select?: string) => {
    const turn = ++latest.current;
    const [{ list, off, unread: failed }, sw] = await Promise.all([listUserWidgets(), readSwitches()]);
    const loaded = await Promise.all(
      list.map(async (w): Promise<UserWidget> => {
        // not asked for: the list has said that it can't be read
        if (w.unreadable) return { id: w.id, name: w.name, kind: w.kind === "code" ? "code" : "recipe", yours: w.origin === "studio", issues: [], trust: { kind: "unreadable" }, listed: w, off: w.off, blurb: w.name, version: w.version, bytes: w.size };
        if (w.kind === "code") {
          const trust = trustOf(w.kind, w.trust);
          const s = w.off || trust.kind === "refused" ? undefined : await loadCode(w.id);
          const def = s && "def" in s ? s.def : undefined;
          const why = s && "why" in s ? s.why : undefined;
          return { id: w.id, name: def?.name ?? w.name, kind: "code", yours: false, issues: why ? [{ rule: "code", severity: "error", file: "widget.js", message: why }] : [], trust, listed: w, def, off: w.off, blurb: def?.description ?? w.name, version: w.version, bytes: w.size };
        }
        const l = await loadRecipe(w.id);
        const r = l.recipe;
        return { id: w.id, name: r?.name ?? w.name, kind: "recipe", yours: w.origin === "studio", recipe: r, issues: l.issues, trust: { kind: "recipe" }, listed: w, ...(w.trust === "unsigned" ? {} : { signed: w.trust }), blurb: r ? blurbOf(r) : w.name, icon: r?.icon, category: r?.category, version: w.version, bytes: w.size };
      }),
    );
    const state = fixtureState();
    const fixtures = state ? (await import("@/dev/fixtures/widgets")).widgetFixtures() : [];
    // a read asked for since has the newer answer
    if (turn !== latest.current) return;
    if (sw) setSwitches(sw);
    setUnread(failed || !sw);
    // one that can't be read is listed by its id: the name it had says more
    setUser((had) => [...loaded.map((w) => (w.trust.kind === "unreadable" ? { ...w, name: had.find((h) => h.id === w.id)?.name ?? w.name } : w)), ...fixtures]);
    setNotice(off ? "User widgets are switched off on this server (USER_WIDGETS=off): nothing can be imported or stored." : sw?.damaged ? DAMAGED : undefined);
    if (select) setSelected(select);
    else if (state) setSelected((s) => s ?? (fixtureSelection(state, loaded, fixtures)));
  };
  useEffect(() => {
    void refresh();
  }, []);

  const uses = (id: string) => usesOf(bridge.config, id);
  const visible = user.filter((w) => (thirdParty || w.kind !== "code") && shown(w, filter, query));
  const builtIns: BuiltInEntry[] = BUILT_INS.filter((m) => shown({ kind: "recipe", yours: false, name: m.title }, "all", query)).map((m) => ({ id: m.id, name: m.title, icon: m.icon, presets: builtinPresets(m, presetMap).length }));
  const c = counts(user.filter((w) => thirdParty || w.kind !== "code"), BUILT_INS.length);
  /** The Widgets tab's count: built-ins, yours and imported. */
  const widgetCount = BUILT_INS.length + c.yours + user.filter((w) => !w.yours && (thirdParty || w.kind !== "code")).length;
  const setThirdParty = (on: boolean) =>
    void writeSwitches({ on }).then(async (why) => {
      if (why) return toast(`Not switched: ${why}`);
      toast(on ? `Third-party code widgets are on${switches.damaged ? ", each of them still off by itself" : ""}` : "Third-party code widgets are off on every screen of this server");
      await refresh();
      await forgetCode(...user.filter((w) => w.kind === "code").map((w) => w.id));
    });
  // The write is the whole list, so it is made from the list as the server has it now: from one that couldn't be read, or an old one, it would turn others on again.
  const turnOff = async (w: UserWidget, off: boolean) => {
    const now = await readSwitches();
    if (!now) return toast("Not switched: which widgets are off can't be read right now. Try again in a moment");
    const others = now.off.filter((x) => x !== w.id);
    const why = await writeSwitches({ off: off ? [...others, w.id] : others });
    if (why) return toast(`Not switched: ${why}`);
    toast(off ? `${w.name} is off on every screen of this server` : `${w.name} is on again`);
    await forgetCode(w.id);
    await refresh();
  };

  /* ───────── adding to the screen in Edit ───────── */

  const addZone = (module: string, name: string, size: [number, number], settings?: ModuleSettings) => {
    const id = `zone-${Math.random().toString(36).slice(2, 10)}`;
    let placed = false;
    bridge.updateProfile((p) => {
      const next = studio.addModulePlacement(p, id, module, { cols: size[0], rows: size[1] });
      placed = next.placements.some((z) => z.id === id);
      return settings ? { ...next, placements: next.placements.map((z) => (z.id === id ? { ...z, settings } : z)) } : next;
    });
    if (!placed) return toast("No free space: resize or remove a widget first");
    bridge.select(id);
    toast(`Added ${name} to ${bridge.profile.name}`);
    onShowEdit();
  };
  const addRecipe = (r: Recipe, presetId?: string | null) => {
    const preset = r.presets.find((p) => p.id === presetId) ?? r.presets.find((p) => p.default);
    const values = preset?.default ? {} : storedValues(r, Object.fromEntries(Object.entries(presetValues(r, preset)).filter(([k]) => preset?.settings[k] !== undefined)));
    addZone(r.id, r.name, preset && preset.size !== "rail" ? preset.size : r.size.default, { recipeVersion: r.version, ...values });
  };

  /* ───────── import and export ───────── */

  /** Whether the server's widget is still the one shown, asked now: the page's list may be old, and neither a removal nor a replacement goes by that. Says why not. */
  const still = async (shown: UserWidgetInfo, not: string): Promise<boolean> => {
    const now = await storedStill(shown);
    if (now === "same" || now === "gone") return true;
    toast(now === "unread" ? `${not}: your widgets can't be read right now` : `${not}: ${shown.name} has changed since it was listed here. Look at it again first`);
    await refresh();
    return false;
  };
  const remove = async (w: UserWidget) => {
    if (w.listed && !(await still(w.listed, "Not removed"))) return;
    if (!(await removeWidget(w.id))) return toast("Not removed: the server refused");
    setSelected(null);
    toast(`Removed ${w.name}`);
    await refresh();
  };

  /** Stores an imported package (a replaced one keeps its origin: the server's word). */
  const storeImport = async (file: string, files: PackageFile[], name: string, id: string) => {
    const why = await storePackage(files, "import");
    if (why) return setImportError({ file, lines: [why] });
    setImportError(null);
    toast(`Imported ${name}`);
    await refresh(id);
  };
  // B8: an import over a recipe the server holds asks first, showing both versions. The same files again change nothing; a signed
  // package of the stored version with other files is refused (a signed package changes its version when its files change).
  const importFile = async (file: File) => {
    setReplacing(null);
    try {
      const { files, skipped } = await importPackage(new Uint8Array(await file.arrayBuffer()));
      const checked = await checkPackage({ files });
      const errors = checked.issues.filter((i) => i.severity === "error");
      if (errors.length || !checked.recipe) {
        setImportError({ file: file.name, lines: [...errors.slice(0, 6).map((i) => `${i.file ? `${i.file}: ` : ""}${i.message}`), ...(skipped.length ? [`Left out, not part of a widget package: ${skipped.slice(0, 4).join(", ")}`] : [])] });
        return;
      }
      const r = checked.recipe;
      // asked now: going by a list from before an outage, or before another window's import, would replace one without the question
      const { list, unread: failed } = await listUserWidgets();
      const listed = list.find((w) => w.id === r.id);
      if (failed || listed?.unreadable) return setImportError({ file: file.name, lines: ["Your widgets can't be read right now, so it isn't known what this would replace. Try again in a moment."] });
      const stored = listed && { name: listed.name, version: listed.version, yours: listed.origin === "studio", signed: listed.trust !== "unsigned", listed };
      if (!stored) return void (await storeImport(file.name, files, r.name, r.id));
      const old = (await readPackage(r.id)).files.find((f) => f.path === "manifest.json");
      const oldManifest = old && (JSON.parse(new TextDecoder().decode(old.bytes)) as Manifest);
      if (sameFiles(oldManifest, checked.manifest)) {
        setImportError(null);
        return toast(`${stored.name} ${stored.version} is installed already, with the same files`);
      }
      if ((stored.signed || checked.manifest?.signature) && stored.version === r.version)
        return setImportError({ file: file.name, lines: [`${stored.name} ${stored.version} is installed, and one of the two is signed: a package of the same version with other files is refused. A signed package changes its version when its files change.`] });
      setImportError(null);
      setReplacing({ id: r.id, file: file.name, files, stored, incoming: { name: r.name, version: r.version } });
    } catch (e) {
      setImportError({ file: file.name, lines: [`It is not a widget package (.zip): ${(e as Error).message}`] });
    }
  };
  /** Hands out a package's file: the stored files, `fresh` when there are none. Never one with a file missing, which no import would take. */
  const exportFiles = async (id: string, name: string, fresh?: Recipe) => {
    const { files: stored, unread: held } = await readPackage(id);
    if (held) return toast("Not exported: a file of it can't be read right now. Try again in a moment");
    const files = stored.length || !fresh ? stored : await packageOf(fresh);
    if (!files.length) return toast("Not exported: the server did not serve it");
    const listed = (jsonOf(files, "manifest.json") as Partial<Manifest> | undefined)?.files ?? [];
    const wrong = fresh ? (await checkPackage({ files })).issues.find((i) => i.severity === "error")?.message : listed.find((f) => !files.some((x) => x.path === f.path)) && "a file of it is missing";
    if (wrong) return toast(`Not exported: ${wrong}`);
    await download(name, exportPackage(files), "application/zip");
  };

  /* ───────── the builder ───────── */

  const openings = useRef(0);
  const open = (recipe: Recipe, images: PackageFile[] = [], stored?: Recipe) => {
    const key = recipe.id;
    const opening = ++openings.current;
    setDrafts((list) => (list.some((d) => d.key === key) ? list : [...list, { key, opening, history: historyOf(recipe), images, stored }]));
    setActive(key);
  };
  const taken = () => new Set([...user.map((w) => w.id), ...drafts.map((d) => d.history.present.id)]);
  /** `taken` for a save under a new id, asked now: one this page doesn't know is in use would be replaced, and copies kept under one deleted. */
  const takenNow = async (): Promise<Set<string> | undefined> => {
    const { list, pending, unread: failed } = await listUserWidgets();
    if (!failed) return new Set([...taken(), ...list.map((w) => w.id), ...pending]);
    toast("Not saved: your widgets can't be read right now. Try again in a moment");
  };
  const editStored = async (w: UserWidget) => {
    if (!w.recipe) return;
    const { files } = await readPackage(w.id);
    open(w.recipe, files.filter((f) => f.path.startsWith("images/")), w.recipe);
  };
  const draft = drafts.find((d) => d.key === active) ?? null;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else setActive(null);
  }, [home]);
  const unsaved = drafts.filter(isUnsaved);
  useEffect(() => saveDrafts(drafts), [drafts]);
  const setDraft = (next: Draft) => setDrafts((list) => list.map((d) => (d.key === next.key ? next : d)));
  /** Closes an open recipe: the builder shows the next one open, else browse. */
  const close = (key: string) => {
    const left = drafts.filter((d) => d.key !== key);
    setDrafts(left);
    if (active === key) setActive(left[0]?.key ?? null);
    setAsking(null);
  };
  /** Close, asking first when it has what the server has not (a new recipe nothing was done to closes at once). */
  const askClose = (key: string) => {
    const d = drafts.find((x) => x.key === key);
    if (d && isUnsaved(d) && (d.stored || d.history.past.length)) setAsking({ key, kind: "close" });
    else close(key);
  };
  /** Discard: the open recipe goes back to what is stored, one undo step (Undo brings the changes back). */
  const discard = (key: string) => {
    const d = drafts.find((x) => x.key === key);
    if (d?.stored) setDraft({ ...d, history: commit(d.history, d.stored) });
    setAsking(null);
  };
  const askingDraft = asking && drafts.find((d) => d.key === asking.key);
  const question = askingDraft && asking && (
    <Ask
      title={asking.kind === "close" ? `Close ${askingDraft.history.present.name} without saving?` : `Discard your changes to ${askingDraft.history.present.name}?`}
      detail={
        asking.kind === "discard"
          ? `It goes back to the saved ${askingDraft.stored?.version}. Undo brings the changes back.`
          : askingDraft.stored
            ? `The changes since the saved ${askingDraft.stored.version} are lost; that version stays.`
            : "It was never saved: it is lost."
      }
      keep={asking.kind === "close" ? "Keep it open" : "Keep the changes"}
      go={asking.kind === "close" ? "Close without saving" : "Discard changes"}
      onKeep={() => setAsking(null)}
      onGo={() => (asking.kind === "close" ? close(asking.key) : discard(asking.key))}
    />
  );
  const save = async (): Promise<Recipe | undefined> => {
    if (!draft) return;
    const changed = !draft.stored || JSON.stringify(draft.stored) !== JSON.stringify(draft.history.present);
    if (!changed) return draft.stored;
    setSaving(true);
    try {
      // A recipe takes its id from its name when first saved (renaming "New widget" is the usual first step); after that it keeps it.
      const own = draft.history.present.id;
      const used = draft.stored ? undefined : await takenNow();
      if (!draft.stored && !used) return undefined;
      const id = used ? recipeIdFor(draft.history.present.name, new Set([...used].filter((t) => t !== own))) : own;
      const sent = draft.history.present;
      const base = withSample(sent.id === id ? sent : { ...sent, id }, liveData);
      const recipe = draft.stored && draft.stored.version === base.version ? { ...base, version: nextVersion(base.version) } : base;
      const why = await storePackage(await packageOf(recipe, packedImages(recipe, draft.images)), "studio");
      if (why) {
        toast(`Not saved: ${why}`);
        return undefined;
      }
      // onto the draft as it is now: `draft` is from before the save, and would take back an edit made since; one closed meanwhile stays closed
      setDrafts((list) => list.map((d) => (sameOpening(d, draft) ? { ...d, history: savedHistory(d.history, sent, recipe), stored: recipe } : d)));
      toast(`Saved ${recipe.name}`);
      void refresh();
      return recipe;
    } finally {
      setSaving(false);
    }
  };

  // An edited signed recipe (6a Q2): the server refuses a plain save (409), so the edit goes to a copy under a new id
  const signedStored = draft?.stored && user.some((w) => w.id === draft.stored?.id && w.signed);
  const saveCopy = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const used = await takenNow();
      if (!used) return;
      const sent = draft.history.present;
      const recipe = withSample(duplicateRecipe(sent, `${sent.name} copy`, used), liveData);
      const why = await storePackage(await packageOf(recipe, packedImages(recipe, draft.images)), "studio");
      if (why) return toast(`Not saved: ${why}`);
      setDrafts((list) => {
        const now = list.find((d) => sameOpening(d, draft)) ?? draft;
        return [...list.filter((d) => !sameOpening(d, draft)), { key: recipe.id, history: copiedHistory(now.history, sent, recipe), images: now.images, stored: recipe }];
      });
      setActive(recipe.id);
      toast(`Saved a copy: ${recipe.name}`);
      void refresh();
    } finally {
      setSaving(false);
    }
  };

  // What a link asked of this page: a widget package picked, or one of the Gauges tab's (it takes the same request when it mounts).
  useEffect(() => {
    if (!request?.action) return;
    if (request.action === "import-widget") {
      fileInput.current?.click();
      onRequestHandled();
    } else if (request.action === "import-gauge") {
      openImportDoor();
      onRequestHandled();
    }
  }, [request?.seq]);
  useEffect(() => {
    if (pickPackage && tab === "widgets" && !draft) {
      setPickPackage(false);
      fileInput.current?.click();
    }
  }, [pickPackage, tab, draft]);

  if (tab === "gauges")
    return (
      <Suspense fallback={<div className="flex-1 bg-ui-app" />}>
        <GaugesPage
          {...gauges}
          bridge={bridge}
          onOpenSources={onOpenSources}
          chrome={{ widgets: widgetCount, onTab, onImportWidget: () => (setPickPackage(true), onTab("widgets")) }}
          request={request}
          onRequestHandled={onRequestHandled}
        />
      </Suspense>
    );

  if (draft)
    return (
      <Suspense fallback={<div className="flex-1 bg-ui-app" />}>
        <Builder
          drafts={drafts}
          active={draft}
          onActive={setActive}
          onEdit={(recipe, images, fold) => setDraft({ ...draft, history: (fold ? amend : commit)(draft.history, recipe), images: images ?? draft.images })}
          onUndo={() => setDraft({ ...draft, history: undo(draft.history) })}
          onRedo={() => setDraft({ ...draft, history: redo(draft.history) })}
          onBack={() => setActive(null)}
          onSave={() => void save()}
          onSaveCopy={signedStored ? () => void saveCopy() : undefined}
          saving={saving}
          onExport={() =>
            // B7: the file is what the server holds, under the version it holds it at, so an edit is saved first (as Add does)
            void save().then(async (r) => {
              if (r) await exportFiles(r.id, fileName(r), r);
            })
          }
          onAddToScreen={(presetId) =>
            void save().then((r) => {
              if (r) addRecipe(r, presetId);
            })
          }
          onClose={() => askClose(draft.key)}
          onDiscard={() => setAsking({ key: draft.key, kind: "discard" })}
          prompt={asking?.key === draft.key ? question : undefined}
          appearance={appearance}
          pageStyle={pageStyle}
          onOpenSources={onOpenSources}
          snippets={bridge.config.recipeSnippets}
          onSnippets={(list) => bridge.setConfig((c) => ({ ...c, recipeSnippets: list.length ? list : undefined }))}
        />
      </Suspense>
    );

  /* ───────── the detail pane ───────── */

  const codeDetail = (w: UserWidget): WidgetDetailProps => {
    const used = uses(w.id);
    const def = w.def;
    const why = w.off ? "it is turned off on the Widgets page" : w.trust.kind === "refused" ? "the signature does not check out" : w.issues[0]?.message;
    const removal = { label: "Remove", run: () => void remove(w), disabled: used.length > 0, title: used.length ? "It is on a screen" : undefined };
    const turn = { label: w.off ? "Turn this widget on" : "Turn this widget off", run: () => void turnOff(w, !w.off) };
    return {
      name: w.name,
      kind: kindLine(w),
      trust: w.trust,
      preview: def && !w.off ? <CodePreview id={w.id} reads={def.reads} /> : <span className="max-w-75 text-center text-body text-ui-3">Not loaded{why ? `: ${why}` : ""}</span>,
      appearance,
      pageStyle,
      refused: w.trust.kind !== "refused" && !def && why ? why : undefined,
      onAdd: def && !w.off ? { label: "Add to a screen", run: () => addZone(w.id, def.name, def.defaultSize) } : { label: "Add to a screen", run: () => {}, disabled: true, title: why ?? "It did not load" },
      primary: { label: "About", icon: "about", run: () => toast(`${w.name} ${w.version}: ${def?.description ?? "a code widget"} (${w.id})`) },
      onExport: { label: "Export", run: () => void exportFiles(w.id, `${w.id.slice(4)}-${w.version}.widget.zip`) },
      menu: [turn, removal],
      presets: [],
      options: (def?.settings ?? []).slice(0, 6).map((o): [string, string] => [o.label, typeof o.default === "boolean" ? (o.default ? "On" : "Off") : String(o.default)]),
      screens: screensLine(used),
      onManageKeys: w.trust.kind === "user-key" || w.trust.kind === "refused" ? () => void openSettings("publishers") : undefined,
      onTurnOff: w.trust.kind === "refused" ? undefined : turn,
    };
  };
  /** One the server can't read right now: it is named, and can be asked for again or, after a question, removed. */
  const unreadableDetail = (w: UserWidget): WidgetDetailProps => {
    const wait = { run: () => {}, disabled: true, title: "It can't be read right now" };
    return {
      name: w.name,
      kind: w.kind === "code" ? "Code widget" : "Recipe",
      trust: w.trust,
      preview: <span className="max-w-75 text-center text-body text-ui-3">Can't be read right now</span>,
      onAdd: { label: "Add to a screen", ...wait },
      primary: { label: "Try again", icon: "about", run: () => void refresh() },
      menu: [{ label: "Remove…", run: () => setRemoving(w), disabled: uses(w.id).length > 0 }],
      presets: [],
      options: [],
      screens: screensLine(uses(w.id)),
    };
  };
  const userDetail = (w: UserWidget): WidgetDetailProps => {
    if (w.trust.kind === "unreadable") return unreadableDetail(w);
    if (w.kind === "code" && !w.fixture) return codeDetail(w);
    const used = uses(w.id);
    const r = w.recipe;
    const values = r ? presetValues(r, r.presets.find((p) => p.default)) : {};
    return {
      name: w.name,
      kind: kindLine(w, r && blockCount(r)),
      trust: w.trust,
      recipe: r,
      preview: w.fixture && <span className="text-body text-ui-2">{w.fixture.preview}</span>,
      appearance,
      pageStyle,
      refused: w.kind === "recipe" && !r ? (w.issues.find((i) => i.severity === "error")?.message ?? "the check refused it") : undefined,
      onAdd: r ? { label: "Add to a screen", run: () => addRecipe(r) } : { label: "Add to a screen", run: () => {}, disabled: true, title: w.kind === "code" ? "A dev fixture: there is no package to load" : "The check refused it" },
      primary: w.kind === "code" ? { label: "About", icon: "about", run: () => toast(`${w.name}: a dev fixture of an owner-signed code widget`) } : { label: "Edit recipe", icon: "edit", run: () => void editStored(w), disabled: !r },
      onExport: r ? { label: "Export", run: () => void exportFiles(w.id, fileName(r), r) } : { label: "Export", run: () => {}, disabled: true },
      menu: r
        ? [
            { label: "Duplicate", run: () => open(duplicateRecipe(r, `${r.name} copy`, taken())) },
            { label: "Remove", run: () => void remove(w), disabled: used.length > 0 },
          ]
        : [],
      presets: r ? r.presets.map((p) => p.name) : (w.fixture?.presets ?? []),
      options: r ? r.options.slice(0, 6).map((o) => [o.label, o.type === "sensor" && values[o.key] ? sensorName(String(values[o.key])) : valueText(o, values[o.key])]) : (w.fixture?.options ?? []),
      screens: screensLine(used),
    };
  };
  const builtInDetail = (m: ModuleMeta): WidgetDetailProps => {
    const presets = builtinPresets(m, presetMap);
    const make = START[m.id];
    const settings = settingsOf(m.id).filter((s) => !STANDARD_KEYS.has(s.key) && s.type !== "status").slice(0, 5);
    const def = gridPresets(presets).find((p) => p.default)?.size ?? m.defaultSize ?? [3, 2];
    return {
      name: m.title,
      kind: `Built in · ${m.category ?? "Generic"} · ${presets.length} preset${presets.length === 1 ? "" : "s"}`,
      preview: <WidgetStage item={moduleItem(m, presets)} appearance={appearance} pageStyle={pageStyle} stage={{ w: 334, h: 182 }} />,
      onAdd: { label: "Add to a screen", run: () => addZone(m.id, m.title, def) },
      primary: make
        ? { label: "Duplicate as a recipe", icon: "duplicate", run: () => open(make(`${m.title} recipe`, taken())) }
        : { label: "Duplicate as a recipe", icon: "duplicate", run: () => {}, disabled: true, title: `Can't be a recipe: ${whyNoStart(m.id)}` },
      menu: qaServed ? [{ label: "Check in Widget QA", run: () => openQa({ w: m.id }) }] : [],
      presets: presets.map((p) => p.name),
      options: settings.map((s) => [s.label, typeof s.default === "boolean" ? (s.default ? "On" : "Off") : String(s.default || "Auto")]),
      screens: screensLine(uses(m.id)),
    };
  };
  const pick = user.find((w) => w.id === selected);
  const pickBuiltIn = BUILT_INS.find((m) => m.id === selected);
  const detail = pick ? userDetail(pick) : pickBuiltIn ? builtInDetail(pickBuiltIn) : null;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-ui-app font-ui">
      <WidgetsHeader
        tab="widgets"
        onTab={onTab}
        counts={{ widgets: widgetCount, gauges: gaugeCount }}
        onImportWidget={() => fileInput.current?.click()}
        onImportGauge={() => openImportDoor()}
        onNew={() => open(newRecipe("New widget", taken()))}
      />
      <input
        ref={fileInput}
        type="file"
        accept=".zip,application/zip"
        aria-label="Import a widget package"
        className="sr-only"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void importFile(f);
        }}
      />
      <div className="relative flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          {unsaved.length > 0 && (
            <div data-unsaved-recipes className="mx-7 mt-5 flex flex-wrap items-center gap-2 rounded-ui-lg border border-ui-warn/40 bg-ui-warn/10 px-4 py-2.5 text-caption text-ui-2">
              <span className="mr-1">Open in the builder, not saved:</span>
              {unsaved.map((d) => (
                <span key={d.key} className="flex items-center gap-1">
                  <Button small onClick={() => setActive(d.key)}>
                    {d.history.present.name}
                  </Button>
                  <Button small variant="ghost" aria-label={`Discard ${d.history.present.name}`} title="Close it without saving" onClick={() => askClose(d.key)}>
                    Discard
                  </Button>
                </span>
              ))}
            </div>
          )}
          {question}
          {replacing && (
            <div role="alertdialog" aria-label="Replace a widget" data-import-replace="" className="mx-7 mt-5 flex flex-wrap items-center gap-3 rounded-ui-lg border border-ui-warn/40 bg-ui-warn/10 px-4 py-3 text-caption text-ui-2">
              <div className="min-w-0 flex-1">
                <p className="text-body text-ui-1">Replace {replacing.stored.name} with the file's?</p>
                <p className="mt-1">
                  Installed: {replacing.stored.name} {replacing.stored.version}
                  {replacing.stored.yours ? " (yours)" : ""} · In {replacing.file}: {replacing.incoming.name} {replacing.incoming.version}
                </p>
                <p className="mt-0.5 text-ui-3">Screens using it draw the file's version; it stays {replacing.stored.yours ? "in Yours" : "in Imported"}.</p>
              </div>
              <Button small onClick={() => setReplacing(null)}>
                Keep the installed one
              </Button>
              <Button
                small
                variant="primary"
                onClick={() => {
                  const r = replacing;
                  setReplacing(null);
                  void still(r.stored.listed, "Not replaced").then((ok) => (ok ? storeImport(r.file, r.files, r.incoming.name, r.id) : undefined));
                }}
              >
                Replace
              </Button>
            </div>
          )}
          {importError && (
            <div role="alert" className="mx-7 mt-5 flex gap-3 rounded-ui-lg border border-ui-danger/40 bg-ui-danger/10 px-4 py-3 text-caption text-ui-2">
              <div className="min-w-0 flex-1">
                <p className="text-body text-ui-1">{importError.file} was not imported</p>
                <ul className="mt-1 list-disc pl-5">
                  {importError.lines.map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ul>
              </div>
              <button type="button" aria-label="Dismiss" onClick={() => setImportError(null)} className="self-start rounded-ui-sm p-1 text-ui-3 hover:text-ui-1">
                <X className="h-4 w-4" />
              </button>
            </div>
          )}
          <WidgetsBrowse
            query={query}
            onQuery={setQuery}
            filter={filter}
            onFilter={setFilter}
            counts={c}
            thirdParty={thirdParty}
            onThirdParty={setThirdParty}
            thirdPartyLocked={!switches.env}
            codePreview={(w) => w.def && <CodePreview id={w.id} reads={w.def.reads} small />}
            yours={visible.filter((w) => w.yours)}
            imported={visible.filter((w) => !w.yours)}
            builtIns={builtIns}
            showBuiltIns={filter === "all"}
            allBuiltIns={allBuiltIns || !!query}
            onAllBuiltIns={() => setAllBuiltIns(true)}
            selected={selected}
            onSelect={setSelected}
            onOpen={(id) => {
              const w = user.find((x) => x.id === id);
              if (w?.recipe) void editStored(w);
            }}
            usesOf={uses}
            appearance={appearance}
            pageStyle={pageStyle}
            notice={notice}
            onRetry={unread ? () => void refresh() : undefined}
          />
        </div>
        {detail ? (
          <WidgetDetail key={selected} {...detail} />
        ) : (
          <aside className="flex w-95 shrink-0 items-center justify-center border-l border-ui-subtle bg-ui-chrome p-6 text-center text-body text-ui-3">Select a widget to see it here. Double-click a recipe to edit it.</aside>
        )}
        <RemoveSheet
          name={removing?.name}
          what={removalText(true)}
          onCancel={() => setRemoving(null)}
          onRemove={() => {
            setRemoving(null);
            if (removing) void remove(removing);
          }}
        />
      </div>
    </div>
  );
}

/** The widget a fixture state opens on: the first recipe ("recipe"), the owner-signed fixture, or a real code widget in that state. */
function fixtureSelection(state: string, loaded: readonly UserWidget[], fixtures: readonly UserWidget[]): string | null {
  if (state === "owner-signed") return fixtures.find((w) => w.trust.kind === "owner")?.id ?? null;
  if (state === "user-key") return loaded.find((w) => w.trust.kind === "user-key")?.id ?? null;
  if (state === "refused") return loaded.find((w) => w.trust.kind === "refused")?.id ?? null;
  return loaded.find((w) => w.yours)?.id ?? loaded[0]?.id ?? null;
}
