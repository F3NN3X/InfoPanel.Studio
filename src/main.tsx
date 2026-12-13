import React, { lazy, Suspense } from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";
import "./select-scrollbar.css";
import { startDesktopDebug } from "./lib/desktop-debug";
import { isTauri } from "./lib/desktop";
import { suppressNativeMenu } from "./lib/native-menu";

// ?ui-preview: a gallery of the studio chrome primitives (a lazy chunk, never linked).
const UiPreview = lazy(() => import("@/components/ui/ui-preview"));
const preview = new URLSearchParams(window.location.search).has("ui-preview");
// /widget-qa (or ?widget-qa) is Widget QA's old address: it goes to ?qa, keeping the params that still mean something there (old links
// and bookmarks keep working). The server gates it as it gates ?qa.
const oldQa = new URLSearchParams(window.location.search);
if (window.location.pathname === "/widget-qa" || oldQa.has("widget-qa")) {
  const to = new URLSearchParams({ qa: "" });
  for (const key of ["w", "look", "data"]) if (oldQa.has(key)) to.set(key, oldQa.get(key)!);
  window.history.replaceState(null, "", `${window.location.pathname === "/widget-qa" ? "/" : window.location.pathname}?${to.toString().replace("qa=", "qa")}${window.location.hash}`);
}
// ?qa: Widget QA, every widget on a Panel at its sizes, on a screen's page or at a dragged size, on the QA engine (a lazy chunk).
const QaPage = lazy(() => import("@/qa/page"));
const qaPage = new URLSearchParams(window.location.search).has("qa");
// ?pack-check: the page a user pack's render check frames (src/looks/pack-render-check.ts), opened by the server for such a frame
// alone (a lazy chunk).
const PackCheck = lazy(() => import("@/qa/pack-check"));
const packCheck = new URLSearchParams(window.location.search).has("pack-check");
// ?viz-gallery: every visualiser style and look from a deterministic test signal (a lazy chunk, never linked).
const VizGallery = lazy(() => import("@/widgets/core/viz/viz-gallery"));
const vizGallery = new URLSearchParams(window.location.search).has("viz-gallery");
// ?ia-preview: the settings IA's chips, LinkRow and status bar in every state (a lazy chunk, never linked).
const IaPreview = lazy(() => import("@/components/studio/ia-preview"));
const iaPreview = new URLSearchParams(window.location.search).has("ia-preview");
// ?fixture=one-editor/<name>: the Edit v3 reference states (src/dev/fixtures). Dev and `vite build --mode fixtures`
// only; the condition is static, so a release build drops the chunk and the fixture data.
const DevFixtures =
  import.meta.env.DEV || import.meta.env.VITE_DEV_FIXTURES === "1" ? lazy(() => import("@/dev/fixtures/host")) : null;
const devFixture = DevFixtures !== null && new URLSearchParams(window.location.search).has("fixture");
// ?widget-bench: N placements of a built-in or a scripted widget on the real sensor path, for tools/bench/widgets.mjs. Dev and
// a VITE_WIDGET_BENCH=1 build only; the condition is static, so a release build drops the chunk.
const WidgetBench =
  import.meta.env.DEV || import.meta.env.VITE_WIDGET_BENCH === "1" ? lazy(() => import("@/dev/widget-bench")) : null;
const widgetBench = WidgetBench !== null && new URLSearchParams(window.location.search).has("widget-bench");
// ?settings: the Settings window (PLAN decision 21), in the desktop app's Settings window or a browser tab (a lazy chunk).
const SettingsWindow = lazy(() => import("@/settings/window"));
// A tool page wins over a stray `settings=` (?qa&settings= is the QA page).
const settings = new URLSearchParams(window.location.search).has("settings") && !qaPage;

// Desktop app: forward the studio's errors and (in debug mode) sample its health, once per page load. The Settings
// window has the App pages' own Diagnostics and Logs.
const stopDesktopDebug = settings ? () => {} : startDesktopDebug();
import.meta.hot?.dispose(stopDesktopDebug);
// Desktop app: only the studio's own right-click menus (text fields keep the native one).
const stopNativeMenu = isTauri() ? suppressNativeMenu() : undefined;
import.meta.hot?.dispose(() => stopNativeMenu?.());
// A dropdown's closed box (select-face.ts) loads on its own and never on a kiosk (?kiosk=1): it has no dropdowns to fix, and
// the kiosk keeps its request budget. Only engines with base-select need it.
if (typeof CSS !== "undefined" && CSS.supports("appearance", "base-select") && new URLSearchParams(location.search).get("kiosk") !== "1")
  void import("./select-face").then((m) => m.installSelectFace());

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {settings ? (
      <Suspense fallback={null}>
        <SettingsWindow />
      </Suspense>
    ) : preview ? (
      <Suspense fallback={null}>
        <UiPreview />
      </Suspense>
    ) : packCheck ? (
      <Suspense fallback={null}>
        <PackCheck />
      </Suspense>
    ) : qaPage ? (
      <Suspense fallback={null}>
        <QaPage />
      </Suspense>
    ) : vizGallery ? (
      <Suspense fallback={null}>
        <VizGallery />
      </Suspense>
    ) : WidgetBench && widgetBench ? (
      <Suspense fallback={null}>
        <WidgetBench />
      </Suspense>
    ) : DevFixtures && devFixture ? (
      <Suspense fallback={null}>
        <DevFixtures />
      </Suspense>
    ) : iaPreview ? (
      <Suspense fallback={null}>
        <IaPreview />
      </Suspense>
    ) : (
      <App />
    )}
  </React.StrictMode>
);
