import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { startScratch, type Scratch } from "../../tools/perf/scratch.mjs";
import { expect, test as base } from "./fixtures";

// Widget QA's parity with its approved designs, batch 2: Free's header, size tag, snap guides and findings diff; the Surfaces and Zones lists;
// the tool rail's Hand, Zoom and Measure; Compare's way back; the Agent tab's thread and composer. With QA_SHOTS=<folder> each also keeps a picture.

const test = base.extend<{ qa: Scratch }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads a fixture's dependencies from this destructuring.
  qa: async ({}, use) => {
    const qa = await startScratch({ env: { DASHBOARD_DEBUG: "1" } });
    fs.writeFileSync(path.join(qa.dataDir, "qa-notes.json"), JSON.stringify({ CodingAgents: { "1x1": "Room for a sparkline of today's tokens." } }));
    await use(qa);
    qa.stop();
  },
});
test.use({ viewport: { width: 1440, height: 900 } });

const MY_DEFAULT = "1920x1080/12x6";
const shot = async (page: Page, name: string) => {
  const dir = process.env.QA_SHOTS;
  if (dir) await page.screenshot({ path: path.join(dir, `${name}.png`) });
};
const open = async (page: Page, qa: Scratch, query: string) => {
  await page.goto(`${qa.base}/?qa&data=fixtures&${query}`);
  await page.waitForFunction(() => window.__qa2);
  // a rail screen keeps the canvas drawn but unseen
  await expect(page.locator("[data-qa2-canvas]")).toBeAttached();
};
const size = (page: Page, axis: "w" | "h") => page.locator(`[data-qa2-free-size="${axis}"]`);

test("Free: a header with W × H, the minimum, Fit, Common sizes, Reset and Add to spans", async ({ page, qa }) => {
  test.setTimeout(120_000);
  await open(page, qa, `w=CodingAgents&canvas=free&free=480x320&panel=${MY_DEFAULT}`);
  expect(await page.evaluate(() => window.__qa2!.ready())).toBe(true);
  const header = page.locator("[data-qa2-free-header]");
  await expect(header).toBeVisible();
  await expect(size(page, "w")).toHaveValue("480");
  await expect(size(page, "h")).toHaveValue("320");
  await expect(header.locator("[data-qa2-free-min]")).toContainText("Minimum");
  await expect(page.locator("[data-qa2-free-hint]")).toContainText("Shift snaps to cells");
  await shot(page, "free-header");
  // Common
  await header.getByRole("button", { name: "800×480" }).click();
  await expect(page).toHaveURL(/free=800x480/);
  await expect(size(page, "w")).toHaveValue("800");
  // typing a size
  await size(page, "w").fill("640");
  await size(page, "w").press("Enter");
  await expect(page).toHaveURL(/free=640x480/);
  // Fit snaps to the cells of the nearest span
  await header.getByRole("button", { name: /^Fit \d+×\d+$/ }).click();
  const fit = new URL(page.url()).searchParams.get("free")!;
  expect(fit).not.toBe("640x480");
  // Reset goes back to the widget's own size
  await header.getByRole("button", { name: "Reset" }).click();
  expect(new URL(page.url()).searchParams.get("free")).not.toBe(fit);
  // Add to spans: Sizes then draws that span
  await header.getByRole("button", { name: /^Add \d+×\d+ to spans$/ }).click();
  await expect(page).toHaveURL(/spans=/);
  const spans = new URL(page.url()).searchParams.get("spans")!;
  expect(spans.split(",").length).toBeGreaterThan(1);
  await page.keyboard.press("1");
  await expect(page.locator("[data-qa2-frame]")).toHaveCount(spans.split(",").length);
});

test("Free: the size tag while dragging, Shift's cell grid and ghost, Alt from the centre", async ({ page, qa }) => {
  test.setTimeout(120_000);
  await open(page, qa, `w=CodingAgents&canvas=free&free=320x200&panel=${MY_DEFAULT}`);
  expect(await page.evaluate(() => window.__qa2!.ready())).toBe(true);
  const handle = (await page.locator("[data-qa2-resize]").boundingBox())!;
  await page.mouse.move(handle.x + 8, handle.y + 8);
  await page.mouse.down();
  await page.mouse.move(handle.x + 88, handle.y + 60, { steps: 4 });
  await expect(page.locator("[data-qa2-free-tag]")).toContainText(/\d+×\d+ · snaps to \d+×\d+ \(\d+×\d+\)/);
  await expect(page.locator("[data-qa2-free-grid]")).toHaveCount(0);
  await page.keyboard.down("Shift");
  await page.mouse.move(handle.x + 90, handle.y + 62, { steps: 2 });
  await expect(page.locator("[data-qa2-free-grid]")).toBeVisible();
  await expect(page.locator("[data-qa2-free-ghost]")).toBeVisible();
  await shot(page, "free-drag-shift");
  await page.keyboard.up("Shift");
  await page.mouse.up();
  await expect(page.locator("[data-qa2-free-tag]")).toHaveCount(0);
  // Alt: the frame grows by twice the pointer's way, and keeps its centre
  const [w0, h0] = [Number(await size(page, "w").inputValue()), Number(await size(page, "h").inputValue())];
  const h2 = (await page.locator("[data-qa2-resize]").boundingBox())!;
  await page.keyboard.down("Alt");
  await page.mouse.move(h2.x + 8, h2.y + 8);
  await page.mouse.down();
  await page.mouse.move(h2.x + 58, h2.y + 8, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  expect(Number(await size(page, "w").inputValue())).toBeGreaterThan(w0 + 60);
  expect(Number(await size(page, "h").inputValue())).toBe(h0);
});

test("Free: findings badged new and gone against the size checked before, and where it breaks", async ({ page, qa }) => {
  test.setTimeout(180_000);
  await open(page, qa, `w=CodingAgents&canvas=free&free=320x240&panel=${MY_DEFAULT}`);
  expect(await page.evaluate(() => window.__qa2!.ready())).toBe(true);
  await expect(page.locator("[data-qa2-free-breaks]")).toContainText("only the sizes checked");
  const header = page.locator("[data-qa2-free-header]");
  // a size that breaks: its findings are new against the one before
  await size(page, "w").fill("640");
  await size(page, "w").press("Enter");
  await size(page, "h").fill("400");
  await size(page, "h").press("Enter");
  expect(await page.evaluate(() => window.__qa2!.ready())).toBe(true);
  await expect.poll(() => page.locator("[data-qa2-group]").count()).toBeGreaterThan(0);
  await expect(page.locator("[data-qa2-group] [data-qa2-new]").first()).toBeVisible();
  await expect(page.locator("[data-qa2-free-breaks]")).toContainText("seen up to");
  await shot(page, "free-new");
  // back to the size before: what was found is gone
  await header.getByRole("button", { name: "320×240" }).click();
  expect(await page.evaluate(() => window.__qa2!.ready())).toBe(true);
  await expect(page.locator("[data-qa2-free-gone]")).toBeVisible();
});

test("Surfaces: a list by kind with status shapes selects a surface frame; Check surfaces; the note in the card; a way back", async ({ page, qa }) => {
  test.setTimeout(180_000);
  await open(page, qa, `w=Clock&canvas=surfaces&panel=${MY_DEFAULT}`);
  expect(await page.evaluate(() => window.__qa2!.ready())).toBe(true);
  const list = page.locator('[data-qa2-frame-list="surfaces"]');
  await expect(list).toBeVisible();
  for (const kind of ["Page rail", "Alerts", "Toast", "Island"]) await expect(list.locator(`[data-qa2-frame-group="${kind}"]`)).toBeVisible();
  await expect(list.locator("[data-qa2-frame-row]")).toHaveCount(13);
  await expect(page.getByRole("button", { name: "Check surfaces" })).toBeVisible();
  await expect(page.locator("[data-qa2-surfaces-note]")).toHaveText("Checked once for the app, not per widget.");
  await list.locator('[data-qa2-frame-row*="surface:alerts"]').click();
  await expect(page.locator('[data-qa2-frame*="surface:alerts"]')).toHaveAttribute("data-qa2-selected", "");
  await expect(list.locator('[data-qa2-frame-row*="surface:alerts"]')).toHaveAttribute("aria-current", "true");
  await page.getByRole("tab", { name: "Inspect" }).click();
  await expect(page.locator("[data-qa2-inspector]")).toContainText("Surface");
  await expect(page.locator("[data-qa2-inspector]")).toContainText("alerts");
  await shot(page, "surfaces-list");
  await list.locator("[data-qa2-list-back]").click();
  await expect(page.locator('[data-qa2-widget="Clock"]')).toBeVisible();
});

test("Screen: Zones on this page lists the zones with their widget and span, and selects one", async ({ page, qa }) => {
  test.setTimeout(180_000);
  await open(page, qa, "canvas=screen&layout=my-default&panel=1920x550/12x12/4,4");
  expect(await page.evaluate(() => window.__qa2!.ready())).toBe(true);
  const list = page.locator('[data-qa2-frame-list="zones"]');
  await expect(list).toBeVisible();
  await expect(list).toContainText("Zones on this page");
  const rows = list.locator("[data-qa2-frame-row]");
  await expect.poll(() => rows.count()).toBeGreaterThan(1);
  const key = (await rows.nth(1).getAttribute("data-qa2-frame-row"))!;
  await rows.nth(1).click();
  await expect(page.locator(`[data-qa2-frame="${key}"]`).first()).toBeAttached();
  await expect(rows.nth(1)).toHaveAttribute("aria-current", "true");
  await expect(page).toHaveURL(new RegExp(`sel=${encodeURIComponent(key).replace(/%40/g, "(@|%40)")}`));
  await shot(page, "screen-zones");
});

test("tools: Hand pans the canvas, Zoom steps its zoom, Measure reads px between two points", async ({ page, qa }) => {
  test.setTimeout(120_000);
  await open(page, qa, `w=Clock&canvas=surfaces&panel=${MY_DEFAULT}`);
  expect(await page.evaluate(() => window.__qa2!.ready())).toBe(true);
  const zoom = () => page.locator("[data-qa2-zoom]").getAttribute("data-qa2-zoom").then(Number);
  const tool = (id: string) => page.locator(`[data-qa2-tools] button[data-qa2-tool="${id}"]`);
  // Zoom: a click steps in, Alt-click steps out
  await page.keyboard.press("z");
  await expect(tool("zoom")).toHaveAttribute("aria-pressed", "true");
  const fitted = await zoom();
  const stage = (await page.locator("[data-qa2-tool-layer]").boundingBox())!;
  await page.mouse.click(stage.x + 400, stage.y + 300);
  await expect.poll(zoom).toBeGreaterThan(fitted);
  const stepped = await zoom();
  await page.keyboard.down("Alt");
  await page.mouse.click(stage.x + 400, stage.y + 300);
  await page.keyboard.up("Alt");
  await expect.poll(zoom).toBeLessThan(stepped);
  // Hand: at 100 % the rail is taller than the stage, and a drag scrolls it
  await page.getByRole("radio", { name: "100 %" }).click();
  // a click in the zoom pill leaves the focus in a radio group, which keeps its keys
  await page.locator("footer").last().click({ position: { x: 600, y: 10 } });
  await page.keyboard.press("h");
  await expect(tool("hand")).toHaveAttribute("aria-pressed", "true");
  const canvas = page.locator("[data-qa2-canvas]");
  expect(await canvas.evaluate((el) => el.scrollTop)).toBe(0);
  await page.mouse.move(stage.x + 600, stage.y + 400);
  await page.mouse.down();
  await page.mouse.move(stage.x + 560, stage.y + 250, { steps: 5 });
  await page.mouse.up();
  expect(await canvas.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
  // Measure: a drag of 100 px right and 50 down reads on the frame, in px at the zoom
  await page.keyboard.press("m");
  await expect(tool("measure")).toHaveAttribute("aria-pressed", "true");
  await page.mouse.move(stage.x + 300, stage.y + 300);
  await page.mouse.down();
  await page.mouse.move(stage.x + 400, stage.y + 350, { steps: 4 });
  await page.mouse.up();
  const read = page.locator("[data-qa2-measure]");
  await expect(read).toHaveAttribute("data-qa2-measure-dx", "100");
  await expect(read).toHaveAttribute("data-qa2-measure-dy", "50");
  await expect(read).toContainText("112 px · 100 × 50");
  await shot(page, "measure");
  // Esc puts the tool down, and V selects
  await page.keyboard.press("Escape");
  await expect(tool("select")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("h");
  await page.keyboard.press("v");
  await expect(tool("select")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-qa2-tool-layer]")).toHaveCount(0);
});

test("Compare: Back to Sizes returns to the Sizes canvas", async ({ page, qa }) => {
  test.setTimeout(120_000);
  await open(page, qa, `w=Clock&panel=${MY_DEFAULT}&view=compare&cmp=look&cols=classic,macos`);
  await expect(page.locator("[data-qa2-view=compare]")).toBeVisible();
  await page.locator("[data-qa2-compare-back]").click();
  await expect(page.locator("[data-qa2-widgets-view]")).toHaveAttribute("data-qa2-widgets-view", "shown");
  expect(page.url()).not.toContain("view=compare");
  await expect(page.locator('[data-qa2-canvas="sizes"]')).toBeVisible();
});

test("Agent tab: a thread with an inline composer that sends to the inbox, and the Agent screen counts calls", async ({ page, qa }) => {
  test.setTimeout(120_000);
  await open(page, qa, `w=Clock&panel=${MY_DEFAULT}`);
  await expect(page.locator("[data-qa2-relay]")).toHaveAttribute("data-qa2-relay", "open");
  await page.getByRole("tab", { name: /^Agent/ }).click();
  const tab = page.locator("[data-qa2-agent-tab]");
  await expect(tab.locator("[data-qa2-thread]")).toBeVisible();
  const box = tab.getByRole("textbox", { name: "Message to the agent" });
  await box.fill("The seconds hand clips at 1x1.");
  await tab.locator("[data-qa2-agent-composer-send]").click();
  await expect(tab.locator("[data-qa2-agent-composer-said]")).toContainText("Sent");
  await expect(tab.locator('[data-qa2-thread-entry="sent"]')).toContainText("The seconds hand clips at 1x1.");
  await expect(tab.locator('[data-qa2-thread-entry="sent"]')).toHaveAttribute("data-qa2-recent", "unread");
  // the inbox holds it, with the page's context; the agent reading it turns it to read in the thread
  const mcp = async (name: string) => ((await (await fetch(`${qa.base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: {} } }) })).json()) as { result: { content: { text: string }[] } }).result.content[0].text;
  const read = await mcp("qa_inbox");
  expect(read).toContain("The seconds hand clips at 1x1.");
  expect(read).toContain("Widget QA");
  await expect(tab.locator('[data-qa2-thread-entry="sent"]')).toHaveAttribute("data-qa2-recent", "read");
  await expect(tab.locator('[data-qa2-thread-entry="activity"]').first()).toBeVisible();
  await shot(page, "agent-thread");
  // the Agent screen: calls per tool since this page opened
  await page.getByRole("navigation", { name: "Views" }).getByRole("button", { name: /^Agent/ }).click();
  await expect(page.locator('[data-qa2-view="agent"] [data-qa2-tool="qa_inbox"] [data-qa2-tool-calls]')).toHaveAttribute("data-qa2-tool-calls", "1");
  await expect(page.locator('[data-qa2-view="agent"] [data-qa2-tool="qa_open"] [data-qa2-tool-calls]')).toHaveAttribute("data-qa2-tool-calls", "0");
});

test("the canvas header has the Panel readout, a note bubble marks a noted frame, and Notes says its size", async ({ page, qa }) => {
  test.setTimeout(120_000);
  await open(page, qa, `w=CodingAgents&panel=${MY_DEFAULT}`);
  await expect(page.locator("[data-qa2-panel-readout]")).toHaveText(/^1920×1080 · 12×6 → \d+×\d+$/);
  const bubble = page.locator('[data-qa2-note-bubble="CodingAgents@1x1"]');
  await expect(bubble).toBeAttached();
  await page.locator('[data-qa2-frame="CodingAgents@1x1"] [data-qa2-box]').click();
  await expect(bubble).toContainText("Note on 1×1");
  await expect(bubble).toHaveAttribute("data-qa2-note-sent", "none");
  await page.getByRole("navigation", { name: "Views" }).getByRole("button", { name: /^Notes/ }).click();
  await expect(page.locator("[data-qa2-notes-size]")).toContainText("of 1 MB");
});
