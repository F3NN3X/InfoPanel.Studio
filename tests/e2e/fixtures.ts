import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { test as base, expect, type Page } from "@playwright/test";
import { startScratch, FIXTURE_DIR, type Scratch } from "../../tools/perf/scratch.mjs";
import { MOTION_RUNNING } from "../../src/looks/motion-running";
import { type Measured, type MeasureOptions, measurePack, readMaskImages, type Twin } from "../../src/looks/pack-render-measures";
import { localAssets } from "../visual/look/offline";
import { expandGroups } from "./qa-list";

/** tests/fixtures/perf/fixture.json: the fixture's profile and zone ids (tools/perf/make-fixture.mjs). */
export interface FixtureManifest {
  profiles: { heavy: string; light: string; viz: string };
  zones: { heavy: string[]; light: string[]; viz: string[] };
  gaugeIconZone: string;
  /** Studio zones (`data-zone-id`). */
  zoneSelector: string;
  /** Kiosk zones, in placement order (the kiosk marks none). */
  kioskZoneSelector: string;
  sensorKeys: string[];
  configVersion: number;
}

export const manifest: FixtureManifest = JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, "..", "fixture.json"), "utf8"));

/** InfoPanel's default Data API: the real one on a dev machine, nothing in CI. Pages must use the fake one. */
export const DEFAULT_DATA_API = "http://127.0.0.1:3921/**";

/** Each test gets its own scratch server, so a spec that saves the config can't leak into another. */
export const test = base.extend<{ scratch: Scratch; makeAxeBuilder: () => AxeBuilder }>({
  // Refused like on a machine without InfoPanel, so a page that reaches for it fails here as in CI. Fonts and pictures come from local files.
  context: async ({ context }, use) => {
    await localAssets(context);
    await context.route(DEFAULT_DATA_API, (route) => route.abort("connectionrefused"));
    await use(context);
  },
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads a fixture's dependencies from this destructuring.
  scratch: async ({}, use) => {
    const scratch = await startScratch();
    await use(scratch);
    scratch.stop();
  },
  // axe on the page, limited to the WCAG A and AA rules up to 2.2 (https://playwright.dev/docs/accessibility-testing).
  makeAxeBuilder: async ({ page }, use) => {
    await use(() => new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]));
  },
});

export { expect };

/** Collect console errors and failed requests from a page (the kiosk must load clean). */
export function watchErrors(page: Page): { errors: string[] } {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`console: ${msg.text()}`);
  });
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("requestfailed", (req) => {
    // An EventSource closed by navigation or teardown reports as aborted; that is not a load failure.
    if (req.failure()?.errorText === "net::ERR_ABORTED") return;
    errors.push(`requestfailed: ${req.url()} ${req.failure()?.errorText}`);
  });
  page.on("response", (res) => {
    if (res.status() >= 400) errors.push(`http ${res.status()}: ${res.url()}`);
  });
  return { errors };
}

/** POST a whole config the way the studio does (the write header `configWriteRefusal` asks for). */
export async function saveConfig(base: string, config: unknown): Promise<Response> {
  return fetch(`${base}/api/config`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-dashboard-config": "1" },
    body: JSON.stringify(config),
  });
}

/**
 * The Panel the Widget QA specs pin (`?qa&panel=`): cells of 110 px with a gap of 8, the old page's square default, so a span draws the
 * size it drew there (tools/qa/qa-page.mjs `QA_PANEL`).
 */
export const QA_PANEL = "1408x936/12x8/8,0";

/** The Panel with square cells of `cell` px and a gap of `gap` (the old page's `cell=` and `gap=`): 12x8 of them, no padding. */
export const cellPanel = (cell: number, gap = 8): string => `${12 * cell + 11 * gap}x${8 * cell + 7 * gap}/12x8/${gap},0`;

/**
 * Waits for Widget QA's tools (`window.__qa2`) and fails unless every frame drawn now settled and was checked. A page still mounting
 * when the measures start reads a half-built frame and fails later, as noise (a text count that differs between two reads, a measure
 * that runs out of time).
 */
export async function qaReady(page: Page): Promise<void> {
  await page.waitForFunction(() => window.__qa2);
  expect(await page.evaluate(() => window.__qa2!.ready()), "Widget QA's frames settled and were checked").toBe(true);
}

/** A finding as `window.__qa2.findings()` gives it. */
export type QaFinding = ReturnType<NonNullable<Window["__qa2"]>["findings"]>[number];

/**
 * Widget QA's findings on the page now, read once more on a fresh load when a frame was read before it settled (`unsettled`: a face
 * still loading, a pack's motion still running past the runner's caps; slow on a loaded machine). The page keeps no such frame's
 * result, so the load checks it again; one still unsettled stays in the list, for the spec to fail on by name. The address keeps the
 * stage (`set` writes it), so the load draws the same frames.
 */
export async function settledFindings(page: Page): Promise<QaFinding[]> {
  const read = () => page.evaluate(() => window.__qa2!.findings());
  const found = await read();
  if (!found.some((f) => f.kind === "unsettled")) return found;
  await page.reload();
  await qaReady(page);
  return read();
}

/**
 * Each widget Widget QA lists (`module=` lists only those; the app's surfaces only with `surfaces`), put on the stage in turn and
 * settled (`qaReady`), then read: `read`'s answers in list order. The stage draws one widget's frames at a time and lets each settle
 * (`SETTLE_MS`, an idle wait), so the list is split over `lanes` pages of the same address (`prepare` readies each one as `page` was);
 * `read` gets the page its widget is on. One lane for a read that stops the context's clock.
 */
export async function eachWidget<T>(
  page: Page,
  read: (widget: string, on: Page) => Promise<T>,
  { surfaces = false, lanes = 4, prepare }: { surfaces?: boolean; lanes?: number; prepare?: (on: Page) => Promise<void> } = {}
): Promise<T[]> {
  await qaReady(page);
  await expandGroups(page);
  const ids = await page.$$eval("[data-qa2-widget]", (rows, keep) => rows.map((r) => r.getAttribute("data-qa2-widget") ?? "").filter((id) => id && (keep || id !== "AppSurfaces")), surfaces);
  const extra = await Promise.all(
    Array.from({ length: Math.min(lanes, ids.length) - 1 }, async () => {
      const on = await page.context().newPage();
      const size = page.viewportSize();
      if (size) await on.setViewportSize(size);
      await on.goto(page.url());
      await qaReady(on);
      await prepare?.(on);
      return on;
    })
  );
  const out: T[] = new Array(ids.length);
  try {
    await Promise.all(
      [page, ...extra].map(async (on, lane, all) => {
        for (let i = lane; i < ids.length; i += all.length) {
          await on.evaluate((w) => window.__qa2!.set({ w }), ids[i]);
          await qaReady(on);
          expect(await on.evaluate(() => window.__qa2!.state().w), "the stage draws the widget asked for").toBe(ids[i]);
          out[i] = await read(ids[i], on);
        }
      })
    );
  } finally {
    for (const on of extra) await on.close();
  }
  return out;
}

/** One of a widget's views as `window.__qa2.views()` gives it. */
export type QaView = ReturnType<NonNullable<Window["__qa2"]>["views"]>[number];

/**
 * Each view of each widget Widget QA lists (`__qa2.views`), drawn alone: the page's address with the widget, the view's span and its
 * settings over the address's `settings=`, settled (`qaReady`) and readied (`prepare`, as each load drops what the page had), then read.
 * Spread over `lanes` pages as `eachWidget` is.
 */
export async function eachView<T>(
  page: Page,
  read: (widget: string, view: QaView, on: Page) => Promise<T>,
  { lanes = 4, prepare }: { lanes?: number; prepare?: (on: Page) => Promise<void> } = {}
): Promise<T[]> {
  await qaReady(page);
  await expandGroups(page);
  const runs = await page.evaluate(() =>
    [...document.querySelectorAll("[data-qa2-widget]")].flatMap((row) => {
      const widget = row.getAttribute("data-qa2-widget") ?? "";
      return window.__qa2!.views(widget).map((view) => ({ widget, view }));
    })
  );
  const at = new URL(page.url());
  const settings = JSON.parse(at.searchParams.get("settings") ?? "{}");
  const urlOf = ({ widget, view }: (typeof runs)[number]) => {
    const url = new URL(at);
    url.searchParams.set("w", widget);
    url.searchParams.set("spans", view.span);
    url.searchParams.set("settings", JSON.stringify({ ...settings, ...view.settings }));
    return url.toString();
  };
  const pages = [page, ...(await Promise.all(Array.from({ length: Math.min(lanes, runs.length) - 1 }, () => page.context().newPage())))];
  const out: T[] = new Array(runs.length);
  try {
    await Promise.all(
      pages.map(async (on, lane) => {
        const size = page.viewportSize();
        if (size && on !== page) await on.setViewportSize(size);
        for (let i = lane; i < runs.length; i += pages.length) {
          await on.goto(urlOf(runs[i]));
          await qaReady(on);
          await prepare?.(on);
          expect(await on.evaluate(() => window.__qa2!.state().w), "the stage draws the widget asked for").toBe(runs[i].widget);
          out[i] = await read(runs[i].widget, runs[i].view, on);
        }
      })
    );
  } finally {
    for (const on of pages.slice(1)) await on.close();
  }
  return out;
}

/**
 * `measurePack` as the studio's render check runs it: after `readMaskImages` decoded the page's url() masks, and in the very task that
 * finds no pack's motion running (a live number's glitch clips it for a moment: "1:26:37" keeps 63% of its box, CI 50145067564). One
 * expression, as a wait in one call and a read in the next leave time for the motion to start again.
 */
export async function measuredAtRest(page: Page, options: MeasureOptions): Promise<Twin> {
  const maskImages = await page.evaluate(readMaskImages, { look: options.look });
  return page.evaluate(`(async () => {
    for (let polls = 200; polls > 0 && document.querySelector(${JSON.stringify(MOTION_RUNNING)}); polls--) await new Promise((r) => setTimeout(r, 50));
    return (${measurePack})(${JSON.stringify({ ...options, maskImages })});
  })()`);
}

/**
 * The render measures of several stages as one page's (`measurePack` read once per widget, `eachWidget`): their lists joined, each key
 * made the widget's own (a card's index restarts on each stage), their counts added, so `renderRefusals` judges the whole catalog as it
 * did when the old page drew it at once.
 */
export function mergeTwins(twins: readonly { widget: string; twin: Twin }[]): Twin {
  const merge = (side: "worn" | "bare"): Measured => {
    const all = twins.map(({ widget, twin }) => ({ widget, m: twin[side] }));
    const keyed = <T extends { key: string }>(pick: (m: Measured) => T[]) => all.flatMap(({ widget, m }) => pick(m).map((x) => ({ ...x, key: `${widget}|${x.key}` })));
    return {
      masks: keyed((m) => m.masks),
      borders: keyed((m) => m.borders),
      clips: keyed((m) => m.clips),
      cardClips: keyed((m) => m.cardClips),
      problems: all.flatMap(({ m }) => m.problems),
      cards: all.reduce((n, { m }) => n + m.cards, 0),
      gradients: all.reduce((n, { m }) => n + m.gradients, 0),
      gauges: keyed((m) => m.gauges),
      texts: keyed((m) => m.texts),
      marks: keyed((m) => m.marks),
      bars: all.reduce((n, { m }) => n + m.bars, 0),
      barIssues: all.flatMap(({ m }) => m.barIssues),
    };
  };
  return { worn: merge("worn"), bare: merge("bare") };
}

/**
 * Waits until the page has stopped moving: the fonts are loaded and the rects of `selector` and of the island, and the count of rings, numbers, bars and meters, have not changed for 8
 * frames in a row and no pack motion (a text decoding, `data-mo-on`) is running, which would leave a text's ink transparent. A pack spec reads geometry, text and layers after it, in place of a fixed wait that a slow run could beat (L77).
 */
export async function settled(page: Page, selector: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(
    (sel) => {
      const w = window as unknown as { __still?: number; __snap?: string };
      const rects = [...document.querySelectorAll(`${sel}, [data-island]`)].map((e) => {
        const r = e.getBoundingClientRect();
        return [r.x, r.y, r.width, r.height].map(Math.round).join(",");
      });
      // a lazy widget that swaps its skeleton for its rings, numbers and bars without moving its card changes these counts (L87)
      const marks = document.querySelectorAll('[data-part="ring"], [data-part="num"], [data-part="bar"], [data-part="meter"]').length;
      const snap = `${rects.join("|")}#${document.fonts.size}#${marks}`;
      w.__still = [...document.fonts].every((f) => f.status !== "loading") && !document.querySelector("[data-mo-on], [data-mo-boot], [data-mo-boot-line]") && snap === w.__snap ? (w.__still ?? 0) + 1 : 0;
      w.__snap = snap;
      return w.__still >= 8;
    },
    selector,
    { polling: "raf", timeout: 15_000 }
  );
}

/** The sample packs: copies of the 13 packs the app used to ship (test data; the app ships none). */
export const SAMPLE_PACKS = path.join("tests", "fixtures", "packs", "sample");
export const FIELD_KIT = path.join(SAMPLE_PACKS, "field-kit");

const walk = (dir: string, prefix = ""): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name), `${prefix}${e.name}/`) : [`${prefix}${e.name}`]));

/**
 * Installs the sample pack `id` (tests/fixtures/packs/sample/<id>) on the server as a user pack of that id, the way the studio's
 * import stores one: its files with every asset listed in pack.json (its code files left out: a user pack has none), then its
 * pack.css through the signing route with the hash of everything (`packContentHash`, user-pack-import.ts). The studio's render
 * check is not run here: these are the packs the app shipped. A screen that names the id then wears it from /api/packs.
 */
export async function installSamplePack(base: string, id: string): Promise<void> {
  const dir = path.join(SAMPLE_PACKS, id);
  const files = walk(dir)
    .filter((p) => !/\.tsx?$/.test(p))
    .map((p) => ({ path: p, bytes: new Uint8Array(fs.readFileSync(path.join(dir, p))) }));
  const pack = JSON.parse(new TextDecoder().decode(files.find((f) => f.path === "pack.json")!.bytes));
  pack.assets = files.filter((f) => f.path.startsWith("assets/")).map((f) => ({ file: f.path.slice("assets/".length), bytes: f.bytes.length }));
  files.find((f) => f.path === "pack.json")!.bytes = new TextEncoder().encode(JSON.stringify(pack));
  const css = files.find((f) => f.path === "pack.css")?.bytes;
  const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
  const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  const headers = { "Content-Type": "application/json", "X-Dashboard-Pack": "1" };
  const stored = await fetch(`${base}/api/packs`, {
    method: "POST",
    headers,
    body: JSON.stringify({ id, files: files.filter((f) => f.path !== "pack.css").map((f) => ({ path: f.path, data: b64(f.bytes) })), ...(css ? { css: { size: css.length, sha256: sha(css) } } : null) }),
  });
  if (!stored.ok) throw new Error(`the server refused the sample pack ${id}: ${stored.status} ${await stored.text()}`);
  if (!css) return;
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : 1));
  const hash = createHash("sha256");
  for (const f of sorted) hash.update(`${f.path}\0${f.bytes.length}\0`).update(f.bytes);
  const signed = await fetch(`${base}/api/packs/${id}/sign`, { method: "POST", headers, body: JSON.stringify({ css: b64(css), hash: hash.digest("hex") }) });
  if (!signed.ok) throw new Error(`the server would not sign the sample pack ${id}: ${signed.status} ${await signed.text()}`);
}

const installed = new Map<string, Set<string>>();

/** Installs every sample pack `value` names as a `lookId` (a config, a screen's values, a widget's settings) on the server at `base`, once each. */
export async function installSamplePacksNamed(base: string, value: unknown): Promise<void> {
  const ids = new Set([...JSON.stringify(value).matchAll(/"lookId":"([a-z0-9-]+)"/g)].map((m) => m[1]).filter((id) => fs.existsSync(path.join(SAMPLE_PACKS, id, "pack.json"))));
  const done = installed.get(base) ?? new Set<string>();
  installed.set(base, done);
  for (const id of ids) {
    if (done.has(id)) continue;
    await installSamplePack(base, id);
    done.add(id);
  }
}

/** Field Kit's files as a pack of this user under `dest/<id>`: its own id and font families, no pack.css, every asset listed. */
export function makePack(dest: string, id: string, edit: (dir: string) => void = () => {}): string {
  const dir = path.join(dest, id);
  fs.cpSync(FIELD_KIT, dir, { recursive: true, filter: (src) => !/\.tsx?$|pack\.css$/.test(src) });
  edit(dir);
  const read = (name: string) => JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
  const pack = read("pack.json");
  const look = read("look.json");
  pack.id = look.id = id;
  pack.name = look.name = "Mine";
  pack.fonts = pack.fonts.map((f: { family: string }) => ({ ...f, family: f.family.replace("pack-", `pack-${id}-`) }));
  for (const k of Object.keys(look.fonts)) look.fonts[k] = look.fonts[k].replace("pack-", `pack-${id}-`);
  pack.assets = fs.readdirSync(path.join(dir, "assets")).map((file) => ({ file, bytes: fs.statSync(path.join(dir, "assets", file)).size }));
  fs.writeFileSync(path.join(dir, "pack.json"), JSON.stringify(pack));
  fs.writeFileSync(path.join(dir, "look.json"), JSON.stringify(look));
  return dir;
}
