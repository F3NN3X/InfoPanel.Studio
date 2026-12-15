import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, manifest, test } from "./fixtures";
import type { Scratch } from "../../tools/perf/scratch.mjs";

// Run setup again, to a browser studio: the request is held by the server (POST /api/control/setup) until a studio takes it,
// so a studio that is open, one that opens later and Help's own button all reach the same one-use setup. The app window
// (native), a cold start and Edge's app mode are the desktop specs' and a manual check's (tests/desktop).

const write = { "Content-Type": "application/json", "X-Dashboard-Control": "1" };
const closeSetup = (page: Page) => page.getByRole("button", { name: "Close setup" });

async function loadStudio(page: Page, scratch: Scratch): Promise<void> {
  const local = fs.readFileSync(path.join(scratch.dataDir, "config.json"), "utf8");
  // A returning browser: its local copy already names the fake Data API, so the first-run setup does not open by itself.
  await page.addInitScript((value) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("infopanel-dashboard:config:v1", value);
  }, local);
  await page.goto(`${scratch.base}/?studio=1&profile=${manifest.profiles.light}`);
}

async function edit(page: Page): Promise<void> {
  await page.getByRole("navigation", { name: "Studio views" }).getByRole("button", { name: /^Edit / }).click();
  await page.locator(`[data-zone-id="${manifest.zones.light[1]}"]`).waitFor();
}

async function openStudio(page: Page, scratch: Scratch): Promise<void> {
  await loadStudio(page, scratch);
  await edit(page);
}

const request = async (page: Page, scratch: Scratch) =>
  (await page.request.post(`${scratch.base}/api/control/setup`, { headers: write, data: { action: "request", kind: "browser" } })).json() as Promise<{ id: string }>;

test("an open studio opens the setup once, and a reload does not open it again", async ({ page, scratch }) => {
  await openStudio(page, scratch);
  await expect(closeSetup(page)).toHaveCount(0);
  const { id } = await request(page, scratch);
  await expect(closeSetup(page)).toBeVisible();
  const state = await page.request.get(`${scratch.base}/api/control/setup?id=${id}`);
  expect((await state.json()).state).toBe("consumed");
  await closeSetup(page).click();
  await page.reload();
  await edit(page);
  await expect(closeSetup(page)).toHaveCount(0);
});

test("a studio that opens after the request still gets it", async ({ page, scratch }) => {
  await page.request.post(`${scratch.base}/api/control/setup`, { headers: write, data: { action: "request", kind: "browser" } });
  await loadStudio(page, scratch);
  await expect(closeSetup(page)).toBeVisible();
});

test("two open studios open one setup between them", async ({ page, context, scratch }) => {
  await openStudio(page, scratch);
  const other = await context.newPage();
  await openStudio(other, scratch);
  await request(page, scratch);
  await expect.poll(async () => (await closeSetup(page).count()) + (await closeSetup(other).count())).toBe(1);
  // Nothing opens the second one later.
  await page.waitForTimeout(1500);
  expect((await closeSetup(page).count()) + (await closeSetup(other).count())).toBe(1);
});

test("a request for the app window is not taken by a browser studio", async ({ page, scratch }) => {
  await openStudio(page, scratch);
  const sent = await page.request.post(`${scratch.base}/api/control/setup`, { headers: write, data: { action: "request", kind: "native" } });
  const { id } = (await sent.json()) as { id: string };
  await page.waitForTimeout(1000);
  await expect(closeSetup(page)).toHaveCount(0);
  expect(((await (await page.request.get(`${scratch.base}/api/control/setup?id=${id}`)).json()) as { state: string }).state).toBe("pending");
});

test("Help's Run setup again reaches the studio and says the setup opened", async ({ page, context, scratch }) => {
  await openStudio(page, scratch);
  const help = await context.newPage();
  await help.goto(`${scratch.base}/help.html`);
  await help.getByRole("button", { name: "Run setup again" }).click();
  await expect(closeSetup(page)).toBeVisible();
  await expect(help.getByText("The setup opened in Studio.")).toBeVisible();
});
