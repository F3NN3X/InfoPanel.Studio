// A scripted widget kind as a dashboard module: its package's manifest and `widget.js`, through the same `templateModule` the
// built-in widgets use (src/widgets/module.tsx), so a placement gets the zone's Look, the pack, the shell and the standard style
// settings exactly as theirs do.
import type { DashboardModule, ModuleSettings } from "@/modules/types";
import { templateModule } from "../module";
import ScriptedWidget, { type ScriptedOwnProps } from "./ScriptedWidget";

export interface ScriptedPackage {
  /** The package id, `plugin.<publisher>.<name>`. */
  id: string;
  title: string;
  icon?: string;
  category?: string;
  description?: string;
  size: { default: [number, number]; min: [number, number] };
  reads: string[];
  /** The script's text (`view.script`). */
  source: string;
  /** The stylesheet's text (`view.css`). */
  css?: string;
  /** Where the package's files are served, ending in `/`. */
  assetBase?: string;
}

export function scriptedModule(pkg: ScriptedPackage): DashboardModule {
  return templateModule<ScriptedOwnProps>({
    meta: {
      id: pkg.id,
      name: pkg.title,
      category: pkg.category ?? "Generic",
      icon: pkg.icon ?? "widgets",
      // `reads` gate the zone on its data and keep its streams open, as a built-in widget's prefixes do
      prefixes: pkg.reads,
      defaultSize: pkg.size.default,
      minSize: pkg.size.min,
      blurb: pkg.description ?? "",
      tags: "",
      description: pkg.description ?? "",
    },
    Component: ScriptedWidget,
    settings: [],
    toProps: (s: ModuleSettings): ScriptedOwnProps => ({
      kind: pkg.id,
      source: pkg.source,
      css: pkg.css,
      assetBase: pkg.assetBase,
      name: pkg.title,
      icon: pkg.icon,
      reads: pkg.reads,
      settings: s as Record<string, string | number | boolean>,
    }),
  });
}
