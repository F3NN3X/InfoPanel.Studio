import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { BrowserContext, Page, Request } from "@playwright/test";
import { expect, manifest, test } from "./fixtures";
import { type Scratch, serverCommand } from "../../tools/perf/scratch.mjs";

// The studio in a normal browser tab (Open the studio in › Edge app or Default browser): no shell asks it to save
// before it closes, Kiosk view can't resize the tab, and Help is the server's page. The rest of the suite already
// runs the browser studio at ?studio=1.

async function openStudio(page: Page, scratch: Scratch, local = fs.readFileSync(path.join(scratch.dataDir, "config.json"), "utf8")): Promise<void> {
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
  // The 400 ms save delay runs on the page's real clock: well past it, a reader that echoed its GET would have posted.
  await page.waitForTimeout(1500);
  expect(posts).toBe(0);
  const result = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/api/config") && (r.request().postData() ?? "").includes("Stale edit")
  );
  await renameWidget(page, "Stale edit");
  expect((await result).status()).toBe(412);
  expect(posts).toBe(1);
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

/** The base of this page's draft that holds `text`, or undefined when no draft holds it. */
const draftBase = (page: Page, text: string) =>
  page.evaluate((text) => {
    const key = Object.keys(localStorage).find((k) => k.startsWith("infopanel-dashboard:draft:") && localStorage.getItem(k)?.includes(text));
    return key ? ((JSON.parse(localStorage.getItem(key) ?? "{}") as { base?: string | null }).base ?? null) : undefined;
  }, text);

test("an older acknowledgement cannot clear the newer draft or make its save stale", async ({ page, scratch }) => {
  // Both saves' answers are held, so what the older one's acknowledgement leaves is visible before the newer one lands.
  const gates = new Map<string, () => void>();
  const hold = (label: string) => new Promise<void>((resolve) => gates.set(label, resolve));
  const held = { "First revision": hold("First revision"), "Second revision": hold("Second revision") };
  let firstBase: string | undefined;
  let secondSent = false;
  await page.route("**/api/config", async (route) => {
    const body = route.request().postData() ?? "";
    const label = body.includes("Second revision") ? "Second revision" : body.includes("First revision") ? "First revision" : undefined;
    if (!label) return route.continue();
    const response = await route.fetch();
    if (label === "First revision") firstBase = response.headers()["x-config-base"];
    else secondSent = true;
    await held[label];
    return route.fulfill({ response });
  });
  await openStudio(page, scratch);
  try {
    await renameWidget(page, "First revision");
    await expect.poll(() => savedText(scratch)).toContain("First revision");
    const name = page.getByLabel("Widget name");
    await name.fill("Second revision");
    await name.press("Enter");
    await expect.poll(() => draftBase(page, "Second revision")).not.toBeUndefined();
    // The older answer lands while the newer save is still unanswered: its draft stays, rebased on the older save.
    gates.get("First revision")?.();
    await expect.poll(() => secondSent).toBe(true);
    expect(firstBase).toBeTruthy();
    await expect.poll(() => draftBase(page, "Second revision")).toBe(firstBase);
  } finally {
    for (const open of gates.values()) open();
  }
  await expect.poll(() => savedText(scratch)).toContain("Second revision");
  await page.waitForFunction(() => !Object.keys(localStorage).some((key) => key.startsWith("infopanel-dashboard:draft:")));
});

test("a draft survives reopening and can be restored explicitly", async ({ page, scratch }) => {
  await interruptSave(page, scratch);
  // A retry is on its way as the window closes: a close that did not wait for its route would let it reach the server.
  // (The newest route answers first, so no retry ever finds none.)
  let drop = () => {};
  const dropped = new Promise<void>((resolve) => (drop = resolve));
  let retried = false;
  await page.route("**/api/config", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    retried = true;
    await dropped;
    return route.abort();
  });
  await expect.poll(() => retried).toBe(true);
  const closing = closeOffline(page);
  // Still held once the page is offline, when the close waits for it.
  await expect.poll(() => page.evaluate(() => String(window.fetch).includes("offline during close"))).toBe(true);
  expect(page.isClosed()).toBe(false);
  drop();
  const context = await closing;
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

test("an edit after a failed initial GET is not flushed over the server copy", async ({ page, scratch }) => {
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
  // An edit makes the change pending: only the missing server copy stands between it and a write.
  await renameWidget(page, "Unsynced edit");
  await page.waitForFunction(() => "flushStudio" in window);
  await page.evaluate(() => (window as unknown as { flushStudio(): void }).flushStudio());
  await page.waitForFunction(() => "flushed" in window);
  await page.waitForTimeout(1000);
  expect(posts).toBe(0);
  expect(await savedText(scratch)).not.toContain("Unsynced edit");
});

test("first creation saves after a 404 and a second creator cannot overwrite it", async ({ page, scratch }) => {
  fs.unlinkSync(path.join(scratch.dataDir, "config.json"));
  const created = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/api/config"));
  await page.goto(`${scratch.base}/?studio=1`);
  const response = await created;
  expect(response.status()).toBe(200);
  expect(response.request().headers()["x-config-base"]).toBe("empty");
  // A second creator's own copy: the same bytes again would be the first save's retry, which the server takes.
  const other = { ...JSON.parse(await savedText(scratch)), secondCreator: true };
  const stale = await fetch(`${scratch.base}/api/config`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Dashboard-Config": "1", "X-Config-Base": "empty" },
    body: JSON.stringify(other),
  });
  expect(stale.status).toBe(412);
  expect(await savedText(scratch)).not.toContain("secondCreator");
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

/** This page's local copy's 12/24 h clock setting (Save writes the working copy there). */
const localClock = (page: Page) =>
  page.evaluate(() => (JSON.parse(localStorage.getItem("infopanel-dashboard:config:v1") ?? "{}") as { general?: { clock?: string } }).general?.clock);

const patchElsewhere = async (scratch: Scratch, patch: unknown) => {
  const res = await fetch(`${scratch.base}/api/config/settings`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "X-Dashboard-Config": "1" },
    body: JSON.stringify(patch),
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { settingsRev: number }).settingsRev;
};

test("a studio that created the config still takes a Settings change from another browser", async ({ page, scratch }) => {
  fs.unlinkSync(path.join(scratch.dataDir, "config.json"));
  const created = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/api/config"));
  await page.goto(`${scratch.base}/?studio=1`);
  expect((await created).status()).toBe(200);
  await patchElsewhere(scratch, { general: { clock: "12" } });
  await expect
    .poll(
      async () => {
        await page.keyboard.press("Control+s");
        return localClock(page);
      },
      { timeout: 8000 }
    )
    .toBe("12");
  await expect(page.getByText(/another editor saved/i)).toHaveCount(0);
  expect((JSON.parse(await savedText(scratch)) as { general?: { clock?: string } }).general?.clock).toBe("12");
});

/** Holds the studio's first read of the server copy until `release` is called; `read` resolves once it was asked for. */
async function holdFirstRead(page: Page) {
  let release!: () => void;
  let asked!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const read = new Promise<void>((resolve) => (asked = resolve));
  let first = true;
  await page.route("**/api/config", async (route) => {
    if (route.request().method() !== "GET" || !first) return route.continue();
    first = false;
    const response = await route.fetch();
    asked();
    await held;
    return route.fulfill({ response });
  });
  return { read, release };
}

test("a Settings change that lands while the studio loads is applied after it, not a conflict", async ({ page, context, scratch }) => {
  const { read, release } = await holdFirstRead(page);
  await openStudio(page, scratch);
  await read;
  // The read is the copy before the change; the Settings window (another page here) tells the studio of it at once.
  const rev = await patchElsewhere(scratch, { general: { clock: "12" } });
  const settings = await context.newPage();
  await settings.goto(`${scratch.base}/help.html`);
  await settings.evaluate((rev) => {
    const channel = new BroadcastChannel("infopanel-studio");
    channel.postMessage({ type: "settings", patch: { general: { clock: "12" } }, rev });
    channel.close();
  }, rev);
  release();
  // The change is in the working copy (the local copy follows it) only once the server copy is in place.
  await expect.poll(() => localClock(page), { timeout: 8000 }).toBe("12");
  await renameWidget(page, "Edit after the change");
  await expect.poll(() => savedText(scratch), { timeout: 8000 }).toContain("Edit after the change");
  expect((JSON.parse(await savedText(scratch)) as { general?: { clock?: string } }).general?.clock).toBe("12");
  await expect(page.getByText(/another editor saved|changed while loading/i)).toHaveCount(0);
});

test("an edit made before the server copy loaded is named as such, not as another editor's save", async ({ page, scratch }) => {
  const { read, release } = await holdFirstRead(page);
  await openStudio(page, scratch);
  await read;
  await renameWidget(page, "Early edit");
  release();
  await expect(page.getByText(/before the server copy finished loading/i)).toBeVisible();
  await expect(page.getByText(/another editor saved/i)).toHaveCount(0);
  expect(await savedText(scratch)).not.toContain("Early edit");
});

test("an unknown ?profile on the plain page keeps the screen set to always open", async ({ page, scratch }) => {
  const file = path.join(scratch.dataDir, "config.json");
  const config = JSON.parse(fs.readFileSync(file, "utf8")) as { activeProfile?: string };
  config.activeProfile = manifest.profiles.viz;
  fs.writeFileSync(file, JSON.stringify(config));
  await page.goto(`${scratch.base}/?profile=gone`);
  // The plain page's zones: the grid in its main element (the kiosk's selector, without the kiosk's class).
  await expect(page.locator("main > .grid > *")).toHaveCount(manifest.zones.viz.length);
});

test("a draft whose save landed after its window closed is cleared on reopening, not offered for export", async ({ page, scratch }) => {
  // The server takes each save, but its answer never reaches the page.
  let committed = 0;
  await page.route("**/api/config", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await route.fetch();
    committed++;
    return route.abort();
  });
  await openStudio(page, scratch);
  await renameWidget(page, "Landed late");
  await expect.poll(() => committed).toBeGreaterThan(0);
  expect(await savedText(scratch)).toContain("Landed late");
  const context = page.context();
  await page.evaluate(() => {
    window.fetch = async () => {
      throw new TypeError("offline during close");
    };
  });
  await page.close();
  const reopened = await context.newPage();
  await reopened.goto(`${scratch.base}/?studio=1`);
  await reopened.waitForFunction(() => !Object.keys(localStorage).some((key) => key.startsWith("infopanel-dashboard:draft:")));
  await expect(reopened.getByRole("navigation", { name: "Studio views" })).toBeVisible();
  await expect(reopened.getByText(/unsaved draft/i)).toHaveCount(0);
});

/** Tells the studio what the Settings window would, from another page of the same browser. */
async function tellStudio(context: BrowserContext, scratch: Scratch, message: unknown) {
  const settings = await context.newPage();
  await settings.goto(`${scratch.base}/help.html`);
  await settings.evaluate((message) => {
    const channel = new BroadcastChannel("infopanel-studio");
    channel.postMessage(message);
    channel.close();
  }, message);
  await settings.close();
}

/** Waits until the studio has the server copy in place: from then on Save posts it. */
async function waitForServerCopy(page: Page) {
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

const savedGeneral = async (scratch: Scratch) => (JSON.parse(await savedText(scratch)) as { general?: { clock?: string; showSeconds?: boolean } }).general;

test("a Settings change heard before the one ahead of it waits for that one, and neither is lost on disk", async ({ page, context, scratch }) => {
  // No config stream (on its own connection, cut): this page hears of the changes only on the channel, the newer first.
  await page.addInitScript(() => ((window as { __directEvents?: boolean }).__directEvents = true));
  await page.route("**/events/config", (route) => route.abort());
  const loaded = page.waitForResponse((r) => r.request().method() === "GET" && r.url().endsWith("/api/config"));
  await openStudio(page, scratch);
  await loaded;
  await patchElsewhere(scratch, { general: { clock: "12" } });
  const newer = await patchElsewhere(scratch, { general: { showSeconds: true } });
  await tellStudio(context, scratch, { type: "settings", patch: { general: { showSeconds: true } }, rev: newer });
  await expect
    .poll(() => page.evaluate(() => (JSON.parse(localStorage.getItem("infopanel-dashboard:config:v1") ?? "{}") as { general?: { showSeconds?: boolean } }).general?.showSeconds), {
      timeout: 8000,
    })
    .toBe(true);
  await renameWidget(page, "Edit after both changes");
  await expect.poll(() => savedText(scratch), { timeout: 8000 }).toContain("Edit after both changes");
  expect(await savedGeneral(scratch)).toMatchObject({ clock: "12", showSeconds: true });
  expect(await localClock(page)).toBe("12");
});

/** Holds the studio's next read of the server copy (after `holdFirstRead`'s pattern) until `release` is called. */
async function holdNextRead(page: Page) {
  let release!: () => void;
  let asked!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const read = new Promise<void>((resolve) => (asked = resolve));
  let first = true;
  await page.route("**/api/config", async (route) => {
    if (route.request().method() !== "GET" || !first) return route.fallback();
    first = false;
    const response = await route.fetch();
    asked();
    await held;
    return route.fulfill({ response });
  });
  return { read, release };
}

test("an edit still saving when the saved config has been read again is kept, not stopped as another editor's", async ({ page, context, scratch }) => {
  await openStudio(page, scratch);
  await waitForServerCopy(page);
  // The edit's save is held on the wire while the read Reset everything… asks for runs.
  let letSave!: () => void;
  const saveHeld = new Promise<void>((resolve) => (letSave = resolve));
  let saving!: () => void;
  const saveSent = new Promise<void>((resolve) => (saving = resolve));
  await page.route("**/api/config", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    saving();
    await saveHeld;
    return route.continue();
  });
  const { read, release } = await holdNextRead(page);
  await tellStudio(context, scratch, { type: "replaced" });
  await read;
  await renameWidget(page, "Edit during the read");
  await saveSent;
  release();
  // Let the read land while the edit is still unsaved, then the save.
  await page.waitForTimeout(500);
  letSave();
  await expect.poll(() => savedText(scratch), { timeout: 8000 }).toContain("Edit during the read");
  await expect(page.getByText(/another editor saved|before the server copy finished loading/i)).toHaveCount(0);
  // The save's answer reached the base the next edit is saved on.
  await expect(page.getByLabel("Unsaved changes")).toHaveCount(0);
  await renameWidget(page, "Edit after that read");
  await expect.poll(() => savedText(scratch), { timeout: 8000 }).toContain("Edit after that read");
});

test("a read of the saved config that an edit's save overtook is dropped, so the edit stays and the next one saves", async ({ page, context, scratch }) => {
  await openStudio(page, scratch);
  await waitForServerCopy(page);
  const { read, release } = await holdNextRead(page);
  await tellStudio(context, scratch, { type: "replaced" });
  await read;
  const saved = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/api/config") && (r.request().postData() ?? "").includes("Saved during the read")
  );
  await renameWidget(page, "Saved during the read");
  expect((await saved).status()).toBe(200);
  release();
  await page.waitForTimeout(500);
  await renameWidget(page, "Next edit");
  await expect.poll(() => savedText(scratch), { timeout: 8000 }).toContain("Next edit");
  await page.waitForTimeout(1000);
  expect(await page.evaluate(() => localStorage.getItem("infopanel-dashboard:config:v1") ?? "")).toContain("Next edit");
  await expect(page.getByText(/another editor saved/i)).toHaveCount(0);
});

test("Reset everything… heard while the studio loads is read after the load, not taken for an early edit", async ({ page, context, scratch }) => {
  const { read, release } = await holdFirstRead(page);
  await openStudio(page, scratch);
  await read;
  // The first read holds the copy before the reset.
  await saveElsewhere(scratch);
  await tellStudio(context, scratch, { type: "replaced" });
  release();
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("infopanel-dashboard:config:v1") ?? ""), { timeout: 8000 })
    .toContain("Other writer");
  await renameWidget(page, "Edit after the reset");
  await expect.poll(() => savedText(scratch), { timeout: 8000 }).toContain("Edit after the reset");
  expect(await savedText(scratch)).toContain("Other writer");
  await expect(page.getByText(/another editor saved|before the server copy finished loading/i)).toHaveCount(0);
});

test("a save queued behind the creating save keeps a Settings change made between them", async ({ page, scratch }) => {
  const file = path.join(scratch.dataDir, "config.json");
  const local = fs.readFileSync(file, "utf8");
  fs.unlinkSync(file);
  // The creating save is written, but its answer waits until an edit's save is queued behind it.
  let answer!: () => void;
  const answerHeld = new Promise<void>((resolve) => (answer = resolve));
  let written!: () => void;
  const created = new Promise<void>((resolve) => (written = resolve));
  let creating = true;
  await page.route("**/api/config", async (route) => {
    if (route.request().method() !== "POST" || !creating) return route.continue();
    creating = false;
    const response = await route.fetch();
    written();
    await answerHeld;
    return route.fulfill({ response });
  });
  await openStudio(page, scratch, local);
  await created;
  await patchElsewhere(scratch, { general: { clock: "12" } });
  await renameWidget(page, "Queued edit");
  // Past the save delay: the edit's save waits behind the creating one.
  await page.waitForTimeout(1500);
  answer();
  await expect.poll(() => savedText(scratch), { timeout: 8000 }).toContain("Queued edit");
  expect((await savedGeneral(scratch))?.clock).toBe("12");
  await expect(page.getByText(/another editor saved/i)).toHaveCount(0);
});

test("an idle studio whose base already matches the saved config still takes the copy a re-read brings", async ({ page, context, scratch }) => {
  // No config stream: the patch the server applies again inside this page's save reaches it only by a full read.
  await page.addInitScript(() => ((window as { __directEvents?: boolean }).__directEvents = true));
  await page.route("**/events/config", (route) => route.abort());
  await openStudio(page, scratch);
  await waitForServerCopy(page);
  await patchElsewhere(scratch, { general: { clock: "12" } });
  // The save names the revision before the patch: the server applies the patch again, and its answer is the base of the
  // file it wrote, which this page's copy does not yet hold.
  const saved = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/api/config") && (r.request().postData() ?? "").includes("Replayed into")
  );
  await renameWidget(page, "Replayed into");
  expect((await saved).status()).toBe(200);
  expect((await savedGeneral(scratch))?.clock).toBe("12");
  // A read of the saved config (here Reset everything…'s; a restart's catch-up reads the same way) finds the same base.
  await tellStudio(context, scratch, { type: "replaced" });
  await expect.poll(() => localClock(page), { timeout: 8000 }).toBe("12");
  await renameWidget(page, "Edit after the read");
  await expect.poll(() => savedText(scratch), { timeout: 8000 }).toContain("Edit after the read");
  expect((await savedGeneral(scratch))?.clock).toBe("12");
});

// R-1: a window with an unsaved edit takes a Settings change, then closes before any save lands. Its draft names the base
// and the Settings revision it holds, so the server can tell whether the changes since are all it lacks.
/** This page's own draft (the only one in a fresh profile), as stored. */
const ownDraft = (page: Page) =>
  page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith("infopanel-dashboard:draft:"));
    return key ? (JSON.parse(localStorage.getItem(key) ?? "null") as { config: { general?: { clock?: string } } } | null) : null;
  });

/** Edits offline, takes a Settings change from another browser into the draft, and closes before anything saved. */
async function draftThroughAChange(page: Page, scratch: Scratch, label: string, beforeEdit = async () => {}) {
  let offline = false;
  await page.route("**/api/config", (route) => (route.request().method() === "POST" && offline ? route.abort() : route.fallback()));
  await openStudio(page, scratch);
  await waitForServerCopy(page);
  await beforeEdit();
  offline = true;
  await renameWidget(page, label);
  await patchElsewhere(scratch, { general: { clock: "12" } });
  await expect.poll(async () => (await ownDraft(page))?.config.general?.clock, { timeout: 8000 }).toBe("12");
  expect(JSON.stringify(await ownDraft(page))).toContain(label);
  return closeOffline(page);
}

test("a draft that took a Settings change before its window closed is restored through that change", async ({ page, scratch }) => {
  const context = await draftThroughAChange(page, scratch, "Edit through a change");
  expect(await savedText(scratch)).not.toContain("Edit through a change");
  const reopened = await context.newPage();
  await reopened.goto(`${scratch.base}/?studio=1`);
  await reopened.getByRole("button", { name: "Restore draft" }).click();
  await expect.poll(() => savedText(scratch), { timeout: 8000 }).toContain("Edit through a change");
  expect((await savedGeneral(scratch))?.clock).toBe("12");
  await expect(reopened.getByText(/another editor saved/i)).toHaveCount(0);
});

test("a draft whose Settings changes since are no longer all kept stays export-only", async ({ page, scratch }) => {
  // 51 Settings saves, each written to disk: well past the default budget on a slow disk.
  test.slow();
  const context = await draftThroughAChange(page, scratch, "Edit past the log");
  // More changes than the server keeps: the ones after the draft cannot all be applied again.
  for (let k = 0; k < 51; k++) await patchElsewhere(scratch, { general: { showSeconds: k % 2 === 0 } });
  const reopened = await context.newPage();
  await reopened.goto(`${scratch.base}/?studio=1`);
  await expect(reopened.getByText(/could not be matched/i)).toBeVisible();
  await expect(reopened.getByRole("button", { name: "Restore draft" })).toHaveCount(0);
  await expect(reopened.getByRole("button", { name: "Export draft" })).toBeVisible();
});

test("a draft offered through its Settings changes is refused, not written, when another editor saved since", async ({ page, scratch }) => {
  const context = await draftThroughAChange(page, scratch, "Edit under another save");
  await saveElsewhere(scratch);
  const reopened = await context.newPage();
  await reopened.goto(`${scratch.base}/?studio=1`);
  const refused = reopened.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/api/config"));
  await reopened.getByRole("button", { name: "Restore draft" }).click();
  expect((await refused).status()).toBe(412);
  await expect(reopened.getByText(/another editor saved/i)).toBeVisible();
  const saved = await savedText(scratch);
  expect(saved).toContain("Other writer");
  expect(saved).not.toContain("Edit under another save");
});

// A save the server applies a Settings change to again: its answer names the file it wrote, so the page has to take that
// change too before anything is built on the new base. A draft that names the base without holding the change would pass
// for current after a reopen, and restoring it would put the old setting back.

/** A studio that never hears the config stream, with the server copy in place and the clock changed behind its back. */
async function openBehindAChange(page: Page, scratch: Scratch) {
  await page.addInitScript(() => ((window as { __directEvents?: boolean }).__directEvents = true));
  await page.route("**/events/config", (route) => route.abort());
  await openStudio(page, scratch);
  await waitForServerCopy(page);
  await patchElsewhere(scratch, { general: { clock: "12" } });
}

/**
 * Closes the page with its saves failing, so what it leaves is its draft. A save still held by a route when its page
 * closes goes on to the server, so the routes answer what they have first.
 */
async function closeOffline(page: Page) {
  await page.evaluate(() => {
    window.fetch = async () => {
      throw new TypeError("offline during close");
    };
  });
  await page.unrouteAll({ behavior: "wait" });
  const context = page.context();
  await page.close();
  return context;
}

const clockOf = (text: string | null) => (JSON.parse(text ?? "{}") as { general?: { clock?: string } }).general?.clock;

/** Ends the scratch server and starts another on its port and data: the revisions start anew and no change is kept. */
async function restartServer(scratch: Scratch) {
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
test.afterEach(() => {
  for (const child of restarted.splice(0)) child.kill();
});

/** Saves "First edit", which the server applies the missed change to; every later save fails. */
async function saveThenEditOffline(page: Page, scratch: Scratch) {
  await openBehindAChange(page, scratch);
  await page.route("**/api/config", (route) =>
    route.request().method() === "POST" && route.request().postData()?.includes("Second edit") ? route.abort() : route.fallback()
  );
  const saved = page.waitForResponse((r) => r.request().method() === "POST" && (r.request().postData() ?? "").includes("First edit"));
  await renameWidget(page, "First edit");
  expect((await saved).status()).toBe(200);
  expect((await savedGeneral(scratch))?.clock).toBe("12");
  await expect(page.getByLabel("Unsaved changes")).toHaveCount(0);
  await renameWidget(page, "Second edit");
  await expect.poll(async () => JSON.stringify(await ownDraft(page)), { timeout: 8000 }).toContain("Second edit");
}

test("a draft edited after a save the server merged a Settings change into keeps that change when restored", async ({ page, scratch }) => {
  await saveThenEditOffline(page, scratch);
  const context = await closeOffline(page);
  expect(await savedText(scratch)).not.toContain("Second edit");
  const reopened = await context.newPage();
  await reopened.goto(`${scratch.base}/?studio=1`);
  const restored = reopened.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes("Second edit"));
  await reopened.getByRole("button", { name: "Restore draft" }).click();
  // The editor holds the change itself: the server does not have to put it back.
  expect(clockOf((await restored).postData())).toBe("12");
  await expect.poll(() => savedText(scratch), { timeout: 8000 }).toContain("Second edit");
  expect((await savedGeneral(scratch))?.clock).toBe("12");
  await expect(reopened.getByLabel("Unsaved changes")).toHaveCount(0);
  await reopened.keyboard.press("Control+s");
  await expect.poll(() => localClock(reopened), { timeout: 8000 }).toBe("12");
});

test("an edit made while that save's answer is on its way keeps the Settings change too", async ({ page, scratch }) => {
  await openBehindAChange(page, scratch);
  let answer!: () => void;
  const held = new Promise<void>((resolve) => (answer = resolve));
  let written!: () => void;
  const stored = new Promise<void>((resolve) => (written = resolve));
  await page.route("**/api/config", async (route) => {
    const body = route.request().method() === "POST" ? (route.request().postData() ?? "") : "";
    if (body.includes("Second edit")) return route.abort();
    if (!body.includes("First edit")) return route.fallback();
    const response = await route.fetch();
    written();
    await held;
    return route.fulfill({ response });
  });
  await renameWidget(page, "First edit");
  await stored;
  await renameWidget(page, "Second edit");
  const before = await draftBase(page, "Second edit");
  answer();
  await expect.poll(() => draftBase(page, "Second edit"), { timeout: 8000 }).not.toBe(before);
  const context = await closeOffline(page);
  expect(await savedText(scratch)).not.toContain("Second edit");
  const reopened = await context.newPage();
  await reopened.goto(`${scratch.base}/?studio=1`);
  await reopened.getByRole("button", { name: "Restore draft" }).click();
  await expect.poll(() => savedText(scratch), { timeout: 8000 }).toContain("Second edit");
  expect((await savedGeneral(scratch))?.clock).toBe("12");
});

test("that draft is still restored with the change after a server restart, when no history is left", async ({ page, scratch }) => {
  await saveThenEditOffline(page, scratch);
  const context = await closeOffline(page);
  expect(await savedText(scratch)).not.toContain("Second edit");
  await restartServer(scratch);
  const reopened = await context.newPage();
  await reopened.goto(`${scratch.base}/?studio=1`);
  await reopened.getByRole("button", { name: "Restore draft" }).click();
  await expect.poll(() => savedText(scratch), { timeout: 8000 }).toContain("Second edit");
  expect((await savedGeneral(scratch))?.clock).toBe("12");
});

test("a Settings change that lands while a draft's history is checked leaves the draft export-only", async ({ page, scratch }) => {
  const context = await draftThroughAChange(page, scratch, "Edit under a late change");
  await patchElsewhere(scratch, { general: { showSeconds: true } });
  const reopened = await context.newPage();
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  let first = true;
  let caughtUp = false;
  // The first read of the history is the draft's check; the next one is the studio fetching the late change.
  await reopened.route("**/api/config/settings?*", async (route) => {
    const response = await route.fetch();
    if (first) {
      first = false;
      await held;
    } else caughtUp = true;
    return route.fulfill({ response });
  });
  await reopened.goto(`${scratch.base}/?studio=1`);
  await expect(reopened.getByText(/could not be matched/i)).toBeVisible();
  await patchElsewhere(scratch, { general: { clock: "24" } });
  await expect.poll(() => caughtUp, { timeout: 8000 }).toBe(true);
  const checked = reopened.waitForResponse((r) => r.url().includes("/api/config/settings?"));
  release();
  await checked;
  // Long enough for an offer made from that answer to show.
  await reopened.waitForTimeout(500);
  await expect(reopened.getByRole("button", { name: "Export draft" })).toBeVisible();
  await expect(reopened.getByRole("button", { name: "Restore draft" })).toHaveCount(0);
});

/** The hash of the saved file, as a save has to name it. */
const savedBase = async (scratch: Scratch) => (await fetch(`${scratch.base}/api/config`)).headers.get("x-config-base");

test("a draft that took a setting which was then changed back is not restored with the old value", async ({ page, scratch }) => {
  // Set once before, so changing it and changing it back gives the same bytes again.
  let before: string | null = null;
  const context = await draftThroughAChange(page, scratch, "Edit before the change back", async () => {
    await patchElsewhere(scratch, { general: { clock: "24" } });
    before = await savedBase(scratch);
    await expect
      .poll(
        async () => {
          await page.keyboard.press("Control+s");
          return localClock(page);
        },
        { timeout: 8000 }
      )
      .toBe("24");
    expect(await savedBase(scratch)).toBe(before);
  });
  await patchElsewhere(scratch, { general: { clock: "24" } });
  expect(await savedBase(scratch)).toBe(before);
  const reopened = await context.newPage();
  await reopened.goto(`${scratch.base}/?studio=1`);
  await reopened.getByRole("button", { name: "Restore draft" }).click();
  await expect.poll(() => savedText(scratch), { timeout: 8000 }).toContain("Edit before the change back");
  expect((await savedGeneral(scratch))?.clock).toBe("24");
});

test("an idle studio that took more Settings changes than the server keeps still saves its next edit", async ({ page, scratch }) => {
  test.slow();
  await openStudio(page, scratch);
  await waitForServerCopy(page);
  // Each change is heard on the stream and fetched from the feed; no save of this page's own comes between.
  let heard = 0;
  page.on("response", async (r) => {
    if (r.url().includes("/api/config/settings?")) heard = Math.max(heard, ((await r.json()) as { settingsRev: number }).settingsRev);
  });
  let last = 0;
  for (let k = 0; k < 51; k++) {
    last = await patchElsewhere(scratch, { general: { showSeconds: k % 2 === 0 } });
    await expect.poll(() => heard, { timeout: 8000 }).toBe(last);
  }
  await renameWidget(page, "Edit after many changes");
  await expect.poll(() => savedText(scratch), { timeout: 8000 }).toContain("Edit after many changes");
  await expect(page.getByText(/another editor saved/i)).toHaveCount(0);
});

/** Opens the studio and leaves an edit that cannot be saved until `online` is called. */
async function editOffline(page: Page, scratch: Scratch, label: string) {
  let offline = false;
  await page.route("**/api/config", (route) => (route.request().method() === "POST" && offline ? route.abort() : route.fallback()));
  await openStudio(page, scratch);
  await waitForServerCopy(page);
  offline = true;
  await renameWidget(page, label);
  await expect.poll(async () => JSON.stringify(await ownDraft(page)), { timeout: 8000 }).toContain(label);
  return () => (offline = false);
}

test("an unsaved edit outlives a server restart and a Settings change after it", async ({ page, scratch }) => {
  test.slow();
  const online = await editOffline(page, scratch, "Edit across a restart");
  // The stream, once back, names the new numbering; the studio reads the config again to learn it.
  const readAgain = page.waitForResponse((r) => r.request().method() === "GET" && r.url().endsWith("/api/config") && r.ok(), { timeout: 30_000 });
  await restartServer(scratch);
  await readAgain;
  await patchElsewhere(scratch, { general: { clock: "12" } });
  await expect.poll(async () => (await ownDraft(page))?.config.general?.clock, { timeout: 15_000 }).toBe("12");
  online();
  await expect.poll(() => savedText(scratch), { timeout: 35_000 }).toContain("Edit across a restart");
  expect((await savedGeneral(scratch))?.clock).toBe("12");
  await expect(page.getByText(/another editor saved/i)).toHaveCount(0);
});

test("a setting changed back while the studio was cut off, before a restart, is not overwritten by its edit", async ({ page, scratch }) => {
  test.slow();
  const online = await editOffline(page, scratch, "Edit that missed a change");
  await patchElsewhere(scratch, { general: { clock: "12" } });
  await expect.poll(async () => (await ownDraft(page))?.config.general?.clock, { timeout: 8000 }).toBe("12");
  // From here the feed is out of reach, so the change back is missed.
  await page.route("**/api/config/settings?*", (route) => route.abort());
  await patchElsewhere(scratch, { general: { clock: "24" } });
  await restartServer(scratch);
  await page.unroute("**/api/config/settings?*");
  const refused = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/api/config") && r.status() === 412, { timeout: 35_000 });
  online();
  await refused;
  expect((await savedGeneral(scratch))?.clock).toBe("24");
  await expect(page.getByRole("button", { name: "Export draft" })).toBeVisible();
});

test("a Settings change that arrives right after a re-read, before it is drawn, goes onto the copy just read", async ({ page, context, scratch }) => {
  // React draws a state change from a task it posts to a message port. Once armed, the page hears the Settings change the
  // moment such a task is posted: after the re-read has been taken, before anything is drawn from it.
  await page.addInitScript(() => {
    const w = window as unknown as { __directEvents?: boolean; armed?: unknown; heard?: number };
    w.__directEvents = true;
    const channels: BroadcastChannel[] = [];
    const Channel = window.BroadcastChannel;
    window.BroadcastChannel = class extends Channel {
      constructor(name: string) {
        super(name);
        channels.push(this);
      }
    };
    const post = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (this: MessagePort, ...args: unknown[]) {
      post.apply(this, args as [unknown]);
      if (!w.armed) return;
      const data = w.armed;
      w.armed = undefined;
      queueMicrotask(() => {
        const heard = channels.filter((c) => c.name === "infopanel-studio" && c.onmessage);
        for (const c of heard) c.onmessage!(new MessageEvent("message", { data }));
        w.heard = heard.length;
      });
    };
  });
  // Only the channel brings the change: the stream would bring it again.
  await page.route("**/events/config", (route) => route.abort());
  await openStudio(page, scratch);
  await waitForServerCopy(page);
  await expect(page.getByLabel("Unsaved changes")).toHaveCount(0);
  await saveElsewhere(scratch);
  let posts = 0;
  let read = false;
  await page.route("**/api/config", async (route) => {
    if (route.request().method() === "POST") posts++;
    if (route.request().method() !== "GET" || read) return route.fallback();
    read = true;
    const response = await route.fetch();
    // Made after the read was answered, so the read does not hold it.
    const res = await fetch(`${scratch.base}/api/config/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "X-Dashboard-Config": "1" },
      body: JSON.stringify({ general: { clock: "12" } }),
    });
    const { settingsRev, from, to } = (await res.json()) as { settingsRev: number; from: string; to: string };
    // Armed as the page reads the answer's body, the last wait before the copy is taken.
    await page.evaluate((change) => {
      const json = Response.prototype.json;
      Response.prototype.json = async function (this: Response) {
        const body = (await json.call(this)) as unknown;
        if (this.url.endsWith("/api/config")) {
          Response.prototype.json = json;
          (window as unknown as { armed?: unknown }).armed = change;
        }
        return body;
      };
    }, { type: "settings", patch: { general: { clock: "12" } }, rev: settingsRev, from, to });
    return route.fulfill({ response });
  });
  await tellStudio(context, scratch, { type: "replaced" });
  await page.waitForFunction(() => (window as unknown as { heard?: number }).heard);
  // Well past the save delay: a copy taken for an edit would have been posted.
  await page.waitForTimeout(1500);
  expect(posts).toBe(0);
  // The page itself holds the copy just read, not only the disk.
  const views = page.getByRole("navigation", { name: "Studio views" });
  await views.getByRole("button", { name: "Screens" }).click();
  await expect(page.getByText("Other writer").first()).toBeVisible();
  await views.getByRole("button", { name: /^Edit / }).click();
  expect(await savedText(scratch)).toContain("Other writer");
  expect((await savedGeneral(scratch))?.clock).toBe("12");
  // And the next edit goes on top of both.
  await renameWidget(page, "Edit on the copy just read");
  await expect.poll(() => savedText(scratch), { timeout: 8000 }).toContain("Edit on the copy just read");
  expect(await savedText(scratch)).toContain("Other writer");
  expect((await savedGeneral(scratch))?.clock).toBe("12");
});
