// A placement of an installed or unpacked widget package (`plugin.<publisher>.<name>`), resolved by recipe/resolve.ts: finds the
// package in the server's list, reads its script and stylesheet, and draws it as a scripted widget (ScriptedWidget.tsx). A package
// the server refused, or whose trust is Modified or Revoked, draws the empty card with the reason. A recipe package is a Phase 6
// matter: it says so.
//
// The guest gets the manifest's setting defaults under the placement's own saved values.
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { ModuleSettings } from "@/modules/types";
import { Empty, shell, Widget, type ShellProps } from "../kit";
import { learnReads } from "../recipe/resolve";
import { type PackageInfo, packageBase, packages, subscribePackages, watchUnpacked, widgetManifest, widgetSources } from "./packages";
import ScriptedWidget from "./ScriptedWidget";

export interface PackageWidgetProps extends ShellProps {
  pkg: string;
  saved?: ModuleSettings;
}

let version = 0;
const bump = () => version++;
subscribePackages(bump);

function usePackageInfo(id: string): PackageInfo | null | undefined {
  const [info, setInfo] = useState<PackageInfo | null | undefined>(undefined);
  const v = useSyncExternalStore(subscribePackages, () => version);
  useEffect(() => {
    let live = true;
    void packages().then((list) => live && setInfo(list.find((p) => p.id === id) ?? null));
    return () => {
      live = false;
    };
  }, [id, v]);
  return info;
}

const REFUSED = new Set(["modified", "revoked"]);

export default function PackageWidget(p: PackageWidgetProps) {
  const info = usePackageInfo(p.pkg);
  const manifest = useMemo(() => (info ? widgetManifest(info) : undefined), [info]);
  const [sources, setSources] = useState<{ source: string; css?: string } | { error: string }>();
  const unpacked = info?.origin === "unpacked";
  useEffect(() => (unpacked ? watchUnpacked() : undefined), [unpacked]);
  useEffect(() => {
    if (!info || !manifest?.view.script || info.problems || REFUSED.has(info.trust?.state ?? "")) return;
    let live = true;
    // The zone reads only the keys the manifest's `reads` grant, once the package is known.
    learnReads(p.pkg, () => manifest.reads);
    widgetSources(info, manifest).then(
      (s) => live && setSources(s),
      (e: unknown) => live && setSources({ error: String((e as Error)?.message ?? e) })
    );
    return () => {
      live = false;
    };
  }, [info, manifest, p.pkg]);

  const problem =
    info === null
      ? "This widget's package isn't installed."
      : info?.problems
        ? `The package was refused: ${info.problems[0]}`
        : info && REFUSED.has(info.trust?.state ?? "")
          ? `The package was refused: ${info.trust?.reason ?? info.trust?.state}`
          : info && !manifest
            ? "This package isn't a widget."
            : manifest && !manifest.view.script
              ? "Recipe packages arrive in a later release."
              : sources && "error" in sources
                ? sources.error
                : undefined;
  if (problem || !manifest || !sources || "error" in sources) {
    return (
      <Widget {...shell(p)} title={manifest?.title ?? p.pkg} icon="dashboard">
        {problem ? <Empty icon="error" label="Can't show this widget" hint={problem} /> : null}
      </Widget>
    );
  }
  const defaults: Record<string, string | number | boolean> = {};
  for (const s of manifest.settings) if (typeof s.default === "string" || typeof s.default === "number" || typeof s.default === "boolean") defaults[s.id] = s.default;
  const settings = { ...defaults, ...((p.saved ?? {}) as Record<string, string | number | boolean>) };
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
    />
  );
}
