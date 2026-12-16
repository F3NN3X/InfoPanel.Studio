// A placement of an installed or unpacked widget package (`plugin.<publisher>.<name>`), resolved by recipe/resolve.ts: finds the
// package in the server's list, reads its script and stylesheet, and draws it as a scripted widget (ScriptedWidget.tsx). A package
// the server refused, or whose trust is Modified or Revoked, draws the empty card with the reason; one it can't read right now goes on
// with what it had. A recipe package is a Phase 6 matter: it says so.
//
// The guest gets the manifest's setting defaults under the placement's own saved values.
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Unread } from "@/lib/latest-read";
import type { ModuleSettings } from "@/modules/types";
import { Empty, shell, Widget, type ShellProps } from "../kit";
import { recipeReads } from "../recipe/reads";
import { learnReads, notifyModules, recipeModule } from "../recipe/resolve";
import { learnSettings } from "../recipe/settings";
import { loadPackageRecipe, type PackageRecipe } from "./package-recipe";
import { guestSettings, learnManifest, offerOptions } from "./package-settings";
import { type PackageInfo, packageBase, needPackages, packages, packagesUnread, subscribePackages, watchUnpacked, widgetManifest, widgetSources } from "./packages";
import type { ActRequest, Connections, Offers, Sources } from "./protocol";
import ScriptedWidget from "./ScriptedWidget";

export interface PackageWidgetProps extends ShellProps {
  pkg: string;
  saved?: ModuleSettings;
}

let version = 0;
const bump = () => version++;
subscribePackages(bump);

/** The package as the server lists it, null when it lists none, undefined until that is known; and whether the server couldn't say, so there is nothing to go by. */
function usePackageInfo(id: string): { info: PackageInfo | null | undefined; unread: boolean } {
  const [{ info, unread }, setInfo] = useState<{ info?: PackageInfo | null; unread: boolean }>({ unread: false });
  const v = useSyncExternalStore(subscribePackages, () => version);
  useEffect(() => {
    let live = true;
    void packages().then((list) => {
      if (!live) return;
      const now = list.find((p) => p.id === id);
      // an entry that can't be read says nothing new of the package: what was known of it stays
      setInfo((had) => ({ info: now?.unreadable && had.info?.id === id ? had.info : (now ?? null), unread: now ? !!now.unreadable : packagesUnread() }));
    });
    return () => {
      live = false;
    };
  }, [id, v]);
  return { info, unread: unread && (!info || !!info.unreadable) };
}

const REFUSED = new Set(["modified", "revoked"]);

/** The recipe renderer, for a recipe package: a chunk a script package never loads. */
const RecipeView = lazy(() => import("../recipe/RecipeView"));

export default function PackageWidget(p: PackageWidgetProps) {
  const { info, unread } = usePackageInfo(p.pkg);
  const manifest = useMemo(() => (info ? widgetManifest(info) : undefined), [info]);
  const [sources, setSources] = useState<{ source: string; css?: string } | { error: string }>();
  const unpacked = info?.origin === "unpacked";
  // a placement with nothing to draw because the server couldn't read the package asks again until it can: a kiosk has no Try again
  useEffect(() => (unpacked ? watchUnpacked() : unread ? needPackages() : undefined), [unpacked, unread]);
  // so does one whose files couldn't be read though the list could: `tries` reads them again
  const [missed, setMissed] = useState(false);
  const [tries, setTries] = useState(0);
  const lacking = missed && !!info && !info.problems && !REFUSED.has(info.trust?.state ?? "");
  useEffect(() => (lacking ? needPackages(() => setTries((n) => n + 1)) : undefined), [lacking]);
  useEffect(() => {
    if (!info || !manifest?.view.script || info.problems || REFUSED.has(info.trust?.state ?? "")) return;
    let live = true;
    // The zone reads only the keys the manifest's `reads` grant, once the package is known; its settings are the inspector's rows.
    learnReads(p.pkg, () => manifest.reads);
    const mod = recipeModule(p.pkg);
    if (mod) learnManifest(mod, manifest);
    widgetSources(info, manifest).then(
      (s) => {
        if (!live) return;
        setMissed(false);
        setSources(s);
      },
      (e: unknown) => {
        if (!live) return;
        setMissed(e instanceof Unread);
        setSources({ error: String((e as Error)?.message ?? e) });
      }
    );
    return () => {
      live = false;
    };
  }, [info, manifest, p.pkg, tries]);

  // A package that reads a user's server: its routes, fetched by the server on the placement's connections (connections.rs), at the
  // fastest route's pace, and again right after an action. The credential stays in the server; the guest gets the JSON. A widget
  // whose `sources.max` allows several keeps them comma-separated in `connection`, in order: the first is `ctx.sources`, all of them
  // are `ctx.connections`.
  const max = Math.max(1, Math.min(20, Number(manifest?.sources?.max ?? 1) || 1));
  const ids = (typeof p.saved?.connection === "string" ? p.saved.connection : "").split(",").filter(Boolean).slice(0, max);
  const idsKey = ids.join(",");
  const connection = ids[0];
  // a connector (its own server-side script) is polled too: the server runs it no more often than its `every`
  const connector = !!manifest?.connector;
  const needsConnection = !!manifest?.sources;
  const polled = (connector || (needsConnection && manifest!.data.length > 0)) && (!needsConnection || !!connection) && !!sources && !("error" in sources);
  const pace = connector ? 5000 : Math.max(2, Math.min(...(manifest?.data.map((d) => d.every) ?? [5]))) * 1000;
  const [routes, setRoutes] = useState<Sources>();
  const [conns, setConns] = useState<Connections>();
  const [pull, setPull] = useState(0);
  useEffect(() => {
    if (!polled) return;
    let live = true;
    const failed = (e: Error): Sources => Object.fromEntries((manifest?.data.length ? manifest.data.map((d) => d.id) : ["connector"]).map((id) => [id, { ok: false, error: e.message }]));
    const one = (id: string | undefined) =>
      fetch(`/api/sources/${encodeURIComponent(p.pkg)}${id ? `?connection=${encodeURIComponent(id)}` : ""}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : r.json().then((e: { error?: string }) => Promise.reject(new Error(e.error ?? `HTTP ${r.status}`)))))
        .then((v: { routes?: Sources; connection?: { name?: string | null } }) => ({ name: v.connection?.name ?? null, sources: v.routes ?? {} }))
        .catch((e: Error) => ({ name: null, sources: failed(e) }));
    // a connector is one instance for all of the placement's connections: one read, every id; routes are read per connection
    const lists = connector ? [idsKey || undefined] : idsKey ? idsKey.split(",") : [undefined];
    const read = () =>
      void Promise.all(lists.map(one)).then((all) => {
        if (!live) return;
        setRoutes(all[0].sources);
        setConns(all.length > 1 ? all : undefined);
      });
    read();
    const timer = setInterval(read, pace);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [polled, p.pkg, idsKey, pace, pull, manifest, connector]);
  // `source:` pictures: through the image route, for a package that asks for the `images` permission
  // (a path on the placement's connection, or an https:// URL on one of the connector's hosts, which needs no connection)
  const pictures = !!manifest?.images.length && !!info?.grants?.includes("permission:images");
  const sourceImage = useMemo(
    () =>
      pictures
        ? (path: string) =>
            `/api/sources/${encodeURIComponent(p.pkg)}/image?${connection && !path.startsWith("https://") ? `connection=${encodeURIComponent(connection)}&` : ""}path=${encodeURIComponent(path)}`
        : undefined,
    [pictures, p.pkg, connection],
  );
  // a `video` node's source: a manifest stream (`stream:<id>?name=value`) or media file (`media:<path>`), relayed on the connection
  // (a media file on a connector host needs no connection)
  const plays = !!(info?.grants?.includes("permission:stream") || info?.grants?.includes("permission:media"));
  const relay = useMemo(
    () =>
      plays
        ? (src: string) => {
            const base = `/api/sources/${encodeURIComponent(p.pkg)}`;
            if (src.startsWith("media:https://")) return `${base}/media?path=${encodeURIComponent(src.slice(6))}`;
            if (!connection) return undefined;
            const on = `connection=${encodeURIComponent(connection)}`;
            if (src.startsWith("stream:")) {
              const [id, query] = src.slice(7).split("?", 2);
              return `${base}/stream/${encodeURIComponent(id)}?${on}${query ? `&${query}` : ""}`;
            }
            if (src.startsWith("media:")) return `${base}/media?${on}&path=${encodeURIComponent(src.slice(6))}`;
            return undefined;
          }
        : undefined,
    [plays, p.pkg, connection],
  );
  // `widget.command`: the connector's command, on every connection of the placement, answered with what its handler returned
  const onCommand = useCallback(
    async (name: string, args: unknown) => {
      const r = await fetch(`/api/sources/${encodeURIComponent(p.pkg)}/actions/${encodeURIComponent(name)}${idsKey ? `?connection=${encodeURIComponent(idsKey)}` : ""}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Dashboard-Package": "1" },
        body: JSON.stringify({ params: args ?? {} }),
      });
      const got = (await r.json().catch(() => ({}))) as { ok?: boolean; json?: unknown; error?: string };
      setPull((n) => n + 1);
      if (!got.ok) throw new Error(got.error ?? `HTTP ${r.status}`);
      return got.json;
    },
    [idsKey, p.pkg],
  );
  // `widget.offer`: a dynamic setting's options, shown in the inspector
  const onOffers = useCallback(
    (offers: Offers) => {
      const mod = recipeModule(p.pkg);
      if (mod && manifest) offerOptions(mod, manifest, offers);
    },
    [manifest, p.pkg],
  );
  const onAct = useCallback(
    (acts: ActRequest[]) => {
      if (needsConnection && !connection) return;
      const list = idsKey.split(",").filter(Boolean);
      void Promise.all(
        acts.map((a) => {
          const on = list[a.on ?? 0] ?? connection;
          return fetch(`/api/sources/${encodeURIComponent(p.pkg)}/actions/${encodeURIComponent(a.action)}${on ? `?connection=${encodeURIComponent(on)}` : ""}`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Dashboard-Package": "1" },
            body: JSON.stringify({ params: a.params }),
          }).catch(() => undefined);
        }),
      ).then(() => setPull((n) => n + 1));
    },
    [connection, idsKey, needsConnection, p.pkg],
  );

  // A recipe package (view.recipe, no script): its recipe, checked with the recipe rules and drawn by the recipe renderer.
  const recipePath = manifest && !manifest.view.script ? manifest.view.recipe : undefined;
  const [recipe, setRecipe] = useState<PackageRecipe>();
  useEffect(() => {
    if (!info || !manifest || !recipePath || info.problems || REFUSED.has(info.trust?.state ?? "")) return;
    let live = true;
    void loadPackageRecipe(info, manifest).then((r) => {
      if (!live) return;
      setMissed(!!r.unread);
      if (r.unread) return;
      setRecipe(r);
      // its reads and its options are the recipe's, as a stored recipe's are (recipe/store.ts)
      learnReads(p.pkg, r.recipe ? recipeReads(r.recipe) : () => []);
      const mod = recipeModule(p.pkg);
      if (mod && r.recipe) {
        learnSettings(mod, r.recipe);
        notifyModules();
      }
    });
    return () => {
      live = false;
    };
  }, [info, manifest, recipePath, p.pkg, tries]);

  const problem =
    unread || (lacking && !recipe)
      ? "Its package can't be read right now. It shows once it can."
      : info === null
        ? "This widget's package isn't installed."
        : info?.problems
          ? `The package was refused: ${info.problems[0]}`
          : info && REFUSED.has(info.trust?.state ?? "")
            ? `The package was refused: ${info.trust?.reason ?? info.trust?.state}`
            : info && !manifest
              ? "This package isn't a widget."
              : manifest && !manifest.view.script && !recipePath
                ? "This package names neither a script nor a recipe."
                : recipe && !recipe.recipe
                  ? `The recipe was refused: ${recipe.issues.find((i) => i.severity === "error")?.message ?? "it doesn't pass"}`
                  : sources && "error" in sources
                    ? sources.error
                    : undefined;
  if (!problem && recipePath && recipe?.recipe) {
    return (
      <Suspense fallback={<Widget {...shell(p)} title={manifest?.title ?? p.pkg} icon="dashboard" />}>
        <RecipeView {...p} recipe={recipe.recipe} images={recipe.images} />
      </Suspense>
    );
  }
  if (problem || !manifest || !sources || "error" in sources) {
    return (
      <Widget {...shell(p)} title={manifest?.title ?? p.pkg} icon="dashboard">
        {problem ? <Empty icon="error" label="Can't show this widget" hint={problem} /> : null}
      </Widget>
    );
  }
  const settings = guestSettings(manifest, p.saved as Record<string, unknown> | undefined);
  return (
    <ScriptedWidget
      {...p}
      kind={p.pkg}
      source={sources.source}
      css={sources.css}
      assetBase={packageBase(p.pkg)}
      name={manifest.title}
      icon="dashboard"
      reads={manifest.reads}
      settings={settings}
      sources={routes}
      connections={conns}
      sourceImage={sourceImage}
      relay={relay}
      onAct={manifest.actions.length || manifest.connector?.commands?.length ? onAct : undefined}
      onCommand={manifest.connector?.commands?.length ? onCommand : undefined}
      onOffers={manifest.settings.some((s) => s.dynamic) ? onOffers : undefined}
    />
  );
}
