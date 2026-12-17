import { INSERT_CATEGORIES } from "@/components/studio/insert-panel";
import { installDemoStreams } from "@/qa/data/demo-streams";
import { USER_CATEGORIES } from "@/qa/data/packages";
import { formatQaUrl, parseQaUrl, readLooks, type Frame, type Plan } from "@/qa/engine";
import { registerQaPacks } from "@/qa/look/theme";
import { applyDefaults, settingsStore } from "./settings-store";
import { hrefOf, parseLevers } from "./url-state";

/**
 * Widget QA (`?qa`): one context bar (Panel, Look, data), the widget list, a stage with four canvases (Sizes, Screen, Free, Surfaces) and the
 * findings of what is shown, all on the QA engine (`src/qa/engine`). Its state is its URL; `window.__qa2` drives it from outside.
 */

const ASKED = parseQaUrl(window.location.search);
/** Embed mode (`embed=1`): a Compare column's iframe, which draws one frame on the stage ground and does nothing else (no the agent channel, notes writes, watch, keys, defaults or history). */
export const EMBED = new URLSearchParams(window.location.search).get("embed") === "1";
/** The page's starting state: the address, with the Settings' defaults where it does not say (it is then written to the address, so Back and a reload keep it). An embed takes the address as it is. */
export const START = EMBED ? ASKED : applyDefaults(ASKED, window.location.search, settingsStore.get());
if (!EMBED && formatQaUrl(START) !== formatQaUrl(ASKED)) window.history.replaceState(null, "", hrefOf(START));
export const LEVERS = parseLevers(window.location.search);
// fixture data answers the streaming widgets' event streams itself, before anything mounts; changing the data loads the page again
if (START.data !== "live") installDemoStreams(START.data === "stress");
void registerQaPacks([START.look]);

// the built-ins' categories, then the widget packages' and the recipes' (`packages.ts`)
export const CATEGORIES = ["App", ...INSERT_CATEGORIES.filter((c) => !["All", "Layouts", "My panels", ...USER_CATEGORIES].includes(c)), ...USER_CATEGORIES];
/** How long Check all waits for the page (its Panel, Look, saved screens and the server's widgets) before it says the page is not ready. */
export const READY_MS = 30_000;
/** A drawn frame's looks reads (`readLooks`); none for a frame not drawn (under its minimum, a placeholder). */
export const readLooksOf = (f: Frame) => {
  const box = f.below || f.placeholder ? null : document.querySelector(`[data-qa2-box="${CSS.escape(f.key)}"]`);
  return box ? readLooks(box, f.widget) : [];
};
export const pageNames = (plan: Plan | undefined) => plan?.screen?.profile.pages.map((p) => p.name) ?? [];
/**
 * How long a relayed command may take in all, strictly under the server's 20 s (sidegrid-server qa_channel.rs `WAIT`), so the page answers
 * before the server gives up; of it, how long it waits for the Panel and the Look. A capture (`qa_shot`, a proof) has its own, longer
 * budget (`CAPTURE_WAIT`): the page keeps to its command's `expiresAt` (src/qa/capture/shots.ts `captureBudget`).
 */
export const RELAY_MS = 15_000;
export const RELAY_READY_MS = Math.min(READY_MS, 8_000);

/** Resolves once `ok()` holds, or after `ms` (on `performance.now()`: the tools fix `Date.now()`, which a deadline would never reach): whether it held. */
export async function waitFor(ok: () => boolean, ms: number): Promise<boolean> {
  const until = performance.now() + ms;
  while (!ok() && performance.now() < until) await new Promise((r) => setTimeout(r, 100));
  return ok();
}
