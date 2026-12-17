import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Page, Request } from "@playwright/test";
import { type Scratch, serverCommand } from "../../tools/perf/scratch.mjs";
import { expect, manifest } from "./fixtures";

// What the specs of the studio's saves share: the studio on a scratch server, an edit, and the other writers.

export async function openStudio(page: Page, scratch: Scratch, local = fs.readFileSync(path.join(scratch.dataDir, "config.json"), "utf8")): Promise<void> {
  // A returning browser (as in studio-basics): its local copy already names the fake Data API.
  await page.addInitScript((value) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("infopanel-dashboard:config:v1", value);
  }, local);
  await page.goto(`${scratch.base}/?studio=1&profile=${manifest.profiles.light}`);
  await page.getByRole("navigation", { name: "Studio views" }).getByRole("button", { name: /^Edit / }).click();
  await page.locator(`[data-zone-id="${manifest.zones.light[1]}"]`).waitFor();
}

export const savedText = async (scratch: Scratch) => (await fetch(`${scratch.base}/api/config`)).text();

export async function renameWidget(page: Page, label: string) {
  await page.locator(`[data-zone-id="${manifest.zones.light[1]}"]`).click();
  const name = page.getByLabel("Widget name");
  await name.fill(label);
  await name.press("Enter");
}

export async function saveElsewhere(scratch: Scratch) {
  const copy = JSON.parse(await savedText(scratch));
  copy.profiles[0].name = "Other writer";
  const res = await fetch(`${scratch.base}/api/config`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Dashboard-Config": "1" },
    body: JSON.stringify(copy),
  });
  expect(res.status).toBe(200);
}

export const patchElsewhere = async (scratch: Scratch, patch: unknown) => {
  const res = await fetch(`${scratch.base}/api/config/settings`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "X-Dashboard-Config": "1" },
    body: JSON.stringify(patch),
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { settingsRev: number }).settingsRev;
};

/** Waits until the studio has the server copy in place: from then on Save posts it. */
export async function waitForServerCopy(page: Page) {
  let saved = false;
  const onSaved = (r: Request) => {
    if (r.method() === "POST" && r.url().endsWith("/api/config")) saved = true;
  };
  page.on("requestfinished", onSaved);
  await expect
    .poll(
      async () => {
        await page.keyboard.press("Control+s");
        return saved;
      },
      { timeout: 8000 }
    )
    .toBe(true);
  page.off("requestfinished", onSaved);
}

export const savedGeneral = async (scratch: Scratch) => (JSON.parse(await savedText(scratch)) as { general?: { clock?: string; showSeconds?: boolean } }).general;

/** This page's own draft (the only one in a fresh profile), as stored. */
export const ownDraft = (page: Page) =>
  page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith("infopanel-dashboard:draft:"));
    return key ? (JSON.parse(localStorage.getItem(key) ?? "null") as { config: { general?: { clock?: string } } } | null) : null;
  });

/**
 * Closes the page with its saves failing, so what it leaves is its draft. A save still held by a route when its page
 * closes goes on to the server, so the routes answer what they have first. So does one that only reaches Playwright once the
 * routes are gone: the marker goes out after every save the page sent, so once it is answered the routes have them all.
 */
export async function closeOffline(page: Page) {
  await page.route("**/closing-marker", (route) => route.abort());
  await page.evaluate(async () => {
    const send = window.fetch;
    window.fetch = async () => {
      throw new TypeError("offline during close");
    };
    await send("/closing-marker").catch(() => {});
  });
  await page.unrouteAll({ behavior: "wait" });
  const context = page.context();
  await page.close();
  return context;
}

/** Ends the scratch server and starts another on its port and data: the revisions start anew and no change is kept. */
export async function restartServer(scratch: Scratch) {
  process.kill(scratch.pid);
  await expect.poll(() => fetch(scratch.base).then(() => true, () => false)).toBe(false);
  const home = path.dirname(scratch.configDir);
  const { cmd, args } = serverCommand(process.env);
  const child = spawn(cmd, args, {
    stdio: "ignore",
    windowsHide: true,
    env: {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      INFOPANEL_DATA_DIR: path.join(path.dirname(home), "infopanel"),
      INFOPANEL_STUDIO_CONFIG_DIR: scratch.configDir,
      DASHBOARD_DATA_DIR: scratch.dataDir,
      WEATHER_BASE_URL: scratch.dataApi,
      HOST: "127.0.0.1",
      PORT: new URL(scratch.base).port,
    },
  });
  restarted.push(child);
  await expect.poll(() => fetch(`${scratch.base}/api/config`).then((r) => r.status, () => 0), { timeout: 15_000 }).toBe(200);
}

const restarted: ChildProcess[] = [];

/** For `test.afterEach`: ends the servers `restartServer` started. */
export function stopRestarted(): void {
  for (const child of restarted.splice(0)) child.kill();
}
