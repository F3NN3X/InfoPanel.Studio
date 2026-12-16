// The Marketplace page (Phase 7, docs/plugin-packages.md): widgets and themes from Themely's signed catalog, installed and updated
// through the app's server, which verifies every download itself (marketplace.rs); paid ones after signing in to Themely; and a
// developer's own package folders, tested in place before they are published (developer-panel.tsx).
import { useCallback, useEffect, useMemo, useState } from "react";
import { BadgeCheck, Download, ExternalLink, Flame, LayoutGrid, List, Plus, RefreshCw, Search, ShieldAlert, Star, Store, Trash2 } from "lucide-react";
import { BarFill, BarTitle, PageBar } from "@/components/studio/page-bar";
import type { StudioBridge } from "@/components/library/library-actions";
import * as studio from "@/components/studio/studio-actions";
import { Button } from "@/components/ui/button";
import { AlertDialogParts } from "@/components/ui/dialog";
import { Field, SelectField } from "@/components/ui/field";
import { Segmented } from "@/components/ui/segmented";
import { StatusChip, type StatusTone } from "@/components/ui/status-chip";
import { Toggle } from "@/components/ui/toggle";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { packages, widgetManifest } from "@/widgets/scripted/packages";
import { DeveloperPanel } from "./developer-panel";
import { describeCheck } from "./update-outcome";
import { InstalledPanel } from "./installed-panel";
import {
  checkUpdates,
  details,
  install,
  marketplace,
  MarketplaceError,
  keptCopies,
  newRecord,
  removePackage,
  setAutoUpdate,
  type Details,
  type KeptCopies,
  type Listing,
  type MarketplaceView,
  type UpdateResult,
} from "./marketplace-api";
import { GrantList } from "./grant-list";
import { KeptCopiesGo, removalText, RemoveSheet } from "./remove-sheet";
import {
  agoText,
  countText,
  filterListings,
  grantText,
  isWideGrant,
  listingState,
  offeredVersion,
  popularIds,
  priceText,
  reviewText,
  sizeText,
  SORT_LABEL,
  STATE_LABEL,
  updateCount,
  type KindFilter,
  type ListingState,
  type ShowFilter,
  type SortBy,
} from "./marketplace-model";
import { SignInDialog, useThemelyAccount } from "./signin-dialog";

type Tab = "browse" | "installed" | "developer";
type Layout = "list" | "grid";

/** The list or grid choice and the sort: this viewer's own, remembered in this browser (and fine without it). */
const LAYOUT_KEY = "studio.marketplace.layout";
const SORT_KEY = "studio.marketplace.sort";
function stored<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return allowed.includes(v as T) ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}
function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // private window or blocked storage: the choice just isn't remembered
  }
}
const SORTS = Object.keys(SORT_LABEL) as SortBy[];

const TONE: Record<ListingState, StatusTone> = {
  available: "neutral",
  installed: "ok",
  update: "warn",
  approve: "warn",
  pulled: "danger",
  local: "neutral",
  unreadable: "warn",
  too_old: "neutral",
  gone: "neutral",
};

interface MarketplacePageProps {
  bridge: StudioBridge;
  /** Back to Edit, where a widget just added is selected. */
  onShowEdit: () => void;
}

/** What the confirm sheet asks before an install or an update that adds permissions. */
interface Asking {
  listing: Listing;
  grants: string[];
  update: boolean;
  /** Copies of it wait, or may, which the install deletes. */
  kept?: KeptCopies;
}

export default function MarketplacePage({ bridge, onShowEdit }: MarketplacePageProps) {
  const toast = useToast();
  const signIn = useThemelyAccount();
  const [tab, setTab] = useState<Tab>("browse");
  const [view, setView] = useState<MarketplaceView | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<KindFilter>("all");
  const [show, setShow] = useState<ShowFilter>("all");
  const [layout, setLayoutState] = useState<Layout>(() => stored<Layout>(LAYOUT_KEY, ["list", "grid"], "list"));
  const [sort, setSortState] = useState<SortBy>(() => stored<SortBy>(SORT_KEY, SORTS, "recommended"));
  const setLayout = (l: Layout) => (setLayoutState(l), store(LAYOUT_KEY, l));
  const setSort = (s: SortBy) => (setSortState(s), store(SORT_KEY, s));
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [removing, setRemoving] = useState<Listing | null>(null);
  const [checking, setChecking] = useState(false);

  const read = useCallback(async (refresh = false) => {
    setLoading(true);
    try {
      setView(await marketplace(refresh));
    } catch (e) {
      setView({ configured: true, packages: [], error: e instanceof Error ? e.message : String(e) });
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void read();
  }, [read]);
  // signing in or out changes what the view says
  const signedIn = signIn.state?.signedIn;
  useEffect(() => {
    if (signedIn !== undefined) setView((v) => (v ? { ...v, signedIn } : v));
  }, [signedIn]);

  const list = view?.packages ?? [];
  const shown = useMemo(() => filterListings(list, { query, kind, show, sort }), [list, query, kind, show, sort]);
  const popular = useMemo(() => popularIds(list), [list]);
  // the Popular row: on the plain browse (no search, everything shown), when Themely has download counts
  const popularRow = show === "all" && !query.trim() ? shown.filter((l) => popular.has(l.id)) : [];
  const current = list.find((l) => l.id === selected) ?? shown[0];
  const updates = updateCount(list);

  /** Places a widget package on the current screen, as the Widgets page adds one. */
  const addToScreen = (module: string, name: string, size: [number, number]) => {
    const id = `zone-${Math.random().toString(36).slice(2, 10)}`;
    let placed = false;
    bridge.updateProfile((p) => {
      const next = studio.addModulePlacement(p, id, module, { cols: size[0], rows: size[1] });
      placed = next.placements.some((z) => z.id === id);
      return next;
    });
    if (!placed) return toast("No free space: resize or remove a widget first");
    bridge.select(id);
    toast(`Added ${name} to ${bridge.profile.name}`);
    onShowEdit();
  };
  const addInstalled = async (l: Listing) => {
    const info = (await packages()).find((p) => p.id === l.id);
    const m = info && widgetManifest(info);
    if (!m) return toast("Not added: the installed package didn't load");
    addToScreen(l.id, m.title, m.size.default);
  };

  const failed = (l: Listing, e: unknown) => {
    if (e instanceof MarketplaceError && e.code === "sign_in") {
      toast(`${l.title} is paid: sign in to Themely to download it`);
      void signIn.begin();
      return;
    }
    if (e instanceof MarketplaceError && e.code === "not_purchased") {
      toast(`Not installed: buy ${l.title} on Themely first, then install it here`);
      return;
    }
    toast(`Not installed: ${e instanceof Error ? e.message : String(e)}`);
  };
  const runInstall = async (l: Listing, update: boolean) => {
    setAsking(null);
    setBusy(l.id);
    try {
      const done = await install(l.id, l.offered ?? undefined);
      toast(update ? `Updated ${l.title} to ${done.version}` : `Installed ${l.title} ${done.version}`);
      await read();
    } catch (e) {
      failed(l, e);
    } finally {
      setBusy(null);
    }
  };
  /** Install: the permissions first, unless it asks for none; an update asks only for what it adds. Either says when kept copies go. */
  const askInstall = async (l: Listing) => {
    const update = !!l.installed;
    const grants = update ? l.newGrants : (offeredVersion(l)?.grants ?? []);
    const kept = await keptCopies(l.id);
    if (!grants.length && !kept) return void runInstall(l, update);
    setAsking({ listing: l, grants, update, kept });
  };
  const remove = async (l: Listing) => {
    setRemoving(null);
    setBusy(l.id);
    try {
      await removePackage(l);
      toast(`Removed ${l.title}`);
    } catch (e) {
      toast(`Not removed: ${e instanceof Error ? e.message : String(e)}`);
    }
    await read();
    setBusy(null);
  };
  const renewRecord = async () => {
    try {
      await newRecord();
      toast("Started a new record: automatic updates are off until you turn them on");
    } catch (e) {
      toast(`No new record: ${e instanceof Error ? e.message : String(e)}`, { error: true });
    }
    await read();
  };
  const runCheck = async () => {
    setChecking(true);
    try {
      const done = await checkUpdates();
      const said = describeCheck(done);
      toast(said.text, said.failed.length ? { error: true, action: { label: "Retry", onClick: () => void retryFailed(said.failed) } } : said.error ? { error: true } : undefined);
      await read();
    } catch (e) {
      toast(`Couldn't check for updates: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setChecking(false);
    }
  };
  /**
   * Installs the updates that failed, only those, judged on the state now (a row can be hours old): a package removed since, or
   * already at that version or newer, is left alone; one whose update now asks for permissions goes through the usual
   * permission prompt. Approvals and what already updated stay as they are.
   */
  const retryFailed = async (failed: readonly UpdateResult[]) => {
    setChecking(true);
    try {
      const now = await marketplace().catch(() => null);
      if (!now) return void toast("Couldn't retry: the app's server can't be reached", { error: true });
      const again: UpdateResult[] = [];
      const left: string[] = [];
      let done = 0;
      for (const r of failed) {
        const l = now.packages.find((x) => x.id === r.id);
        if (!l?.installed) left.push(`${r.title} is no longer installed`);
        else if (!l.update || !l.offered) left.push(`${r.title} is already up to date`);
        else if (l.newGrants.length) {
          setAsking({ listing: l, grants: l.newGrants, update: true });
          left.push(`${r.title} asks for more permissions`);
        } else {
          try {
            await install(r.id, l.offered);
            done += 1;
          } catch (e) {
            again.push({ ...r, error: e instanceof Error ? e.message : String(e) });
          }
        }
      }
      if (again.length) toast(`${again.length} still failed: ${again[0].title} (${again[0].error})`, { error: true, action: { label: "Retry", onClick: () => void retryFailed(again) } });
      else if (done) toast(done === 1 && failed.length === 1 ? `Updated ${failed[0].title}` : `Updated ${done} package${done === 1 ? "" : "s"}${left.length ? `. ${left.join(". ")}` : ""}`);
      else if (left.length) toast(left.join(". "));
      // the bar's failures are the last check's: ask again, without installing anything else
      await checkUpdates(false).catch(() => undefined);
      await read();
    } finally {
      setChecking(false);
    }
  };
  const updateAll = async () => {
    for (const l of list.filter((x) => listingState(x) === "update")) await runInstall(l, true);
  };
  const toggleAuto = async (on: boolean) => {
    try {
      await setAutoUpdate(on);
      setView((v) => (v ? { ...v, autoUpdate: on } : v));
    } catch (e) {
      toast(`Not changed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const note = view?.configured
    ? view.sequence
      ? `Themely · ${list.length} package${list.length === 1 ? "" : "s"}${updates ? ` · ${updates} update${updates === 1 ? "" : "s"}` : ""}`
      : undefined
    : "not set up in this build";

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-ui-app font-ui" data-testid="marketplace-page">
      <PageBar>
        <BarTitle title="Marketplace" note={note} />
        <Segmented<Tab>
          label="Marketplace section"
          value={tab}
          onChange={setTab}
          options={[
            { value: "browse", label: "Browse" },
            { value: "installed", label: "Installed" },
            { value: "developer", label: "Developer" },
          ]}
        />
        <BarFill />
        {view?.configured && (
          <Button small variant={view.signedIn ? "ghost" : "secondary"} onClick={() => (view.signedIn ? signIn.setOpen(true) : void signIn.begin())}>
            {view.signedIn ? "Signed in to Themely" : "Sign in to Themely"}
          </Button>
        )}
      </PageBar>
      <SignInDialog api={signIn} />

      {tab === "developer" ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <DeveloperPanel onAdd={addToScreen} toast={toast} />
        </div>
      ) : tab === "installed" ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <InstalledPanel onAdd={addToScreen} toast={toast} />
        </div>
      ) : !view?.configured && !loading ? (
        <Empty title="The marketplace isn't set up in this build" body="This build has no Themely key pinned, so it can't verify Themely's catalog. Test your own packages under Developer." />
      ) : (
        <div className="flex min-h-0 flex-1 max-md:flex-col">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col border-r border-ui-subtle max-md:border-r-0">
            <div className="flex flex-wrap items-center gap-2 border-b border-ui-subtle px-4 py-3">
              <div className="relative min-w-48 flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-ui-3" />
                <Field aria-label="Search the marketplace" placeholder="Search widgets and themes" value={query} onChange={(e) => setQuery(e.target.value)} className="w-full pl-8" />
              </div>
              <Segmented<KindFilter>
                label="Kind"
                value={kind}
                onChange={setKind}
                options={[
                  { value: "all", label: "All" },
                  { value: "widget", label: "Widgets" },
                  { value: "theme", label: "Themes" },
                ]}
              />
              <Segmented<ShowFilter>
                label="Show"
                value={show}
                onChange={setShow}
                options={[
                  { value: "all", label: "Everything" },
                  { value: "installed", label: "Installed" },
                  { value: "updates", label: updates ? `Updates (${updates})` : "Updates" },
                ]}
              />
              <SelectField
                aria-label="Sort by"
                value={sort}
                onChange={(e) => setSort(e.target.value as SortBy)}
                options={SORTS.map((value) => ({ value, label: SORT_LABEL[value] }))}
                className="w-40"
              />
              <Segmented<Layout>
                label="Layout"
                value={layout}
                onChange={setLayout}
                options={[
                  { value: "list", label: <List className="h-4 w-4" aria-label="List view" />, title: "List view" },
                  { value: "grid", label: <LayoutGrid className="h-4 w-4" aria-label="Grid view" />, title: "Grid view" },
                ]}
              />
              <Button small variant="ghost" icon={<RefreshCw className={cn(loading && "animate-spin")} />} disabled={loading} onClick={() => void read(true)} title="Fetch Themely's catalog again">
                Refresh
              </Button>
            </div>
            <UpdatesBar view={view} checking={checking} onCheck={() => void runCheck()} onAuto={(on) => void toggleAuto(on)} onUpdateAll={() => void updateAll()} onRetry={(r) => void retryFailed([r])} />
            {view?.recordDamaged && (
              <div role="alert" className="mx-4 mt-3 space-y-2 rounded-ui-md border border-ui-warn/40 bg-ui-warn/10 px-3 py-2 text-caption text-ui-2">
                <p>
                  The app's record of what came from Themely is damaged, so nothing here installs or updates, and a version Themely pulled may not be turned off. You can start a new
                  one: your packages stay, the damaged file is kept beside it, and what Themely pulls is turned off again. The new one doesn't know which packages came from here, so
                  they won't update on their own until you update or install them here again, and automatic updates go off until you turn them on.
                </p>
                <Button small onClick={() => void renewRecord()}>
                  Start a new record
                </Button>
              </div>
            )}
            {view?.error && !view.recordDamaged && (
              <p role="alert" className="mx-4 mt-3 rounded-ui-md border border-ui-warn/40 bg-ui-warn/10 px-3 py-2 text-caption text-ui-2">
                Themely's catalog couldn't be read: {view.error}
              </p>
            )}
            {view?.current === false && (
              <p className="mx-4 mt-3 rounded-ui-md border border-ui-warn/40 bg-ui-warn/10 px-3 py-2 text-caption text-ui-2">
                Themely's catalog has expired. Pulled versions stay off, but nothing installs or updates until Themely signs a new one.
              </p>
            )}
            <div className="min-h-0 flex-1 overflow-y-auto">
              {popularRow.length > 0 && (
                <section aria-label="Popular" className="border-b border-ui-subtle px-4 pb-3 pt-3" data-testid="popular-row">
                  <h2 className="mb-2 flex items-center gap-1.5 text-caption font-medium uppercase tracking-wide text-ui-3">
                    <Flame className="h-3.5 w-3.5 text-ui-warn" /> Popular
                  </h2>
                  <ul className="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-2">
                    {popularRow.map((l) => (
                      <ListingCard key={l.id} listing={l} popular active={current?.id === l.id} onSelect={() => setSelected(l.id)} />
                    ))}
                  </ul>
                </section>
              )}
              <ul
                className={cn(layout === "grid" ? "grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-2 p-4" : "p-2")}
                aria-label="Packages"
                data-layout={layout}
              >
                {shown.map((l) =>
                  layout === "grid" ? (
                    <ListingCard key={l.id} listing={l} popular={popular.has(l.id)} active={current?.id === l.id} onSelect={() => setSelected(l.id)} />
                  ) : (
                    <ListingRow key={l.id} listing={l} popular={popular.has(l.id)} active={current?.id === l.id} onSelect={() => setSelected(l.id)} />
                  ),
                )}
                {!shown.length && !loading && (
                  <li className="col-span-full px-3 py-8 text-center text-body text-ui-3">
                    {list.length ? "Nothing matches." : view?.error ? "No catalog right now." : "Themely's catalog is empty for now."}
                  </li>
                )}
              </ul>
            </div>
          </div>
          <div className="min-h-0 w-[min(28rem,45%)] shrink-0 overflow-y-auto max-md:w-full max-md:border-t max-md:border-ui-subtle">
            {current ? (
              <ListingDetail
                listing={current}
                appVersion={view?.appVersion}
                busy={busy === current.id}
                onInstall={() => void askInstall(current)}
                onRemove={() => setRemoving(current)}
                onAdd={() => void addInstalled(current)}
              />
            ) : (
              <Empty title="Pick a package" body="Its permissions, review and versions show here." />
            )}
          </div>
        </div>
      )}

      <RemoveSheet name={removing?.title} what={removalText(removing?.unreadable)} onCancel={() => setRemoving(null)} onRemove={() => removing && void remove(removing)} />

      <AlertDialogParts.Root open={!!asking} onOpenChange={(o) => !o && setAsking(null)}>
        {asking && (
          <AlertDialogParts.Content>
            <AlertDialogParts.Title>
              {asking.update ? `Update ${asking.listing.title} to ${asking.listing.offered}?` : `Install ${asking.listing.title}?`}
            </AlertDialogParts.Title>
            <AlertDialogParts.Description>
              {!asking.grants.length ? "It asks for no permission you haven't given." : asking.update ? "This version asks for more than the one you have. It can:" : "It can:"}
            </AlertDialogParts.Description>
            <GrantList grants={asking.grants} />
            {asking.kept && <KeptCopiesGo kept={asking.kept} />}
            <div className="flex justify-end gap-2">
              <Button small variant="ghost" onClick={() => setAsking(null)}>
                Cancel
              </Button>
              <Button small variant="primary" onClick={() => void runInstall(asking.listing, asking.update)}>
                {asking.update ? "Allow and update" : "Install"}
              </Button>
            </div>
          </AlertDialogParts.Content>
        )}
      </AlertDialogParts.Root>
    </div>
  );
}

function Empty({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      <Store className="h-8 w-8 text-ui-3" />
      <p className="text-lead text-ui-1">{title}</p>
      <p className="max-w-100 text-body text-ui-3">{body}</p>
    </div>
  );
}

function UpdatesBar(props: { view: MarketplaceView | null; checking: boolean; onCheck: () => void; onAuto: (on: boolean) => void; onUpdateAll: () => void; onRetry: (r: UpdateResult) => void }) {
  const { view, checking } = props;
  if (!view?.configured) return null;
  const last = view.lastCheck;
  const good = view.lastGoodCheck;
  const ready = (view.packages ?? []).filter((l) => listingState(l) === "update").length;
  const ago = agoText(last?.at);
  const failed = Array.isArray(last?.results) ? last.results.filter((r) => r.status === "failed") : [];
  const unsound = !!last && (!!last.error || failed.length > 0 || last.summary?.complete === false);
  const goodAgo = agoText(good?.at);
  const verdict = last?.error ? `Last check failed ${ago ?? ""}: ${last.error}` : ago ? `Checked ${ago}${failed.length ? `, ${failed.length} failed` : ""}` : "Not checked yet";
  return (
    <div className="border-b border-ui-subtle text-caption text-ui-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2">
        <label className="flex items-center gap-2 text-ui-2">
          <Toggle checked={view.autoUpdate ?? true} onChange={props.onAuto} label="Update automatically" />
          Update automatically
        </label>
        <span>{verdict}</span>
        {unsound && <span>{goodAgo ? `Last successful check ${goodAgo}` : "No successful check yet"}</span>}
        <span className="flex-1" />
        {ready > 0 && (
          <Button small onClick={props.onUpdateAll}>
            Update {ready}
          </Button>
        )}
        <Button small variant="ghost" disabled={checking} onClick={props.onCheck}>
          {checking ? "Checking…" : "Check for updates"}
        </Button>
      </div>
      {failed.length > 0 && (
        <ul aria-label="Updates that failed" className="flex flex-col gap-1 px-4 pb-2">
          {failed.map((r) => (
            <li key={r.id} className="flex items-center gap-2 text-ui-warn">
              <span className="min-w-0 flex-1 truncate">
                {r.title} {r.from} to {r.to}: {r.error ?? r.reason ?? "no reason given"}
              </span>
              <Button small variant="ghost" disabled={checking} aria-label={`Retry ${r.title}`} onClick={() => props.onRetry(r)}>
                Retry
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Downloads, rating and price, as far as Themely's display data has them. */
function StatsLine({ listing: l }: { listing: Listing }) {
  const st = l.stats;
  const dl = countText(st?.downloads);
  const price = priceText(st?.price, st?.isFree);
  const rated = st?.rating?.count ? st.rating.average : null;
  return (
    <span className="flex items-center gap-2 text-caption text-ui-3">
      {dl !== undefined && (
        <span className="inline-flex items-center gap-0.5" title={`${st?.downloads} downloads`}>
          <Download className="h-3 w-3" />
          {dl}
        </span>
      )}
      {typeof rated === "number" && (
        <span className="inline-flex items-center gap-0.5" title={`${rated.toFixed(1)} from ${st?.rating?.count} ratings`}>
          <Star className="h-3 w-3" />
          {rated.toFixed(1)}
        </span>
      )}
      {price && <span>{price}</span>}
    </span>
  );
}

function PopularBadge() {
  return (
    <span className="inline-flex items-center gap-0.5 rounded-ui-sm bg-ui-warn/12 px-1.5 text-micro font-medium text-ui-warn" data-testid="popular-badge">
      <Flame className="h-3 w-3" />
      Popular
    </span>
  );
}

function ListingRow({ listing: l, active, popular, onSelect }: { listing: Listing; active: boolean; popular?: boolean; onSelect: () => void }) {
  const s = listingState(l);
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        aria-current={active || undefined}
        className={cn("flex w-full items-center gap-3 rounded-ui-md px-3 py-2.5 text-left", active ? "bg-ui-raised" : "hover:bg-ui-hover")}
        data-testid="listing"
      >
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-ui-md border border-ui-subtle bg-ui-chrome text-caption font-medium uppercase text-ui-2">
          {l.kind === "theme" ? "Th" : "W"}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-body font-medium text-ui-1">{l.title}</span>
            {popular && <PopularBadge />}
          </span>
          <span className="flex items-center gap-1 truncate text-caption text-ui-3">
            {l.author.login}
            {l.author.verified && <BadgeCheck className="h-3.5 w-3.5 text-ui-accent" aria-label="Verified author" />}
            <span>· {l.kind === "theme" ? "Theme" : "Widget"}</span>
            {l.latest && <span className="font-ui-mono">· {l.latest}</span>}
          </span>
        </span>
        <StatsLine listing={l} />
        {s !== "available" && <StatusChip tone={TONE[s]}>{STATE_LABEL[s]}</StatusChip>}
      </button>
    </li>
  );
}

function ListingCard({ listing: l, active, popular, onSelect }: { listing: Listing; active: boolean; popular?: boolean; onSelect: () => void }) {
  const s = listingState(l);
  return (
    <li className="min-w-0">
      <button
        type="button"
        onClick={onSelect}
        aria-current={active || undefined}
        className={cn(
          "flex h-full w-full flex-col gap-2 rounded-ui-lg border p-3 text-left",
          active ? "border-ui-accent bg-ui-raised" : "border-ui-subtle bg-ui-panel hover:border-ui-hover-edge",
        )}
        data-testid="listing-card"
      >
        <span className="flex items-start gap-2">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-ui-md border border-ui-subtle bg-ui-chrome text-caption font-medium uppercase text-ui-2">
            {l.kind === "theme" ? "Th" : "W"}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-body font-medium text-ui-1">{l.title}</span>
            <span className="flex items-center gap-1 truncate text-caption text-ui-3">
              {l.author.login}
              {l.author.verified && <BadgeCheck className="h-3.5 w-3.5 text-ui-accent" aria-label="Verified author" />}
            </span>
          </span>
          {popular && <PopularBadge />}
        </span>
        {l.stats?.shortDescription && <span className="line-clamp-2 text-caption text-ui-2">{l.stats.shortDescription}</span>}
        <span className="mt-auto flex flex-wrap items-center gap-2">
          <StatsLine listing={l} />
          <span className="flex-1" />
          {s !== "available" && <StatusChip tone={TONE[s]}>{STATE_LABEL[s]}</StatusChip>}
        </span>
      </button>
    </li>
  );
}

function ListingDetail(props: { listing: Listing; appVersion?: string; busy: boolean; onInstall: () => void; onRemove: () => void; onAdd: () => void }) {
  const { listing: l, busy } = props;
  const s = listingState(l);
  const v = offeredVersion(l) ?? l.versions[0];
  const [info, setInfo] = useState<Details | null>(null);
  useEffect(() => {
    let live = true;
    setInfo(null);
    void details(l.id).then(
      (d) => live && setInfo(d),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [l.id]);
  const price = priceText(info?.price, info?.isFree);
  const pulled = l.pulled.find((p) => p.version === l.installed);
  const changelog = info?.versions.find((x) => x.version === v?.version)?.changelog;

  return (
    <div className="space-y-4 px-5 py-5" data-testid="listing-detail">
      <header className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="m-0 text-title font-medium text-ui-1">{l.title}</h2>
          <StatusChip tone={TONE[s]}>{STATE_LABEL[s]}</StatusChip>
          {l.ownership === "unverified" && <StatusChip tone="neutral">Source unconfirmed: update it yourself</StatusChip>}
          {l.ownership === "held" && <StatusChip tone="neutral">A test folder is loaded in its place</StatusChip>}
        </div>
        <p className="flex items-center gap-1 text-caption text-ui-3">
          by {info?.author.name ?? l.author.login}
          {l.author.verified && (
            <>
              <BadgeCheck className="h-3.5 w-3.5 text-ui-accent" /> verified author
            </>
          )}
          {price && <span>· {price}</span>}
          {info?.rating?.count ? <span>· ★ {info.rating.average?.toFixed(1)} ({info.rating.count})</span> : null}
          {typeof info?.downloads === "number" && <span>· {info.downloads} downloads</span>}
        </p>
        <p className="font-ui-mono text-caption text-ui-3">{l.id}</p>
      </header>

      {(info?.shortDescription || info?.description) && <p className="whitespace-pre-line text-body text-ui-2">{info.description ?? info.shortDescription}</p>}

      {pulled && (
        <p role="alert" className="rounded-ui-md border border-ui-danger/40 bg-ui-danger/8 px-3 py-2 text-caption text-ui-2">
          Themely pulled {l.installed}: {pulled.reason}. It's turned off on every screen. {l.offered && l.offered !== l.installed ? `Version ${l.offered} is available.` : "Remove it, or wait for a fixed version."}
        </p>
      )}
      {s === "local" && <p className="text-caption text-ui-3">A local folder with this id is loaded under Developer, and takes this package's place while you test it.</p>}
      {s === "unreadable" && <p className="text-caption text-ui-3">The copy you have can't be read right now. Try again in a moment, or remove it under Installed and install it again.</p>}
      {s === "too_old" && <p className="text-caption text-ui-3">Every version needs a newer InfoPanel Studio than {props.appVersion ?? "this one"}.</p>}
      {l.kind === "theme" && l.installed && <p className="text-caption text-ui-3">Installed themes are on the Theme page, under Yours: apply one there to a screen, a page or a widget.</p>}

      <div className="flex flex-wrap gap-2">
        {(s === "available" || s === "update" || s === "approve" || (s === "pulled" && l.offered && l.offered !== l.installed)) && (
          <Button variant="primary" icon={<Download />} disabled={busy} onClick={props.onInstall}>
            {busy ? "Working…" : s === "available" ? `Install ${l.offered}` : `Update to ${l.offered}`}
          </Button>
        )}
        {l.kind === "widget" && (s === "installed" || s === "update" || s === "approve") && (
          <Button icon={<Plus />} onClick={props.onAdd}>
            Add to screen
          </Button>
        )}
        {l.installed && s !== "local" && (
          <Button variant="danger" icon={<Trash2 />} disabled={busy} onClick={props.onRemove}>
            Remove…
          </Button>
        )}
        {info?.url && (
          <a href={info.url} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-ui-md px-3 text-body font-medium text-ui-2 hover:bg-ui-raised hover:text-ui-1">
            <ExternalLink className="h-4 w-4" />
            {price && price !== "Free" && !l.installed ? "Buy on Themely" : "View on Themely"}
          </a>
        )}
      </div>

      {v && (
        <section className="space-y-2">
          <h3 className="text-body font-medium text-ui-1">{l.installed && l.installed !== v.version ? `Version ${v.version} (you have ${l.installed})` : `Version ${v.version}`}</h3>
          <p className="text-caption text-ui-3">
            {reviewText(v.reviewLevel)} · {sizeText(v.size)}
            {v.minAppVersion ? ` · needs app ${v.minAppVersion}` : ""}
          </p>
          {changelog && <p className="whitespace-pre-line text-caption text-ui-2">{changelog}</p>}
          <h4 className="pt-1 text-caption font-medium uppercase tracking-wide text-ui-3">It can</h4>
          {v.grants.length ? (
            <ul className="space-y-1 text-body text-ui-2">
              {v.grants.map((g) => (
                <li key={g} className={cn("flex items-start gap-2", isWideGrant(g) && "text-ui-warn", l.newGrants.includes(g) && "font-medium")}>
                  {isWideGrant(g) ? <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" /> : <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-ui-3" />}
                  {grantText(g)}
                  {l.newGrants.includes(g) && <span className="text-caption text-ui-warn">new</span>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-caption text-ui-3">Nothing beyond drawing on the screen.</p>
          )}
        </section>
      )}
      {l.versions.length > 1 && (
        <p className="text-caption text-ui-3">
          Other versions: {l.versions
            .filter((x) => x.version !== v?.version)
            .map((x) => x.version)
            .join(", ")}
        </p>
      )}
    </div>
  );
}
