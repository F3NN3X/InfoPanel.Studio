import type { Page } from "@playwright/test";
import type { Scratch } from "../../tools/perf/scratch.mjs";
import { expect, saveConfig, test } from "./fixtures";
import { closeOffline, openStudio, patchElsewhere, renameWidget, restartServer, savedGeneral, savedText, saveElsewhere, stopRestarted, waitForServerCopy } from "./studio-saves";

// What the studio does after a save went wrong: an answer that was lost, a window closed too early, another window's or
// another editor's save. After each step the newest edit is on the server or in a draft (`kept`), and nothing another
// writer saved is replaced.

test.afterEach(stopRestarted);

/** Whether the edit is in the saved config or in a draft this browser has. */
async function kept(page: Page, scratch: Scratch, label: string) {
  const inDraft = await page.evaluate(
    (label) => Object.keys(localStorage).some((k) => k.startsWith("infopanel-dashboard:draft:") && localStorage.getItem(k)?.includes(label)),
    label
  );
  return inDraft || (await savedText(scratch)).includes(label);
}

/**
 * The server stores each save that holds `label`, but that answer never reaches the page (a refusal does). `landed`: one is stored;
 * `stored()`: how many are, as the page sends an unanswered save again by itself. One sent while the server is away is lost like any other.
 */
async function loseAnswers(page: Page, label: string) {
  let first!: () => void;
  let count = 0;
  const landed = new Promise<void>((resolve) => (first = resolve));
  await page.route("**/api/config", async (route) => {
    if (route.request().method() !== "POST" || !route.request().postData()?.includes(label)) return route.fallback();
    const response = await route.fetch().catch(() => null);
    if (response && !response.ok()) return route.fulfill({ response });
    if (response) {
      count++;
      first();
    }
    return route.abort();
  });
  return { landed, stored: () => count };
}

/** Fails every save that holds `label` before it reaches the server, until `online` is called. */
async function dropSaves(page: Page, label: string) {
  let offline = true;
  await page.route("**/api/config", (route) =>
    offline && route.request().method() === "POST" && route.request().postData()?.includes(label) ? route.abort() : route.fallback()
  );
  return () => (offline = false);
}

const draftCount = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("infopanel-dashboard:draft:")).length);
const blamed = (page: Page) => page.getByText(/another editor saved|saved config changed/i);

/** Saves "First edit" without this page ever hearing that it was stored. */
async function saveUnanswered(page: Page, scratch: Scratch) {
  await openStudio(page, scratch);
  await waitForServerCopy(page);
  const { landed, stored } = await loseAnswers(page, "First edit");
  await renameWidget(page, "First edit");
  await landed;
  expect(await savedText(scratch)).toContain("First edit");
  expect(await kept(page, scratch, "First edit")).toBe(true);
  return stored;
}

test("an edit after a save whose answer was lost is saved, not refused as another editor's", async ({ page, scratch }) => {
  await saveUnanswered(page, scratch);
  await renameWidget(page, "Second edit");
  await expect.poll(() => savedText(scratch), { timeout: 8000 }).toContain("Second edit");
  await expect(page.getByLabel("Unsaved changes")).toHaveCount(0);
  await expect(blamed(page)).toHaveCount(0);
  await expect.poll(() => draftCount(page)).toBe(0);
  // The base is this save's now: the next one needs no second look.
  await renameWidget(page, "Third edit");
  await expect.poll(() => savedText(scratch), { timeout: 8000 }).toContain("Third edit");
  await expect(blamed(page)).toHaveCount(0);
});

test("a Settings change made on top of such a save is kept by the next edit", async ({ page, scratch }) => {
  await saveUnanswered(page, scratch);
  await patchElsewhere(scratch, { general: { clock: "12" } });
  await renameWidget(page, "Second edit");
  await expect.poll(() => savedText(scratch), { timeout: 8000 }).toContain("Second edit");
  expect((await savedGeneral(scratch))?.clock).toBe("12");
  await expect(blamed(page)).toHaveCount(0);
});

test("a Settings change made on top of such a save is kept by the next edit, also once the page has sent that save again", async ({ page, scratch }) => {
  // Its own retry, sent before it hears of the change and there after it.
  let sent = false;
  let release!: () => void;
  const changed = new Promise<void>((resolve) => (release = resolve));
  const stored = await saveUnanswered(page, scratch);
  await page.route("**/api/config", async (route) => {
    if (route.request().method() === "POST") {
      sent = true;
      await changed;
    }
    return route.fallback();
  });
  await expect.poll(() => sent, { timeout: 15_000 }).toBe(true);
  await patchElsewhere(scratch, { general: { clock: "12" } });
  const before = stored();
  release();
  await expect.poll(stored).toBeGreaterThan(before);
  await renameWidget(page, "Second edit");
  await expect.poll(() => savedText(scratch), { timeout: 8000 }).toContain("Second edit");
  expect((await savedGeneral(scratch))?.clock).toBe("12");
  await expect(blamed(page)).toHaveCount(0);
});

test("a save whose answer went missing with a server restart doesn't stop the next edit", async ({ page, scratch }) => {
  test.slow();
  await saveUnanswered(page, scratch);
  await restartServer(scratch);
  await renameWidget(page, "Second edit");
  await expect.poll(() => savedText(scratch), { timeout: 35_000 }).toContain("Second edit");
  await expect(blamed(page)).toHaveCount(0);
});

test("another editor's save on top of such a save is not replaced, and is named as theirs", async ({ page, scratch }) => {
  await saveUnanswered(page, scratch);
  await saveElsewhere(scratch);
  await renameWidget(page, "Second edit");
  await expect(page.getByText(/another editor saved/i)).toBeVisible({ timeout: 8000 });
  const saved = await savedText(scratch);
  expect(saved).toContain("Other writer");
  expect(saved).not.toContain("Second edit");
  expect(await kept(page, scratch, "Second edit")).toBe(true);
});

test("another editor's way back to an earlier save of this page is not replaced by its later one", async ({ page, scratch }) => {
  await saveUnanswered(page, scratch);
  const first = await savedText(scratch);
  const { landed } = await loseAnswers(page, "Second edit");
  await renameWidget(page, "Second edit");
  await landed;
  expect(await savedText(scratch)).toContain("Second edit");
  // Between the save and the page's own retry of it.
  expect((await saveConfig(scratch.base, JSON.parse(first))).status).toBe(200);
  await page.unrouteAll({ behavior: "wait" });
  await expect(page.getByText(/saved config changed after this page last read it/i)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/another editor saved/i)).toHaveCount(0);
  expect(await savedText(scratch)).toBe(first);
  expect(await kept(page, scratch, "Second edit")).toBe(true);
  // Nor is its draft offered over it.
  const context = await closeOffline(page);
  const reopened = await context.newPage();
  await reopened.goto(`${scratch.base}/?studio=1`);
  await expect(reopened.getByText(/could not be matched/i)).toBeVisible();
  await expect(reopened.getByRole("button", { name: "Restore draft" })).toHaveCount(0);
  await expect(reopened.getByRole("button", { name: "Export draft" })).toBeVisible();
});

test("an edit not sent yet when its window closed, with a save on its way, is restored over that save", async ({ page, context, scratch }) => {
  await openStudio(page, scratch);
  await waitForServerCopy(page);
  let written!: () => void;
  const landed = new Promise<void>((resolve) => (written = resolve));
  let closed!: () => void;
  const closing = new Promise<void>((resolve) => (closed = resolve));
  await page.route("**/api/config", async (route) => {
    if (!route.request().postData()?.includes("First edit")) return route.fallback();
    await route.fetch();
    written();
    await closing;
    await route.abort().catch(() => {});
  });
  await renameWidget(page, "First edit");
  await landed;
  await renameWidget(page, "Second edit");
  await expect.poll(() => kept(page, scratch, "Second edit"), { timeout: 8000 }).toBe(true);
  await page.close();
  closed();
  expect(await savedText(scratch)).not.toContain("Second edit");
  const reopened = await context.newPage();
  await reopened.goto(`${scratch.base}/?studio=1`);
  await reopened.getByRole("button", { name: "Restore draft" }).click();
  await expect.poll(() => savedText(scratch), { timeout: 8000 }).toContain("Second edit");
  await expect(blamed(reopened)).toHaveCount(0);
  await expect.poll(() => draftCount(reopened)).toBe(0);
});

test("a draft that landed is not offered when only a Settings change was saved since", async ({ page, scratch }) => {
  await saveUnanswered(page, scratch);
  const context = await closeOffline(page);
  await patchElsewhere(scratch, { general: { clock: "12" } });
  const reopened = await context.newPage();
  await reopened.goto(`${scratch.base}/?studio=1`);
  await expect.poll(() => draftCount(reopened), { timeout: 8000 }).toBe(0);
  await expect(reopened.getByRole("navigation", { name: "Studio views" })).toBeVisible();
  await expect(reopened.getByText(/unsaved draft/i)).toHaveCount(0);
  expect(await savedText(scratch)).toContain("First edit");
});

/** A studio reopened on a draft one Settings change behind the server's copy, which offers to restore it. */
async function reopenBehind(page: Page, scratch: Scratch) {
  await openStudio(page, scratch);
  await waitForServerCopy(page);
  await dropSaves(page, "Left behind");
  await renameWidget(page, "Left behind");
  await expect.poll(() => kept(page, scratch, "Left behind"), { timeout: 8000 }).toBe(true);
  const context = await closeOffline(page);
  await patchElsewhere(scratch, { general: { clock: "12" } });
  const reopened = await context.newPage();
  await openStudio(reopened, scratch);
  await expect(reopened.getByRole("button", { name: "Restore draft" })).toBeVisible();
  return reopened;
}

/** The draft is there to export, and neither restore nor anyone's blame is offered; the same after a reload. */
async function exportOnly(reopened: Page, scratch: Scratch) {
  for (const reload of [false, true]) {
    if (reload) await reopened.reload();
    await expect(reopened.getByText(/could not be matched/i)).toBeVisible();
    // Past the check of the draft's history, which would bring the offer.
    await reopened.waitForTimeout(500);
    await expect(reopened.getByRole("button", { name: "Restore draft" })).toHaveCount(0);
    await expect(reopened.getByRole("button", { name: "Export draft" })).toBeVisible();
    await expect(blamed(reopened)).toHaveCount(0);
    expect(await kept(reopened, scratch, "Left behind")).toBe(true);
  }
}

test("a draft is no longer offered for restore once this window saved an edit of its own", async ({ page, scratch }) => {
  const reopened = await reopenBehind(page, scratch);
  await renameWidget(reopened, "Newer edit");
  await expect.poll(() => savedText(scratch), { timeout: 8000 }).toContain("Newer edit");
  await exportOnly(reopened, scratch);
});

test("a draft is export-only once this window saved, also when that save changed nothing", async ({ page, scratch }) => {
  const reopened = await reopenBehind(page, scratch);
  await waitForServerCopy(reopened);
  await exportOnly(reopened, scratch);
});

test("another window's draft is no longer offered once that window has saved it", async ({ page, context, scratch }) => {
  await openStudio(page, scratch);
  await waitForServerCopy(page);
  const online = await dropSaves(page, "Still open");
  await renameWidget(page, "Still open");
  await expect.poll(() => kept(page, scratch, "Still open"), { timeout: 8000 }).toBe(true);
  const other = await context.newPage();
  await other.goto(`${scratch.base}/?studio=1`);
  await expect(other.getByText(/unsaved draft/i)).toBeVisible();
  online();
  await expect.poll(() => savedText(scratch), { timeout: 15_000 }).toContain("Still open");
  await expect(other.getByText(/unsaved draft/i)).toHaveCount(0);
});

test("an older draft is not restored over a newer edit the browser had no room to keep, whose save landed unheard", async ({ page, scratch }) => {
  await page.addInitScript(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if ((window as { __full?: boolean }).__full && key.startsWith("infopanel-dashboard:draft:")) throw new DOMException("Full", "QuotaExceededError");
      write.call(this, key, value);
    };
  });
  await openStudio(page, scratch);
  await waitForServerCopy(page);
  await dropSaves(page, "First edit");
  await renameWidget(page, "First edit");
  await expect.poll(() => kept(page, scratch, "First edit"), { timeout: 8000 }).toBe(true);
  await page.evaluate(() => ((window as { __full?: boolean }).__full = true));
  const { landed } = await loseAnswers(page, "Second edit");
  await renameWidget(page, "Second edit");
  await expect(page.getByText(/could not store a local draft/i)).toBeVisible();
  await landed;
  const context = await closeOffline(page);
  const reopened = await context.newPage();
  await reopened.goto(`${scratch.base}/?studio=1`);
  await expect(reopened.getByText(/unsaved draft/i)).toBeVisible();
  // Past the check that would bring the offer; if it comes, it is taken.
  await reopened.waitForTimeout(500);
  const restore = reopened.getByRole("button", { name: "Restore draft" });
  const offered = await restore.count();
  if (offered) await restore.click();
  await reopened.waitForTimeout(offered ? 2000 : 0);
  expect(await savedText(scratch)).toContain("Second edit");
  // Nor is it offered to be refused: the copy there is this browser's own.
  expect(offered).toBe(0);
  await expect(blamed(reopened)).toHaveCount(0);
  await expect(reopened.getByRole("button", { name: "Export draft" })).toBeVisible();
});

test("a full browser storage warns, but stops neither the save nor the warning's end", async ({ page, scratch }) => {
  await page.addInitScript(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("infopanel-dashboard:draft:")) throw new DOMException("Full", "QuotaExceededError");
      write.call(this, key, value);
    };
  });
  await openStudio(page, scratch);
  await waitForServerCopy(page);
  const online = await dropSaves(page, "Not stored here");
  await renameWidget(page, "Not stored here");
  await expect(page.getByText(/could not store a local draft/i)).toBeVisible();
  await expect(page.getByRole("button", { name: "Export draft" })).toBeVisible();
  online();
  await expect.poll(() => savedText(scratch), { timeout: 15_000 }).toContain("Not stored here");
  await expect(page.getByText(/could not store a local draft/i)).toHaveCount(0);
});
