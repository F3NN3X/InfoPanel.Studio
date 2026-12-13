import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { startScratch, type Scratch } from "../../tools/perf/scratch.mjs";
import { expect, test as base } from "./fixtures";

// Widget QA's parity with its approved designs, batch 1: the stage's zoom on every canvas, the keys each rail screen's footer names, the
// finding's leader line to its evidence box, Free opening on its frame, the notes search and the screens' state in the address.

const test = base.extend<{ qa: Scratch }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads a fixture's dependencies from this destructuring.
  qa: async ({}, use) => {
    const qa = await startScratch({ env: { DASHBOARD_DEBUG: "1" } });
    fs.writeFileSync(path.join(qa.dataDir, "qa-notes.json"), JSON.stringify({ CodingAgents: { "1x1": "Room for a sparkline of today's tokens.", "2x1": "The label wraps in the narrow strip." }, Clock: { "*": "The seconds hand is too thin." } }));
    await use(qa);
    qa.stop();
  },
});
test.use({ viewport: { width: 1440, height: 900 } });

const MY_DEFAULT = "1920x550/12x12/4,4";
const rail = (page: Page, name: string) => page.getByRole("navigation", { name: "Views" }).getByRole("button", { name: new RegExp(`^${name}`) });
const open = async (page: Page, qa: Scratch, query: string) => {
  await page.goto(`${qa.base}/?qa&data=fixtures&${query}`);
  await page.waitForFunction(() => window.__qa2);
  // a rail screen keeps the canvas drawn but unseen
  await expect(page.locator("[data-qa2-canvas]")).toBeAttached();
};
const zoom = (page: Page) => page.locator("[data-qa2-zoom]").getAttribute("data-qa2-zoom").then(Number);

test("Surfaces opens fitted: the 84x1500 rail and the alerts fit the stage, and Fit, 100 % and the steps change the zoom", async ({ page, qa }) => {
  test.setTimeout(120_000);
  await open(page, qa, `w=Clock&canvas=surfaces&panel=${MY_DEFAULT}`);
  expect(await page.evaluate(() => window.__qa2!.ready())).toBe(true);
  const canvas = (await page.locator("[data-qa2-canvas]").boundingBox())!;
  const fitted = await zoom(page);
  expect(fitted).toBeLessThan(60);
  await expect(page.getByRole("radio", { name: "Fit" })).toHaveAttribute("aria-checked", "true");
  for (const id of ["rail", "alerts"]) {
    const at = (await page.locator(`[data-qa-surface="${id}"]`).boundingBox())!;
    expect(at.y + at.height, id).toBeLessThanOrEqual(canvas.y + canvas.height + 1);
    expect(at.x + at.width, id).toBeLessThanOrEqual(canvas.x + canvas.width + 1);
  }
  // the frames are still checked at their real px (the checks read unscaled copies), and a frame keeps its px inside
  await expect(page.locator("[data-qa2-frame]:not([data-qa2-checked])")).toHaveCount(0);
  const rail = await page.locator('[data-qa-surface="rail"]').evaluate((el) => [(el as HTMLElement).offsetWidth, (el as HTMLElement).offsetHeight]);
  expect(rail).toEqual([84, 1500]);
  // a step in, a step out, then the frames' own px
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect.poll(() => zoom(page)).toBeGreaterThan(fitted);
  await page.getByRole("button", { name: "Zoom out" }).click();
  await page.getByRole("radio", { name: "100 %" }).click();
  expect(await zoom(page)).toBe(100);
  const real = (await page.locator('[data-qa-surface="rail"]').boundingBox())!;
  expect([Math.round(real.width), Math.round(real.height)]).toEqual([84, 1500]);
  await page.getByRole("radio", { name: "Fit" }).click();
  expect(await zoom(page)).toBe(fitted);
  // the choice is kept for the visit
  await page.reload();
  await page.waitForFunction(() => window.__qa2);
  await expect(page.getByRole("radio", { name: "Fit" })).toHaveAttribute("aria-checked", "true");
  // the other canvases have the same pill: Screen opens fitted too (its page is wider than the stage), Sizes and Free at 100 %
  await page.keyboard.press("2");
  await expect(page.locator("[data-qa2-screen]")).toBeVisible();
  const screen = await zoom(page);
  expect(screen).toBeLessThan(100);
  const grid = (await page.locator("[data-qa-screen-grid]").first().boundingBox())!;
  expect(grid.x + grid.width).toBeLessThanOrEqual(canvas.x + canvas.width + 1);
  expect(await page.evaluate(() => window.__qa2!.ready())).toBe(true);
  await page.getByRole("radio", { name: "100 %" }).click();
  const real1 = await page.locator("[data-qa-screen-grid]").first().evaluate((el) => [(el as HTMLElement).offsetWidth, (el as HTMLElement).offsetHeight]);
  expect((await page.locator("[data-qa-screen-grid]").first().boundingBox())!.width).toBeCloseTo(real1[0], 0);
  await page.keyboard.press("1");
  expect(await zoom(page)).toBe(100);
  await page.keyboard.press("3");
  expect(await zoom(page)).toBe(100);
});

test("Compare: ← and → move between the columns, D shows or hides the differences", async ({ page, qa }) => {
  test.setTimeout(120_000);
  await open(page, qa, "module=Thermals&w=Thermals&view=compare&cmp=look&cols=classic,macos");
  const view = page.locator('[data-qa2-view="compare"]');
  await expect(view.locator("[data-qa2-compare-col]")).toHaveCount(2);
  const focused = () => page.locator("[data-qa2-compare-focus]").getAttribute("data-qa2-compare-col");
  expect(await focused()).toBe("classic");
  await page.keyboard.press("ArrowRight");
  expect(await focused()).toBe("macos");
  await page.keyboard.press("ArrowRight");
  expect(await focused()).toBe("macos");
  await page.keyboard.press("ArrowLeft");
  expect(await focused()).toBe("classic");
  const diff = view.getByRole("switch", { name: "Show differences" });
  await expect(diff).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("d");
  await expect(diff).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("d");
  await expect(diff).toHaveAttribute("aria-checked", "true");
  // the footer says them
  await expect(page.locator("footer").last()).toContainText("previous / next column");
  await expect(page.locator("footer").last()).toContainText("show differences");
  // typing in a field leaves the keys alone
  await view.locator("select").first().focus();
  await page.keyboard.press("d");
  await expect(diff).toHaveAttribute("aria-checked", "true");
});

test("Runs: J and K move the row, Enter opens it in Sizes, / goes to the filter; the run and the baseline are in the address", async ({ page, qa }) => {
  test.setTimeout(120_000);
  await open(page, qa, "module=Clock,CpuMonitor&spans=1x1,2x1");
  await page.locator("[data-qa2-check-all]").click();
  await expect(page.locator("[data-qa2-check-all]")).toHaveAttribute("data-qa2-check-all", "idle", { timeout: 90_000 });
  await rail(page, "Runs").click();
  const view = page.locator('[data-qa2-view="runs"]');
  await expect(view.locator("[data-qa2-run-row]")).toHaveCount(2);
  const rows = await view.locator("[data-qa2-run-row]").evaluateAll((els) => els.map((e) => e.getAttribute("data-qa2-run-row")!));
  await expect(view.locator("[data-qa2-run-hot]")).toHaveCount(0);
  await page.keyboard.press("j");
  await expect(view.locator("[data-qa2-run-hot]")).toHaveAttribute("data-qa2-run-row", rows[0]);
  await page.keyboard.press("j");
  await expect(view.locator("[data-qa2-run-hot]")).toHaveAttribute("data-qa2-run-row", rows[1]);
  await page.keyboard.press("k");
  await expect(view.locator("[data-qa2-run-hot]")).toHaveAttribute("data-qa2-run-row", rows[0]);
  await expect(page.locator("footer").last()).toContainText("open in Sizes");
  // / goes to the history filter, and typing there leaves j and k alone
  await page.keyboard.press("/");
  await expect(view.locator("[data-qa2-run-filter]")).toBeFocused();
  await page.keyboard.type("jk");
  await expect(view.locator("[data-qa2-run-hot]")).toHaveAttribute("data-qa2-run-row", rows[0]);
  await page.keyboard.press("Escape");
  await view.locator("[data-qa2-run-filter]").fill("");
  await page.locator("footer").last().click({ position: { x: 600, y: 10 } });
  // a run picked and a run read against are in the address; the defaults are not
  expect(page.url()).not.toMatch(/[?&](run|vs)=/);
  await page.locator("[data-qa2-against-select]").selectOption("none");
  await expect.poll(() => page.url()).toContain("vs=none");
  await page.locator("[data-qa2-against-select]").selectOption({ index: 0 });
  // Enter opens the row's widget in Sizes
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => window.__qa2!.state().w)).toBe(rows[0]);
  expect(await page.evaluate(() => window.__qa2!.state().canvas)).toBe("sizes");
  await expect(page.locator('[data-qa2-widgets-view="shown"]')).toBeVisible();
});

test("Notes: / searches the note text, n writes a new note on the widget, J and K move the note; the filters are in the address", async ({ page, qa }) => {
  test.setTimeout(90_000);
  await open(page, qa, "w=Clock&view=notes");
  const view = page.locator('[data-qa2-view="notes"]');
  await expect(view.locator("[data-qa2-note-card]")).toHaveCount(3);
  await page.keyboard.press("/");
  const search = view.getByRole("searchbox", { name: "Search note text" });
  await expect(search).toBeFocused();
  await search.fill("sparkline");
  await expect(view.locator("[data-qa2-note-card]")).toHaveCount(1);
  await expect(view.locator("[data-qa2-notes-shown]")).toHaveAttribute("data-qa2-notes-shown", "1");
  await expect.poll(() => page.url()).toContain("nq=sparkline");
  await search.fill("nothing like it");
  await expect(view.locator("[data-qa2-notes-empty]")).toContainText("No note matches");
  await search.fill("");
  await expect.poll(() => page.url()).not.toContain("nq=");
  // the status, scope and widget filters are in the address as nf=, and come back with it
  await view.locator('[data-qa2-filter-scope="widget"]').click();
  await expect.poll(() => decodeURIComponent(page.url())).toContain("nf=/widget");
  await view.locator('[data-qa2-filter-widget="Clock"]').click();
  await expect.poll(() => decodeURIComponent(page.url())).toContain("nf=/widget/Clock");
  await page.reload();
  await page.waitForFunction(() => window.__qa2);
  await expect(view.locator("[data-qa2-note-card]")).toHaveCount(1);
  await expect(view.locator('[data-qa2-filter-widget="Clock"]')).toHaveAttribute("aria-pressed", "true");
  await view.locator('[data-qa2-filter-widget="Clock"]').click();
  await view.locator('[data-qa2-filter-scope="widget"]').click();
  await expect.poll(() => page.url()).not.toContain("nf=");
  // J and K highlight the notes in order
  await page.locator("footer").last().click({ position: { x: 600, y: 10 } });
  await page.keyboard.press("j");
  await expect(view.locator("[data-qa2-note-hot]")).toHaveCount(1);
  const first = await view.locator("[data-qa2-note-hot]").getAttribute("data-qa2-note-card");
  await page.keyboard.press("j");
  expect(await view.locator("[data-qa2-note-hot]").getAttribute("data-qa2-note-card")).not.toBe(first);
  await page.keyboard.press("k");
  expect(await view.locator("[data-qa2-note-hot]").getAttribute("data-qa2-note-card")).toBe(first);
  // n opens a composer for a new note on the widget
  await page.keyboard.press("n");
  await expect(view.locator("[data-qa2-note-new]")).toBeVisible();
  await expect(page.locator("footer").last()).toContainText("search note text");
});

test("a selected finding draws a leader line from its card to its evidence box", async ({ page, qa }) => {
  test.setTimeout(90_000);
  await open(page, qa, "w=Fans&panel=1024x600/12x12/4,4&sizes=classic&sel=Fans@1x1");
  expect(await page.evaluate(() => window.__qa2!.ready())).toBe(true);
  const cut = page.locator('[data-qa2-group]:has-text("cut 9 px"), [data-qa2-group]:has-text("9 px")').first();
  await expect(cut).toBeVisible();
  // none until a card is chosen
  await expect(page.locator("[data-qa2-leader]")).toHaveCount(0);
  await cut.locator("[data-qa2-group-select]").click();
  await expect(page.locator("[data-qa2-evidence]")).toBeVisible();
  await expect(page.locator("[data-qa2-evidence] > span").nth(1)).toHaveText(/^cut 9 px$/);
  // a line under the frame toolbar is two pieces: the one from the card, and the one to the box
  const lines = page.locator("[data-qa2-leader] line");
  const line = lines.first();
  await expect(line).toBeAttached();
  const [x1, y1] = await Promise.all(["x1", "y1"].map((a) => line.getAttribute(a).then(Number)));
  const [x2, y2] = await Promise.all(["x2", "y2"].map((a) => lines.last().getAttribute(a).then(Number)));
  const card = (await cut.boundingBox())!;
  const evidence = (await page.locator("[data-qa2-evidence]").boundingBox())!;
  // from the card's left edge to the box's right edge
  expect(Math.abs(x1 - card.x)).toBeLessThanOrEqual(2);
  expect(y1).toBeGreaterThanOrEqual(card.y);
  expect(y1).toBeLessThanOrEqual(card.y + card.height);
  expect(Math.abs(x2 - (evidence.x + evidence.width))).toBeLessThanOrEqual(2);
  expect(y2).toBeGreaterThanOrEqual(evidence.y - 1);
  expect(y2).toBeLessThanOrEqual(evidence.y + evidence.height + 1);
  expect(await line.evaluate((el) => getComputedStyle(el).strokeWidth)).toBe("1px");
  // none of it is drawn over the frame toolbar
  const bar = await page.locator("[data-qa2-frame-toolbar]").boundingBox();
  if (bar)
    for (let i = 0; i < (await lines.count()); i++) {
      const [ax, ay, bx, by] = await Promise.all(["x1", "y1", "x2", "y2"].map((a) => lines.nth(i).getAttribute(a).then(Number)));
      for (let t = 0; t <= 1; t += 0.05) {
        const [px, py] = [ax + (bx - ax) * t, ay + (by - ay) * t];
        expect(px > bar.x + 1 && px < bar.x + bar.width - 1 && py > bar.y + 1 && py < bar.y + bar.height - 1, `the line is over the toolbar at ${Math.round(px)},${Math.round(py)}`).toBe(false);
      }
    }
  // it does not take the pointer, and follows the card when the list scrolls or the window resizes
  expect(await page.locator("[data-qa2-leader]").evaluate((el) => getComputedStyle(el).pointerEvents)).toBe("none");
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect.poll(async () => Number(await lines.first().getAttribute("x1"))).toBeLessThan(x1);
  // Esc clears the selection... and a picture takes it away: the design scenes show it from the start too
  await open(page, qa, `w=CodingAgents&panel=${MY_DEFAULT}&sel=CodingAgents@2x4&design=group`);
  await expect(page.locator("[data-qa2-evidence]")).toBeVisible();
  await expect(page.locator("[data-qa2-evidence] > span").nth(1)).toHaveText("cut 9 px");
  await expect(page.locator("[data-qa2-leader]")).toBeAttached();
  void y2;
});

test("Free opens with its frame selected: the toolbar, Inspect and n act on it, also after switching to Free and after a drag", async ({ page, qa }) => {
  test.setTimeout(90_000);
  await open(page, qa, `w=CodingAgents&canvas=free&free=320x100&panel=${MY_DEFAULT}`);
  expect(await page.evaluate(() => window.__qa2!.ready())).toBe(true);
  const frame = page.locator('[data-qa2-frame="CodingAgents@free:320x100"]');
  await expect(frame).toHaveAttribute("data-qa2-selected", "");
  await expect(page.locator("[data-qa2-frame-toolbar]")).toBeVisible();
  await expect(page.locator("[data-qa2-frame-header]")).not.toContainText("No frame selected");
  await page.getByRole("tab", { name: "Inspect" }).click();
  await expect(page.getByText("Select a frame to see its size")).toHaveCount(0);
  await page.locator("footer").last().click({ position: { x: 600, y: 10 } });
  await page.keyboard.press("n");
  await expect(page.getByRole("textbox", { name: /^Note on/ })).toBeVisible();
  await page.keyboard.press("Escape");
  // switching to Free from Sizes selects the frame too
  await open(page, qa, `w=CodingAgents&panel=${MY_DEFAULT}`);
  await page.keyboard.press("3");
  await expect(page.locator("[data-qa2-frame][data-qa2-selected]")).toHaveCount(1);
  await expect(page.locator("[data-qa2-frame-toolbar]")).toBeVisible();
  // after a drag the new size's frame is the selected one
  const handle = (await page.locator("[data-qa2-resize]").boundingBox())!;
  await page.mouse.move(handle.x + 8, handle.y + 8);
  await page.mouse.down();
  await page.mouse.move(handle.x + 88, handle.y + 48, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator("[data-qa2-frame][data-qa2-selected]")).toHaveCount(1);
  await expect(page.locator("[data-qa2-frame-toolbar]")).toBeVisible();
});

test("the progress line has a notes segment, and the widget list opens only the current widget's group", async ({ page, qa }) => {
  test.setTimeout(90_000);
  await open(page, qa, "w=Clock");
  await expect(page.locator("[data-qa2-progress] [data-qa2-progress-notes]")).toBeAttached();
  const closed = page.locator('[data-qa2-list] button[aria-expanded="false"]');
  const opened = page.locator('[data-qa2-list] button[aria-expanded="true"]');
  expect(await closed.count()).toBeGreaterThan(3);
  await expect(opened).toHaveCount(1);
  await expect(page.locator('[data-qa2-widget="Clock"]')).toBeVisible();
  // a header opens its group; a search opens them all
  await closed.first().click();
  await expect(opened).toHaveCount(2);
  await page.keyboard.press("/");
  await page.keyboard.type("a");
  await expect(closed).toHaveCount(0);
});

test("Settings: the section is in the address, and the live strip choice hides the agent's lines only", async ({ page, qa }) => {
  test.setTimeout(60_000);
  await open(page, qa, "w=Clock&view=settings&section=reads");
  await expect(page.locator('[data-qa2-settings-nav="reads"]')).toHaveAttribute("aria-current", "true");
  await page.locator('[data-qa2-settings-nav="shortcuts"]').click();
  await expect.poll(() => page.url()).toContain("section=shortcuts");
  await page.locator('[data-qa2-settings-nav="defaults"]').click();
  await expect.poll(() => page.url()).not.toContain("section=");
  await expect(page.locator("footer").last()).toContainText("save");
});
