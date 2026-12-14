import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, manifest, test } from "./fixtures";
import type { Scratch } from "../../tools/perf/scratch.mjs";

// The studio in a normal browser tab (Open the studio in › Edge app or Default browser): no shell asks it to save
// before it closes, Kiosk view can't resize the tab, and Help is the server's page. The rest of the suite already
// runs the browser studio at ?studio=1.

async function openStudio(page: Page, scratch: Scratch): Promise<void> {
  // A returning browser (as in studio-basics): its local copy already names the fake Data API.
  const local = fs.readFileSync(path.join(scratch.dataDir, "config.json"), "utf8");
  await page.addInitScript((value) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("infopanel-dashboard:config:v1", value);
  }, local);
  await page.goto(`${scratch.base}/?studio=1&profile=${manifest.profiles.light}`);
  await page.getByRole("navigation", { name: "Studio views" }).getByRole("button", { name: /^Edit / }).click();
  await page.locator(`[data-zone-id="${manifest.zones.light[1]}"]`).waitFor();
}

const savedText = async (scratch: Scratch) => (await fetch(`${scratch.base}/api/config`)).text();

test("closing the tab inside the save delay never loses the edit silently", async ({ page, scratch }) => {
  await openStudio(page, scratch);
  await page.locator(`[data-zone-id="${manifest.zones.light[1]}"]`).click();
  const name = page.getByLabel("Widget name");
  await name.fill("Closed tab edit");
  await name.press("Enter");
  let prompted = false;
  page.on("dialog", (dialog) => {
    prompted = dialog.type() === "beforeunload";
    void dialog.accept();
  });
  // Straight away: the 400 ms push hasn't run.
  await page.close({ runBeforeUnload: true });
  await page.waitForEvent("close");
  const saved = (await savedText(scratch)).includes("Closed tab edit");
  expect(prompted || saved, "the edit was neither saved nor the leave prompt shown").toBe(true);
});

test("hiding the tab saves the pending edit at once, and leaving after that doesn't ask", async ({ page, scratch }) => {
  await openStudio(page, scratch);
  // A paused page clock: the edit's own 400 ms push can't run however slow the machine is, so a request after the
  // hide can only be the hide's.
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  await page.locator(`[data-zone-id="${manifest.zones.light[1]}"]`).click();
  const name = page.getByLabel("Widget name");
  await name.fill("Hidden tab edit");
  await name.press("Enter");
  // The edit's own push waits 400 ms; the hide's goes out at once.
  const push = page.waitForRequest((r) => r.method() === "POST" && r.url() === `${scratch.base}/api/config`, { timeout: 2000 });
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await push;
  await expect.poll(() => savedText(scratch), { timeout: 5000 }).toContain("Hidden tab edit");
  // Saved, once the studio has the server's answer: nothing to ask about.
  await expect(page.getByLabel("Unsaved changes")).toHaveCount(0);
  let prompted = false;
  page.on("dialog", (dialog) => {
    prompted = true;
    void dialog.accept();
  });
  await page.close({ runBeforeUnload: true });
  await page.waitForEvent("close");
  expect(prompted).toBe(false);
});

test("Kiosk view opens the kiosk in a window of its own and the studio stays", async ({ page, scratch, context }) => {
  await openStudio(page, scratch);
  // The sidebar's status card holds Live and the Data API in one popover.
  await page.getByRole("complementary", { name: "Studio sidebar" }).getByRole("button", { name: /Data API · /i }).click();
  const button = page.getByRole("button", { name: "Open kiosk view" });
  await expect(button).toHaveAttribute("title", "Opens the kiosk in a separate window");
  const [popup] = await Promise.all([context.waitForEvent("page"), button.click()]);
  await popup.waitForLoadState();
  expect(popup.url()).toContain(`/?kiosk=1&profile=${manifest.profiles.light}`);
  await expect(popup.locator(manifest.kioskZoneSelector).first()).toBeVisible();
  // The studio's tab is still the studio.
  expect(new URL(page.url()).searchParams.get("studio")).toBe("1");
  await expect(page.getByRole("navigation", { name: "Studio views" }).getByRole("button", { name: /^Edit / })).toBeVisible();
});

test("Help opens the server's Help page in a tab", async ({ page, scratch, context }) => {
  await openStudio(page, scratch);
  const [help] = await Promise.all([context.waitForEvent("page"), page.keyboard.press("F1")]);
  await help.waitForLoadState();
  expect(new URL(help.url()).pathname).toBe("/help.html");
  await expect(help.getByRole("heading").first()).toBeVisible();
});

test("a Settings change made in another browser reaches the studio's working copy", async ({ page, scratch }) => {
  await openStudio(page, scratch);
  // The app's Settings window is another browser: its channel can't reach this page, only the server can.
  const patched = await fetch(`${scratch.base}/api/config/settings`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "X-Dashboard-Config": "1" },
    body: JSON.stringify({ general: { clock: "12" } }),
  });
  expect(patched.status).toBe(200);
  // Save writes the working copy to this browser's local copy too: the patch is in it.
  const localClock = () =>
    page.evaluate(() => (JSON.parse(localStorage.getItem("infopanel-dashboard:config:v1") ?? "{}") as { general?: { clock?: string } }).general?.clock);
  await expect
    .poll(
      async () => {
        await page.keyboard.press("Control+s");
        return localClock();
      },
      { timeout: 5000 }
    )
    .toBe("12");
});

test("the preview setting saved from the app reaches a studio in a fresh browser", async ({ page, scratch }) => {
  const saved = await fetch(`${scratch.base}/api/studio-prefs`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", "X-Dashboard-Config": "1" },
    body: JSON.stringify({ "studio.previewData": "frozen" }),
  });
  expect(saved.status).toBe(200);
  await openStudio(page, scratch);
  await expect(page.getByText(/^Frozen · /)).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("studio.previewData"))).toBe("frozen");
});

async function renameWidget(page: Page, label: string) {
  await page.locator(`[data-zone-id="${manifest.zones.light[1]}"]`).click();
  const name = page.getByLabel("Widget name");
  await name.fill(label);
  await name.press("Enter");
}

async function saveElsewhere(scratch: Scratch) {
  const copy = JSON.parse(await savedText(scratch));
  copy.profiles[0].name = "Other writer";
  const res = await fetch(`${scratch.base}/api/config`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Dashboard-Config": "1" },
    body: JSON.stringify(copy),
  });
  expect(res.status).toBe(200);
}

test("a clean reader never echoes its GET, and a later stale edit cannot replace another writer", async ({ page, scratch }) => {
  let posts = 0;
  await page.route("**/api/config", async (route) => {
    if (route.request().method() === "POST") {
      posts++;
      return route.continue();
    }
    const response = await route.fetch();
    await saveElsewhere(scratch);
    await route.fulfill({ response });
  });
  await openStudio(page, scratch);
  await page.clock.install();
  await page.clock.fastForward(1500);
  expect.soft(posts).toBe(0);
  const result = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/api/config"));
  await renameWidget(page, "Stale edit");
  expect((await result).status()).toBe(412);
  expect(await savedText(scratch)).toContain("Other writer");
});

async function interruptSave(page: Page, scratch: Scratch) {
  let failures = 0;
  await page.route("**/api/config", (route) => {
    if (route.request().method() !== "POST") return route.continue();
    if (route.request().postData()?.includes("Offline rename")) failures++;
    return route.abort();
  });
  await openStudio(page, scratch);
  await renameWidget(page, "Offline rename");
  await expect.poll(() => failures).toBeGreaterThan(0);
  expect(await savedText(scratch)).not.toContain("Offline rename");
}

test("an idle editor retries an offline rename once service returns", async ({ page, scratch }) => {
  await interruptSave(page, scratch);
  await page.unroute("**/api/config");
  await expect.poll(() => savedText(scratch), { timeout: 8000 }).toContain("Offline rename");
});

test("an older acknowledgement cannot clear the newer draft or make its save stale", async ({ page, scratch }) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/config", async (route) => {
    if (route.request().postData()?.includes("First revision")) {
      const response = await route.fetch();
      await held;
      return route.fulfill({ response });
    }
    return route.continue();
  });
  await openStudio(page, scratch);
  try {
    await renameWidget(page, "First revision");
    await expect.poll(() => savedText(scratch)).toContain("First revision");
    const name = page.getByLabel("Widget name");
    await name.fill("Second revision");
    await name.press("Enter");
    await expect.poll(() => page.evaluate(() => Object.keys(localStorage)
      .some((key) => key.startsWith("infopanel-dashboard:draft:") && localStorage.getItem(key)?.includes("Second revision")))).toBe(true);
  } finally {
    release();
  }
  await expect.poll(() => savedText(scratch)).toContain("Second revision");
  await page.waitForFunction(() => !Object.keys(localStorage).some((key) => key.startsWith("infopanel-dashboard:draft:")));
});

test("a draft survives reopening and can be restored explicitly", async ({ page, scratch }) => {
  await interruptSave(page, scratch);
  const context = page.context();
  // Chromium may deliver a visibility flush after Playwright detaches routes.
  // Keep the closing document offline through that last attempt.
  await page.evaluate(() => {
    window.fetch = async () => { throw new TypeError("offline during close"); };
  });
  await page.close();
  expect(await savedText(scratch)).not.toContain("Offline rename");
  const kiosk = await context.newPage();
  await kiosk.goto(`${scratch.base}/?kiosk=1&profile=${manifest.profiles.light}`);
  await expect(kiosk.locator(manifest.kioskZoneSelector).first()).toBeVisible();
  await expect(kiosk.getByRole("button", { name: "Restore draft" })).toHaveCount(0);
  await kiosk.close();
  const reopened = await context.newPage();
  await reopened.goto(`${scratch.base}/?studio=1`);
  await reopened.getByRole("button", { name: "Restore draft" }).click({ timeout: 5000 });
  await expect.poll(() => savedText(scratch)).toContain("Offline rename");
  await expect(reopened.getByLabel("Unsaved changes")).toHaveCount(0);
  await reopened.reload();
  await reopened.waitForFunction(() => !Object.keys(localStorage).some((key) => key.startsWith("infopanel-dashboard:draft:")));
  await expect(reopened.getByRole("navigation", { name: "Studio views" })).toBeVisible();
  await expect(reopened.getByRole("button", { name: "Restore draft" })).toHaveCount(0);
});

test("a failed initial GET prevents a desktop flush from posting cached data", async ({ page, scratch }) => {
  await page.addInitScript(() => {
    const callbacks = new Map<number, () => void>();
    const shell = window as unknown as Record<string, unknown>;
    shell.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "studio" }, currentWebview: { windowLabel: "studio", label: "studio" } },
      transformCallback(callback: () => void) {
        const id = callbacks.size + 1;
        callbacks.set(id, callback);
        return id;
      },
      async invoke(command: string, args: { event?: string; handler: number }) {
        if (command === "plugin:event|listen") {
          if (args.event === "studio://flush") shell.flushStudio = callbacks.get(args.handler);
          return args.handler;
        }
        if (command === "flush_done") shell.flushed = true;
        return null;
      },
    };
  });
  let posts = 0;
  await page.route("**/api/config", (route) => {
    if (route.request().method() === "GET") return route.abort();
    posts++;
    return route.continue();
  });
  await openStudio(page, scratch);
  await expect(page.getByText(/could not load the server copy/i)).toBeVisible();
  await page.waitForFunction(() => "flushStudio" in window);
  await page.evaluate(() => (window as unknown as { flushStudio(): void }).flushStudio());
  await page.waitForFunction(() => "flushed" in window);
  expect(posts).toBe(0);
});

test("first creation saves after a 404 and a second creator cannot overwrite it", async ({ page, scratch }) => {
  fs.unlinkSync(path.join(scratch.dataDir, "config.json"));
  const created = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/api/config"));
  await page.goto(`${scratch.base}/?studio=1`);
  const response = await created;
  expect(response.status()).toBe(200);
  expect(response.request().headers()["x-config-base"]).toBe("empty");
  const stale = await fetch(`${scratch.base}/api/config`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Dashboard-Config": "1", "X-Config-Base": "empty" },
    body: await savedText(scratch),
  });
  expect(stale.status).toBe(412);
});

test("a retry cannot overwrite a competing save and the draft can be exported", async ({ page, scratch }) => {
  await interruptSave(page, scratch);
  await saveElsewhere(scratch);
  await page.unroute("**/api/config");
  await expect(page.getByText(/another editor saved/i)).toBeVisible({ timeout: 8000 });
  expect(await savedText(scratch)).toContain("Other writer");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export draft" }).click();
  expect(fs.readFileSync(await (await download).path(), "utf8")).toContain("Offline rename");
});

test("an offline editor warns when local draft storage fails", async ({ page, scratch }) => {
  await page.addInitScript(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("infopanel-dashboard:draft:")) throw new DOMException("Full", "QuotaExceededError");
      write.call(this, key, value);
    };
  });
  await interruptSave(page, scratch);
  await expect(page.getByText(/could not store a local draft/i)).toBeVisible();
});
