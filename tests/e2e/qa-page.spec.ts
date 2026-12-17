import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { startScratch, type Scratch } from "../../tools/perf/scratch.mjs";
import { expect, test } from "./fixtures";
import { expandGroups } from "./qa-list";

// Widget QA v2 (`?qa`, src/qa/page): the context bar, the widget list, the three canvases, the findings and `window.__qa2`, on fixture
// data and a pinned Panel. MyDefault's own Panel (1920x550, 12x12, gap and padding 4) has cells of 155.67x41.5 px. The page is served in
// debug mode only (sidegrid-server's gate), so this runs on its own scratch server with DASHBOARD_DEBUG=1.

const MY_DEFAULT = "1920x550/12x12/4,4";
// the spans the first Sizes list was pinned on; the page now picks sizes from the panel (the planner's tests cover that rule)
const CLASSIC = "1x1,2x1,3x1,1x2,2x2,4x2";
// a known finding on the cores screen template, page 1, at MyDefault's Panel: SensorValue's card is cut 40 px at the bottom in its 3x2 zone
// (and its three 1x2 ones), one cause. MyDefault's own pages draw clean since NowPlaying's clip was fixed.
const SCREEN_CLIP = "SensorValue@zone:SensorValue-1-1";

let qa: Scratch;
test.beforeAll(async () => {
  qa = await startScratch({ env: { DASHBOARD_DEBUG: "1" } });
  // a built page reads its notes from the app server's store (qa-notes.json in the data folder): the scratch one holds the repo's
  fs.copyFileSync(path.resolve("src/qa/data/notes.json"), path.join(qa.dataDir, "qa-notes.json"));
});
test.afterAll(() => qa.stop());
test.use({ viewport: { width: 1920, height: 1080 } });

const open = async (page: Page, query: string) => {
  await page.goto(`${qa.base}/?qa&data=fixtures&${query}`);
  await page.waitForFunction(() => window.__qa2);
  await expect(page.locator("[data-qa2-canvas]")).toBeVisible();
};
const state = (page: Page) => page.evaluate(() => window.__qa2!.state());
const box = (page: Page, key: string) => page.locator(`[data-qa2-frame="${key}"] [data-qa-mounted]`);

test("Sizes follow the panel's cells, and sizes=classic is the old list one param away", async ({ page }) => {
  const keys = () => page.locator("[data-qa2-frame]").evaluateAll((els) => els.map((el) => el.getAttribute("data-qa2-frame")));
  await open(page, `w=CodingAgents&panel=${MY_DEFAULT}`);
  const own = await keys();
  expect(own.length).toBeGreaterThanOrEqual(4);
  expect(new Set(own).size).toBe(own.length);
  // 156x42 cells: the strip target is a row tall, and the list is not the old six
  expect(own).toContain("CodingAgents@2x1");
  expect(own).not.toEqual(CLASSIC.split(",").map((s) => `CodingAgents@${s}`));
  expect((await state(page)).classic).toBe(false);
  // the header says which rule picked them, and its Classic switch is the same flag
  await expect(page.locator("[data-qa2-sizes-rule]")).toHaveText(/^Sizes for 156×42 cells/);
  await expect(page.locator("[data-qa2-zoom]")).toHaveAttribute("data-qa2-zoom", "100");
  await page.getByRole("switch", { name: "Classic sizes" }).click();
  await expect(page.locator("[data-qa2-sizes-rule]")).toHaveText("Classic sizes · the fixed list at 156×42 cells");
  expect((await state(page)).classic).toBe(true);
  expect(await keys()).toEqual(CLASSIC.split(",").map((s) => `CodingAgents@${s}`));
  await open(page, `w=CodingAgents&sizes=classic&panel=${MY_DEFAULT}`);
  expect(await keys()).toEqual(CLASSIC.split(",").map((s) => `CodingAgents@${s}`));
  expect((await state(page)).classic).toBe(true);
});

test("a cause is one card; Accept writes an accept: entry for each size, the list's dot stops being red, Reopen takes it back", async ({ page }) => {
  test.setTimeout(60_000);
  const file = path.join(qa.dataDir, "qa-notes.json");
  const accepted = () => Object.keys(JSON.parse(fs.readFileSync(file, "utf8"))[CLIP_CARD] ?? {}).filter((k) => k.startsWith("accept:"));
  await storeClipCard();
  await open(page, `w=${CLIP_CARD}&spans=2x2&panel=${MY_DEFAULT}`);
  await page.evaluate(() => window.__qa2!.ready());
  const cards = page.locator("[data-qa2-group]");
  const dot = page.locator(`[data-qa2-widget="${CLIP_CARD}"]`);
  // two background layers cut their lists off at the bottom: two causes
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText("cut off");
  await expect(dot).toHaveAttribute("data-qa2-dot", "error");
  const accept = async (reason: string) => {
    await cards.first().locator("[data-qa2-accept]").click();
    await page.locator("[data-qa2-accept-reason-input]").fill(reason);
    await page.locator("[data-qa2-accept-confirm]").click();
  };
  await accept("Known: the bar is clipped on purpose.");
  await expect(page.locator('[data-qa2-chip="accepted"]')).toHaveText("Accepted 1");
  // one cause is still open
  await expect(dot).toHaveAttribute("data-qa2-dot", "error");
  await accept("");
  await expect(page.locator('[data-qa2-chip="accepted"]')).toHaveText("Accepted 2");
  await expect(dot).toHaveAttribute("data-qa2-dot", "ok");
  await expect.poll(() => accepted().length).toBe(2);
  await page.locator('[data-qa2-chip="accepted"]').click();
  await expect(cards.first().locator("[data-qa2-accept-reason]")).toHaveText(/Known: the bar is clipped on purpose\.|No reason given\./);
  await cards.first().locator("[data-qa2-reopen]").click();
  await expect(page.locator('[data-qa2-chip="accepted"]')).toHaveText("Accepted 1");
  await expect(dot).toHaveAttribute("data-qa2-dot", "error");
  await cards.first().locator("[data-qa2-reopen]").click();
  await expect.poll(() => accepted().length).toBe(0);
});

test("opens with a widget, its Sizes frames at the Panel's real cell px", async ({ page }) => {
  await open(page, `w=CodingAgents&spans=${CLASSIC}&panel=${MY_DEFAULT}`);
  await expect(page.locator('[data-qa2-widget="CodingAgents"]')).toHaveAttribute("aria-current", "true");
  await expect(page.locator("[data-qa2-frame]")).toHaveCount(6);
  const two = await box(page, "CodingAgents@2x1").boundingBox();
  expect(two!.width).toBeCloseTo(315.33, 0);
  expect(two!.height).toBeCloseTo(41.5, 0);
  await expect(page.locator('[data-qa2-frame="CodingAgents@2x1"] figcaption')).toHaveText("2x1 · 315×42");
  await expect(page.getByLabel("Panel")).toHaveValue(MY_DEFAULT);
});

test("a widget whose code takes longer than the settle is checked once it is drawn, not as an empty frame", async ({ page }) => {
  let held = 0;
  await page.route(/\/assets\/GpuMonitor-[^/]+\.js$/, async (route) => {
    held++;
    await new Promise((r) => setTimeout(r, 3000)); // the settle is 1.5 s
    return route.continue();
  });
  await open(page, `w=Clock&spans=2x2&panel=${MY_DEFAULT}`);
  expect(await page.evaluate(() => window.__qa2!.ready())).toBe(true);
  expect(held).toBe(0);
  await page.evaluate(() => window.__qa2!.set({ w: "GpuMonitor" }));
  expect(await page.evaluate(() => window.__qa2!.ready())).toBe(true);
  expect(held).toBe(1);
  expect(await box(page, "GpuMonitor@2x2").locator("[data-part]").count()).toBeGreaterThan(0);
});

test("the owner's notes from notes.json show for CodingAgents", async ({ page }) => {
  await open(page, `w=CodingAgents&spans=${CLASSIC}&panel=${MY_DEFAULT}`);
  const notes = page.locator("[data-qa2-finding]", { hasText: "Room for a sparkline of today's tokens" });
  await expect(notes).toHaveCount(2);
  await expect(page.locator('[data-qa2-chip="notes"]')).toHaveText("Notes 2");
  await page.locator('[data-qa2-chip="notes"]').click();
  await expect(page.locator("[data-qa2-finding]")).toHaveCount(2);
});

test("Check all on a search checks the listed widgets, and each one's own findings add up to what the page holds", async ({ page }) => {
  test.setTimeout(90_000);
  await open(page, `w=CpuMonitor&panel=${MY_DEFAULT}`);
  await page.keyboard.press("/");
  await page.keyboard.type("cpu");
  await page.keyboard.press("Escape");
  const listed = page.locator("[data-qa2-widget]");
  const ids = await listed.evaluateAll((els) => els.map((el) => el.getAttribute("data-qa2-widget") ?? ""));
  expect(ids.length).toBeGreaterThan(0);
  await expect(page.locator("[data-qa2-check-all]")).toHaveText(`Check ${ids.length} listed`);
  const summary = await page.evaluate(() => window.__qa2!.checkAll());
  const held = await page.evaluate(() => window.__qa2!.findings());
  expect(summary.total).toBe(held.length);
  await expect(page.locator("[data-qa2-check-all]")).toHaveAttribute("data-qa2-total", String(held.length));
  await expect(listed.and(page.locator('[data-qa2-status="unchecked"]'))).toHaveCount(0);
  // independently: each widget's own frames, drawn on the stage from the cache, and its findings list
  let own = 0;
  for (const id of ids) {
    await listed.and(page.locator(`[data-qa2-widget="${id}"]`)).click();
    await expect(page.locator("[data-qa2-frame]").first()).toBeVisible();
    await expect(page.locator("[data-qa2-frame]:not([data-qa2-checked])")).toHaveCount(0);
    own += Number(await page.locator("[data-qa2-count]").getAttribute("data-qa2-count"));
  }
  expect(own).toBe(held.length);
  // Everything (the Copy menu's second item, which folds Copy all in): offered once the page holds something, a section for each widget with findings
  const copyAll = page.locator("[data-qa2-copy-all]");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.locator("[data-qa2-copy-menu]").click();
  if (!held.length) return void (await expect(copyAll).toHaveAttribute("aria-disabled", "true"));
  await copyAll.click();
  await expect(page.locator("[data-qa2-copy]")).toHaveText("Copied");
  const text = await page.evaluate(() => navigator.clipboard.readText());
  const widgets = new Set((await page.evaluate(() => window.__qa2!.findings({ detail: true }))).map((f) => f.widget));
  for (const w of widgets) expect(text).toContain(`## ${w} · `);
  expect(text.match(/^- /gm)).toHaveLength(held.length);
});

test("Everything in the Copy menu is off, with its reason, while nothing is held, and on once something is", async ({ page }) => {
  await open(page, `w=CpuMonitor&spans=6x6&panel=${MY_DEFAULT}`);
  await page.locator("[data-qa2-copy-menu]").click();
  const copyAll = page.locator("[data-qa2-copy-all]");
  const held = Number(await page.locator("[data-qa2-check-all]").getAttribute("data-qa2-total"));
  if (held) return void (await expect(copyAll).not.toHaveAttribute("aria-disabled", "true"));
  await expect(copyAll).toHaveAttribute("aria-disabled", "true");
  await expect(copyAll).toHaveAttribute("title", /Nothing checked or noted yet/);
});

test("Check all with no search checks every widget (at one span every widget's minimum fits, to keep it short)", async ({ page }) => {
  test.setTimeout(120_000);
  await open(page, `w=CpuMonitor&spans=6x6&panel=${MY_DEFAULT}`);
  await expect(page.locator("[data-qa2-check-all]")).toHaveText("Check all");
  await expandGroups(page);
  const summary = await page.evaluate(() => window.__qa2!.checkAll());
  expect(summary.total).toBe((await page.evaluate(() => window.__qa2!.findings())).length);
  await expect(page.locator('[data-qa2-widget][data-qa2-status="unchecked"]')).toHaveCount(0);
  expect(await page.locator("[data-qa2-widget]").count()).toBeGreaterThan(40);
});

test("a Look that is not there draws Classic, says so, and Check all still runs", async ({ page }) => {
  await open(page, `w=CpuMonitor&spans=1x1&look=no-such-look&panel=${MY_DEFAULT}`);
  await expect(page.locator("[data-qa2-look-missing]")).toHaveText("Look not found: no-such-look, drawn as Classic");
  await expect(page.locator("[data-qa2-check-all]")).toBeEnabled();
  await expect(page.locator('[data-qa2-frame="CpuMonitor@1x1"]')).toHaveAttribute("data-qa2-checked", "", { timeout: 15_000 });
});

test("Screen: the cores screen's page 1 shows the SensorValue clip as one cause, and its size selects the zone", async ({ page }) => {
  test.setTimeout(60_000);
  await open(page, `canvas=screen&layout=cores&page=1&panel=${MY_DEFAULT}`);
  // the page is drawn at its own px inside the stage's zoom (Screen opens fitted)
  const grid = await page.locator("[data-qa-screen-grid]").evaluate((el) => [(el as HTMLElement).offsetWidth, (el as HTMLElement).offsetHeight]);
  expect(grid).toEqual([1920, 550]);
  const card = page.locator("[data-qa2-group]", { hasText: "SensorValue · 3x2" }).filter({ hasText: "cut off" });
  await expect(card.first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("[data-qa2-group]", { hasText: "zone:" })).toHaveCount(0);
  await card.first().locator(`[data-qa2-group-size="${SCREEN_CLIP}"]`).click();
  // the frame's facts are the Inspect tab's
  await page.getByRole("tab", { name: "Inspect" }).click();
  await expect(page.locator("[data-qa2-inspector]")).toHaveAttribute("data-qa2-inspector", SCREEN_CLIP);
  expect((await state(page)).sel).toBe(SCREEN_CLIP);
  await expect(page.locator(`[data-qa2-frame="${SCREEN_CLIP}"] > [data-qa2-mark]`)).toHaveCSS("outline-style", "solid");
});

test("Screen: a grid too small for the layout is refused, with the reason", async ({ page }) => {
  await open(page, "canvas=screen&layout=my-default&panel=1920x550/12x6/4,4");
  await expect(page.locator("[data-qa2-refused]")).toBeVisible();
  await expect(page.locator("[data-qa2-frame]")).toHaveCount(0);
});

test("keys: j/k step the widget list, 1/2/3 the canvas, ←/→ the frame, Esc clears it", async ({ page }) => {
  await open(page, `w=CodingAgents&spans=${CLASSIC}&panel=${MY_DEFAULT}`);
  const ids = await page.locator("[data-qa2-widget]").evaluateAll((els) => els.map((el) => el.getAttribute("data-qa2-widget")));
  const at = ids.indexOf("CodingAgents");
  await page.keyboard.press("j");
  expect((await state(page)).w).toBe(ids[at + 1]);
  await page.keyboard.press("k");
  expect((await state(page)).w).toBe("CodingAgents");
  await page.keyboard.press("ArrowRight");
  expect((await state(page)).sel).toBe("CodingAgents@1x1");
  await page.keyboard.press("ArrowRight");
  expect((await state(page)).sel).toBe("CodingAgents@2x1");
  await expect(page.locator('[data-qa2-frame="CodingAgents@2x1"]')).toHaveAttribute("data-qa2-selected", "");
  await page.keyboard.press("Escape");
  expect((await state(page)).sel).toBe("");
  for (const [k, canvas] of [["2", "screen"], ["3", "free"], ["1", "sizes"]] as const) {
    await page.keyboard.press(k);
    expect((await state(page)).canvas).toBe(canvas);
    await expect(page.locator("[data-qa2-canvas]")).toHaveAttribute("data-qa2-canvas", canvas);
  }
  // j on a Screen goes to the next widget's Sizes, as a click in the list does
  await page.keyboard.press("2");
  await page.keyboard.press("j");
  expect(await state(page)).toMatchObject({ canvas: "sizes", w: ids[at + 1] });
  // an arrow in the canvas tabs moves the tabs, not the frame selection
  await page.getByRole("tab", { name: "Sizes" }).focus();
  await page.keyboard.press("ArrowRight");
  expect(await state(page)).toMatchObject({ canvas: "screen", sel: "" });
});

test("Free: dragging the corner changes the frame's px, keeps it selected, and the size lands in the URL", async ({ page }) => {
  await open(page, `w=CodingAgents&canvas=free&free=320x100&panel=${MY_DEFAULT}`);
  await expect(box(page, "CodingAgents@free:320x100")).toHaveCount(1);
  await box(page, "CodingAgents@free:320x100").click();
  expect((await state(page)).sel).toBe("CodingAgents@free:320x100");
  const handle = await page.locator("[data-qa2-resize]").boundingBox();
  await page.mouse.move(handle!.x + handle!.width / 2, handle!.y + handle!.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle!.x + handle!.width / 2 + 80, handle!.y + handle!.height / 2 + 40, { steps: 4 });
  await page.mouse.up();
  await expect(box(page, "CodingAgents@free:400x140")).toHaveCount(1);
  const drawn = await box(page, "CodingAgents@free:400x140").boundingBox();
  expect([Math.round(drawn!.width), Math.round(drawn!.height)]).toEqual([400, 140]);
  expect(new URL(page.url()).searchParams.get("free")).toBe("400x140");
  expect((await state(page)).sel).toBe("CodingAgents@free:400x140");
  await expect(page.locator('[data-qa2-frame="CodingAgents@free:400x140"]')).toHaveAttribute("data-qa2-selected", "");
});

const reloaded = async (page: Page) => {
  const before = await state(page);
  await page.reload();
  await page.waitForFunction(() => window.__qa2);
  expect(await state(page)).toEqual(before);
  return before;
};

test("the URL round-trips on reload: widget, canvas, Panel, Look, free size and a frame selected", async ({ page }) => {
  await open(page, `w=CpuMonitor&panel=1024x600/12x6`);
  await page.locator('[data-qa2-frame="CpuMonitor@2x2"] [data-qa-mounted]').click();
  await page.evaluate(() => window.__qa2!.set({ look: "classic" }));
  expect(await reloaded(page)).toMatchObject({ w: "CpuMonitor", canvas: "sizes", look: "classic", sel: "CpuMonitor@2x2" });
  await expect(page.locator('[data-qa2-frame="CpuMonitor@2x2"]')).toHaveAttribute("data-qa2-selected", "");

  await open(page, `w=CodingAgents&canvas=free&free=300x120&sel=CodingAgents@free:300x120&panel=${MY_DEFAULT}`);
  expect(await reloaded(page)).toMatchObject({ canvas: "free", free: [300, 120], sel: "CodingAgents@free:300x120" });
  await expect(page.locator('[data-qa2-frame="CodingAgents@free:300x120"]')).toHaveAttribute("data-qa2-selected", "");
});

test("the URL round-trips on reload on a Screen: a zone selected, then a finding selected", async ({ page }) => {
  test.setTimeout(60_000);
  await open(page, `canvas=screen&layout=cores&panel=${MY_DEFAULT}`);
  await page.locator(`[data-qa2-frame="${SCREEN_CLIP}"] [data-zone-id]`).click();
  expect(await reloaded(page)).toMatchObject({ canvas: "screen", layout: "cores", sel: SCREEN_CLIP });
  await page.getByRole("tab", { name: "Inspect" }).click();
  await expect(page.locator("[data-qa2-inspector]")).toHaveAttribute("data-qa2-inspector", SCREEN_CLIP);

  await page.getByRole("tab", { name: /^Findings/ }).click();
  const size = page.locator("[data-qa2-group]", { hasText: "SensorValue · 3x2" }).locator(`[data-qa2-group-size="${SCREEN_CLIP}"]`).first();
  await expect(size).toBeVisible({ timeout: 20_000 });
  await size.click();
  expect(await reloaded(page)).toMatchObject({ sel: SCREEN_CLIP });
  await expect(size).toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
  await page.getByRole("tab", { name: "Inspect" }).click();
  await expect(page.locator("[data-qa2-inspector]")).toHaveAttribute("data-qa2-inspector", SCREEN_CLIP);
});

test("in debug mode the studio's sidebar has no Widget QA entry: Settings › Diagnostics links the page", async ({ page }) => {
  const local = fs.readFileSync(path.join(qa.dataDir, "config.json"), "utf8");
  await page.addInitScript((value) => localStorage.setItem("infopanel-dashboard:config:v1", value), local);
  const health = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/health");
  await page.goto(`${qa.base}/?studio=1`);
  expect((await (await health).json()).qa).toBe(true);
  const sidebar = page.getByRole("complementary", { name: "Studio sidebar" });
  await expect(sidebar.getByRole("button", { name: "Settings" })).toBeVisible();
  await expect(sidebar.getByRole("button", { name: "Widget QA" })).toHaveCount(0);
  // the address Settings › Diagnostics opens (tests/settings/settings-app.dom.test.tsx)
  await page.goto(`${qa.base}/?qa`);
  await expect(page.locator("[data-qa2-canvas]")).toBeVisible();
});

test("out of debug mode the studio has no Widget QA entry, and the server refuses the page", async ({ page, scratch }) => {
  const local = fs.readFileSync(path.join(scratch.dataDir, "config.json"), "utf8");
  await page.addInitScript((value) => localStorage.setItem("infopanel-dashboard:config:v1", value), local);
  await page.goto(`${scratch.base}/?studio=1`);
  await expect(page.getByRole("complementary", { name: "Studio sidebar" }).getByRole("button", { name: "Settings" })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Studio sidebar" }).getByRole("button", { name: "Widget QA" })).toHaveCount(0);
  expect((await page.request.get(`${scratch.base}/?qa`)).status()).toBe(404);
});

test("__qa2's tools: ready, the frames drawn, the findings with their elements, and the theme check", async ({ page }) => {
  test.setTimeout(60_000);
  await open(page, `canvas=screen&layout=cores&page=1&panel=${MY_DEFAULT}`);
  expect(await page.evaluate(() => window.__qa2!.ready())).toBe(true);
  await expect(page.locator("[data-qa2-frame][data-qa-zone]:not([data-qa2-checked])")).toHaveCount(0);
  const frames = await page.evaluate(() => window.__qa2!.frames());
  expect(frames.find((f) => f.key === SCREEN_CLIP)).toMatchObject({ widget: "SensorValue", span: "3x2", px: { w: expect.any(Number), h: expect.any(Number) }, checked: true });
  // the four looks reads are off in the findings unless asked for
  const LOOKS = ["truncated", "tiny", "wasted", "stacked"];
  expect((await page.evaluate(() => window.__qa2!.findings())).filter((f) => LOOKS.includes(f.kind))).toEqual([]);
  expect((await page.evaluate(() => window.__qa2!.findings({ looks: true }))).every((f) => !LOOKS.includes(f.kind) || f.severity === "warn")).toBe(true);
  const detailed = await page.evaluate(() => window.__qa2!.findings({ detail: true }));
  const clip = detailed.find((f) => f.frameKey === SCREEN_CLIP && f.kind === "overflow");
  expect(clip?.element?.rects[0]).toHaveLength(4);
  expect(typeof clip?.element?.text).toBe("string");
  // without detail, as the agent's channel and the page carry them
  const plain = await page.evaluate(() => window.__qa2!.findings());
  expect(plain.map((f) => f.id)).toEqual(detailed.map((f) => f.id));
  expect(plain.some((f) => "element" in f)).toBe(false);
  const adoption = await page.evaluate(() => window.__qa2!.adoption("SensorValue"));
  expect(adoption.report.map((r) => r.frame)).toContain(SCREEN_CLIP.replace("@", " "));
  expect(adoption.text).toMatch(new RegExp(`^\\d+ of ${adoption.report.length} frames flagged`));
});

test("module= lists only its widgets and stays on the address; Check all tells its progress, and progress() reads it from outside", async ({ page }) => {
  test.setTimeout(60_000);
  await open(page, `module=CpuMonitor,Clock&spans=2x1,2x2&panel=${MY_DEFAULT}`);
  await expandGroups(page);
  await expect(page.locator("[data-qa2-widget]")).toHaveCount(2);
  const run = await page.evaluate(async () => {
    const seen: [number, number][] = [];
    const summary = await window.__qa2!.checkAll((done, total) => seen.push([done, total]));
    return { seen, summary, progress: window.__qa2!.progress() };
  });
  const total = run.seen[0][1];
  expect(total).toBeGreaterThan(0);
  expect(run.seen[0]).toEqual([0, total]);
  expect(run.seen.at(-1)).toEqual([total, total]);
  expect(run.progress).toEqual({ state: "done", running: false, done: total, total });
  expect(run.summary.total).toBe((await page.evaluate(() => window.__qa2!.findings())).length);
  await page.locator('[data-qa2-widget="Clock"]').click();
  await expect.poll(() => new URL(page.url()).searchParams.get("module")).toBe("CpuMonitor,Clock");
  expect((await state(page)).w).toBe("Clock");
});

test("surface= and settings= go over every frame's settings, settings= last", async ({ page }) => {
  await open(page, `w=CpuMonitor&spans=2x2&surface=outline&panel=${MY_DEFAULT}`);
  await expect(box(page, "CpuMonitor@2x2").locator('[data-wp-tier][data-mat="outline"]').first()).toBeAttached();
  await open(page, `w=CpuMonitor&spans=2x2&surface=outline&settings=${encodeURIComponent('{"surface":"neon"}')}&panel=${MY_DEFAULT}`);
  await expect(box(page, "CpuMonitor@2x2").locator('[data-wp-tier][data-mat="neon"]').first()).toBeAttached();
  await expect(box(page, "CpuMonitor@2x2").locator('[data-wp-tier][data-mat="outline"]')).toHaveCount(0);
});

/** Stores the CPU card recipe fixture (2x2 to 4x3) on the page's server, once. */
async function storeCpuCard() {
  const listed = (await (await fetch(`${qa.base}/api/widgets`)).json()) as { id: string }[];
  if (listed.some((w) => w.id === "recipe:cpu-card")) return;
  const dir = path.join("tests/fixtures/recipes", "cpu-card");
  const files = ["manifest.json", "recipe.json"].map((p) => ({ path: p, data: fs.readFileSync(path.join(dir, p)).toString("base64") }));
  const stored = await fetch(`${qa.base}/api/widgets`, { method: "POST", headers: { "Content-Type": "application/json", "X-Dashboard-Widget": "1" }, body: JSON.stringify({ files }) });
  expect(stored.ok).toBe(true);
}

// A recipe that clips on purpose, so the Accept test has a finding no widget fix takes away: two cards side by side, each with a
// background layer (it clips, `overflow-hidden`) holding 14 values, far more than a 2x2 has room for. The second card's layer sits
// behind a bar, so the two clipped layers have different paths: two causes.
const CLIP_CARD = "recipe:qa-clip";

/** Stores the clipping recipe (built here, its manifest hashed here) on the page's server, once. */
async function storeClipCard() {
  const listed = (await (await fetch(`${qa.base}/api/widgets`)).json()) as { id: string }[];
  if (listed.some((w) => w.id === CLIP_CARD)) return;
  const sensor = "libre.amd_ryzen_9_9950x3d_cpu_total";
  const lines = Array.from({ length: 14 }, (_, i) => ({ type: "value", bind: { sensor }, label: `Line ${i + 1}`, opacity: 40 }));
  const layer = (n: number) => ({ type: "card", name: `Layer ${n}`, background: { opacity: 40 }, children: lines });
  const bar = { type: "bar", bind: { sensor }, min: 0, max: 100, background: { opacity: 40 } };
  const recipe = {
    format: 2,
    id: CLIP_CARD,
    name: "QA clip",
    version: "1.0.0",
    author: "Tests",
    category: "Recipes",
    icon: "dashboard",
    size: { min: [2, 2], max: [4, 4], default: [2, 2] },
    options: [],
    presets: [{ id: "default", name: "Default", settings: {}, size: [2, 2], default: true }],
    root: { type: "card", title: "QA clip", children: [{ type: "row", children: [{ type: "card", name: "Side 1", children: [layer(1)] }, { type: "card", name: "Side 2", children: [bar, layer(2)] }] }] },
    sample: { sensors: { [sensor]: "53.51 %" } },
  };
  const body = Buffer.from(JSON.stringify(recipe));
  const manifest = { format: 1, kind: "recipe", id: CLIP_CARD, version: "1.0.0", author: "Tests", name: "QA clip", files: [{ path: "recipe.json", bytes: body.length, sha256: crypto.createHash("sha256").update(body).digest("hex") }] };
  const files = [
    { path: "manifest.json", data: Buffer.from(JSON.stringify(manifest)).toString("base64") },
    { path: "recipe.json", data: body.toString("base64") },
  ];
  const stored = await fetch(`${qa.base}/api/widgets`, { method: "POST", headers: { "Content-Type": "application/json", "X-Dashboard-Widget": "1" }, body: JSON.stringify({ files }) });
  expect(stored.ok).toBe(true);
}

test("a recipe the server holds is listed and drawn at its sizes; the sizes under its minimum are greyed in place, not checked", async ({ page }) => {
  await storeCpuCard();
  await open(page, `w=recipe:cpu-card&spans=${CLASSIC}&panel=${MY_DEFAULT}`);
  await expect(page.locator('[data-qa2-widget="recipe:cpu-card"]')).toHaveAttribute("aria-current", "true");
  await expect(box(page, "recipe:cpu-card@2x2").locator('[data-recipe="recipe:cpu-card"]')).toBeVisible();
  await expect(page.locator("[data-qa-below]")).toHaveCount(4);
  await expect(page.locator("[data-qa-below]").first()).toContainText("not checked");
  await expect(page.locator("[data-qa2-frame]")).toHaveCount(2);
});

test("ready() straight after set() waits on what the change draws, not the frames before it", async ({ page }) => {
  test.setTimeout(60_000);
  await open(page, `w=CpuMonitor&spans=2x1,2x2&panel=${MY_DEFAULT}`);
  expect(await page.evaluate(() => window.__qa2!.ready())).toBe(true);
  const after = await page.evaluate(async () => {
    window.__qa2!.set({ w: "Clock" });
    const ready = await window.__qa2!.ready();
    return { ready, frames: window.__qa2!.frames().map((f) => f.key) };
  });
  expect(after).toEqual({ ready: true, frames: ["Clock@2x1", "Clock@2x2"] });
  await expect(page.locator('[data-qa2-frame^="Clock@"]:not([data-qa2-checked])')).toHaveCount(0);
  // a Look worn the same way: its frames are checked under it before ready() says so
  const worn = await page.evaluate(async () => {
    window.__qa2!.set({ look: "classic" });
    return { ready: await window.__qa2!.ready(), look: window.__qa2!.state().look, adoption: window.__qa2!.adoption().skipped };
  });
  expect(worn).toEqual({ ready: true, look: "classic", adoption: [] });
});

test("Check all started before the server's widgets are listed still takes them", async ({ page }) => {
  test.setTimeout(60_000);
  await storeCpuCard();
  const progress = () => page.evaluate(() => window.__qa2!.progress());
  await open(page, `w=Clock&spans=2x2&panel=${MY_DEFAULT}`);
  await expandGroups(page);
  await expect(page.locator('[data-qa2-widget="recipe:cpu-card"]')).toHaveCount(1);
  await page.keyboard.press("c");
  await expect.poll(async () => (await progress()).total).toBeGreaterThan(0);
  const withRecipe = (await progress()).total;
  // then the list's answer is held back until Check all was asked for
  let answer = () => {};
  const asked = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/api/widgets", async (route) => {
    await asked;
    await route.continue();
  });
  await open(page, `w=Clock&spans=2x2&panel=${MY_DEFAULT}`);
  await page.keyboard.press("c");
  await expect.poll(async () => (await progress()).state).toBe("starting");
  answer();
  await expect.poll(async () => (await progress()).total).toBe(withRecipe);
  expect((await progress()).state).toBe("running");
  await page.keyboard.press("c");
});

test("Check all over a list with a recipe finishes: the recipe learning its settings as it first draws does not cancel it", async ({ page }) => {
  test.setTimeout(60_000);
  await storeCpuCard();
  await open(page, `module=recipe:cpu-card,Clock&spans=2x2,4x2&panel=${MY_DEFAULT}`);
  await expandGroups(page);
  await expect(page.locator("[data-qa2-widget]")).toHaveCount(2);
  const run = await page.evaluate(async () => {
    const seen: [number, number][] = [];
    const summary = await window.__qa2!.checkAll((done, total) => seen.push([done, total]));
    return { seen, summary, progress: window.__qa2!.progress() };
  });
  const total = run.seen[0][1];
  expect(total).toBe(4);
  expect(run.seen.at(-1)).toEqual([total, total]);
  expect(run.progress).toEqual({ state: "done", running: false, done: total, total });
  await expect(page.locator('[data-qa2-widget][data-qa2-status="unchecked"]')).toHaveCount(0);
});
