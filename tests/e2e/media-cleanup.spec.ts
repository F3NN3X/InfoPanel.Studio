import fs from "node:fs";
import path from "node:path";
import { expect, manifest, saveConfig, test } from "./fixtures";
import type { Page } from "@playwright/test";
import type { Scratch } from "../../tools/perf/scratch.mjs";

// Clean up unused, in the uploaded files popover, against the real server: the list is read when the popover opens, and a
// file that came into use before the delete is confirmed stays.

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+yRZkAAAAASUVORK5CYII=", "base64");

/** Uploads a PNG of its own (the bytes after the image's end make it another file). */
async function upload(scratch: Scratch, mark: string): Promise<{ id: string; url: string }> {
  const res = await fetch(`${scratch.base}/api/assets`, {
    method: "POST",
    headers: { "Content-Type": "image/png", "X-Dashboard-Asset": "1" },
    body: Buffer.concat([PNG, Buffer.from(mark)]),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as { id: string; url: string };
}

/**
 * Opens the status bar's Logo popover: a widget's image setting. The only screen with a status bar is the one built to weigh the page
 * down (rain, an audio meter, gauges), where one click took up to ten seconds on a slow runner, so the rest of it is taken off first.
 */
async function openLogoFiles(page: Page, scratch: Scratch): Promise<void> {
  const config = (await (await fetch(`${scratch.base}/api/config`)).json()) as { profiles: { id: string; pages: { placements: { id: string }[]; groups?: unknown; freeCanvas?: unknown }[] }[] };
  for (const screen of config.profiles.filter((p) => p.id === manifest.profiles.heavy))
    screen.pages = screen.pages.map(({ groups: _groups, freeCanvas: _freeCanvas, ...rest }) => ({ ...rest, placements: rest.placements.filter((z) => z.id === "perf-statusbar") }));
  expect((await saveConfig(scratch.base, config)).status).toBe(200);
  await page.goto(`${scratch.base}/?studio=1&profile=${manifest.profiles.heavy}`);
  await page.getByRole("navigation", { name: "Studio views" }).getByRole("button", { name: /^Edit / }).click();
  await page.locator('[data-zone-id="perf-statusbar"]').click();
  await page.getByRole("button", { name: "Logo", exact: true }).click();
  await page.getByTitle("Uploaded files").click();
}

function barrier() {
  let resolve = () => {};
  const promise = new Promise<void>((go) => (resolve = go));
  return { promise, resolve };
}

const trigger = (page: Page) => page.getByTitle("Uploaded files");
const images = (page: Page) => page.getByRole("dialog", { name: "Uploaded images" });
const tile = (page: Page, url: string) => page.locator(`button:has(img[src="${url}"])`);

async function logoFile(page: Page, url: string) {
  if ((await trigger(page).getAttribute("aria-expanded")) === "false") await trigger(page).click();
  await expect(images(page)).toBeVisible();
  return images(page).locator(`button:has(img[src="${url}"])`);
}

for (const delay of ["assets", "unused", "both"]) {
  test(`picking a logo keeps the panel open while waiting for ${delay}`, async ({ page, scratch }) => {
    const first = await upload(scratch, "first");
    const second = await upload(scratch, "second");
    const held = barrier();
    const waiting: string[] = [];
    await page.addInitScript(() => {
      document.addEventListener("click", (e) => {
        if ((e.target as Element).closest('[title="Uploaded files"]')) {
          const d = document.documentElement.dataset;
          d.toggles = String(Number(d.toggles ?? 0) + 1);
        }
      }, true);
    });
    await page.route(/\/api\/assets(\?unused=1)?$/, async (route) => {
      const list = route.request().url().endsWith("unused=1") ? "unused" : "assets";
      if (delay !== "both" && delay !== list) return route.continue();
      const response = await route.fetch();
      waiting.push(list);
      await held.promise;
      await route.fulfill({ response });
    });
    try {
      await openLogoFiles(page, scratch);
      await expect.poll(() => waiting.length).toBe(delay === "both" ? 2 : 1);
      const file = await logoFile(page, first.url);
      const inspect = async () => ({ toggles: await page.locator("html").getAttribute("data-toggles"), open: await trigger(page).getAttribute("aria-expanded"), visible: await images(page).isVisible() });
      expect(await inspect()).toEqual({ toggles: "1", open: "true", visible: true });
      held.resolve();
      await file.click();
      await expect(trigger(page)).toHaveAttribute("aria-expanded", "false");
      await (await logoFile(page, second.url)).click();
      await expect(trigger(page)).toHaveAttribute("aria-expanded", "false");
      expect((await inspect()).toggles).toBe("2");
      await expect.poll(() => savedText(scratch)).toContain(second.id);
    } finally {
      held.resolve();
      await page.unrouteAll({ behavior: "wait" });
    }
  });
}

test("a failed asset read cannot leave a deleted choice enabled on reopen", async ({ page, scratch }) => {
  const old = await upload(scratch, "old");
  await openLogoFiles(page, scratch);
  await expect(tile(page, old.url)).toBeVisible();
  await trigger(page).click();
  expect((await fetch(scratch.base + old.url, { method: "DELETE", headers: { "X-Dashboard-Asset": "1" } })).ok).toBe(true);
  await page.route("**/api/assets", (route) => route.fulfill({ status: 503 }), { times: 1 });
  await trigger(page).click();
  await expect(page.getByRole("alert").filter({ hasText: "503" })).toBeVisible();
  await expect(tile(page, old.url)).toHaveCount(0);
  const newer = await upload(scratch, "new");
  await trigger(page).click();
  await trigger(page).click();
  await expect(tile(page, newer.url)).toBeVisible();
  await expect(images(page).getByRole("alert")).toHaveCount(0);
});

test("an earlier opening's late asset list and unused error cannot replace a newer listing", async ({ page, scratch }) => {
  const old = await upload(scratch, "old");
  const held = barrier();
  let waiting = 0;
  for (const url of ["**/api/assets", "**/api/assets?unused=1"]) {
    await page.route(url, async (route) => {
      const response = await route.fetch();
      waiting++;
      await held.promise;
      await route.fulfill(url.endsWith("unused=1") ? { status: 503 } : { response });
    }, { times: 1 });
  }
  try {
    await openLogoFiles(page, scratch);
    await expect.poll(() => waiting).toBe(2);
    await trigger(page).click();
    expect((await fetch(scratch.base + old.url, { method: "DELETE", headers: { "X-Dashboard-Asset": "1" } })).ok).toBe(true);
    const newer = await upload(scratch, "new");
    await trigger(page).click();
    await expect(tile(page, newer.url)).toBeVisible();
    const finished = ["**/api/assets", "**/api/assets?unused=1"].map(async (url) => (await page.waitForResponse(url)).finished());
    held.resolve();
    await Promise.all(finished);
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(tile(page, old.url)).toHaveCount(0);
    await expect(tile(page, newer.url)).toBeVisible();
    await expect(images(page).getByRole("alert")).toHaveCount(0);
  } finally {
    held.resolve();
    await page.unrouteAll({ behavior: "wait" });
  }
});

const savedText = async (scratch: Scratch) => (await fetch(`${scratch.base}/api/config`)).text();

const status = async (scratch: Scratch, url: string) => (await fetch(`${scratch.base}${url}`)).status;

test("clean up keeps an image another editor, a draft or a migration backup started to use after the list was read", async ({ page, context, scratch }) => {
  const orphan = await upload(scratch, "orphan");
  const saved = await upload(scratch, "saved");
  const drafted = await upload(scratch, "drafted");
  const backedUp = await upload(scratch, "backed up");
  await openLogoFiles(page, scratch);
  await page.getByRole("button", { name: "Clean up unused…" }).click();
  const confirm = page.getByRole("button", { name: /^Delete \d+$/ });
  await expect(confirm).toBeVisible();

  // Each comes into use while the confirm is open.
  const config = (await (await fetch(`${scratch.base}/api/config`)).json()) as { profiles: { background?: unknown }[] };
  config.profiles[0].background = { type: "image", src: saved.url };
  const save = await fetch(`${scratch.base}/api/config`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Dashboard-Config": "1" },
    body: JSON.stringify(config),
  });
  expect(save.status).toBe(200);
  fs.writeFileSync(path.join(scratch.dataDir, "config.backup-before-v20.json"), JSON.stringify({ version: 19, profiles: [{ background: { src: backedUp.url } }] }));
  const other = await context.newPage();
  await other.goto(`${scratch.base}/help.html`);
  await other.evaluate((src) => localStorage.setItem("infopanel-dashboard:draft:v1:other", JSON.stringify({ base: "x", config: { profiles: [{ background: { src } }] }, time: Date.now() })), drafted.url);
  await other.close();

  await confirm.click();
  // The oldest, so the last to go.
  await expect.poll(() => status(scratch, orphan.url)).toBe(404);
  for (const [why, kept] of Object.entries({ saved, drafted, backedUp })) expect(await status(scratch, kept.url), `${why} is in use`).toBe(200);
  await expect(page.getByText(/Kept 3 that are in use now/)).toBeVisible();
});

test("Delete anyway removes an image only a backup names, but not one a screen shows by the time it is clicked", async ({ page, scratch }) => {
  const add = async (name: string) => {
    const file = await upload(scratch, name);
    const res = await fetch(`${scratch.base}/api/library`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Dashboard-Library": "1" },
      body: JSON.stringify({ kind: "image", name, files: [file.id] }),
    });
    expect(res.status).toBe(201);
    return file;
  };
  const old = await add("Old wallpaper");
  const shown = await add("New wallpaper");
  fs.writeFileSync(path.join(scratch.dataDir, "config.backup-before-v20.json"), JSON.stringify({ version: 19, profiles: [{ background: { src: old.url } }, { background: { src: shown.url } }] }));
  await page.goto(`${scratch.base}/?studio=1&profile=${manifest.profiles.light}`);
  await page.getByRole("navigation", { name: "Studio views" }).getByRole("button", { name: "Library" }).click();
  const remove = async (name: string) => {
    await page.getByText(name, { exact: true }).first().click({ button: "right" });
    await page.getByRole("menuitem", { name: /Remove from library/ }).click();
    await page.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(page.getByText(new RegExp(`Kept ${name}: its file is still named outside your screens`))).toBeVisible();
  };
  await remove("Old wallpaper");
  await page.getByRole("button", { name: "Delete anyway" }).click();
  await expect(page.getByText("Removed Old wallpaper and its file")).toBeVisible();
  expect(await status(scratch, old.url)).toBe(404);

  await remove("New wallpaper");
  // Another editor puts it on a screen while the offer is up; this page is not told.
  await page.route("**/events/config", (route) => route.abort());
  const config = (await (await fetch(`${scratch.base}/api/config`)).json()) as { profiles: { background?: unknown }[] };
  config.profiles[0].background = { type: "image", src: shown.url };
  const save = await fetch(`${scratch.base}/api/config`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Dashboard-Config": "1" },
    body: JSON.stringify(config),
  });
  expect(save.status).toBe(200);
  await page.getByRole("button", { name: "Delete anyway" }).click();
  await expect(page.getByText(/Kept New wallpaper: a screen uses its file/)).toBeVisible();
  expect(await status(scratch, shown.url)).toBe(200);
});

test("an edit that picked an image another window's clean up then deleted is kept, not saved without it, and can go on", async ({ page, scratch }) => {
  const picked = await upload(scratch, "picked");
  // The edit's save waits, as it does while the server is slow or away, until the clean up has gone first.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let waiting = false;
  await page.route("**/api/config", async (route) => {
    if (route.request().method() === "POST" && route.request().postData()?.includes(picked.id)) {
      waiting = true;
      await held;
    }
    return route.continue();
  });
  try {
    await openLogoFiles(page, scratch);
    await page.locator(`button:has(img[src="${picked.url}"])`).click();
    await expect.poll(() => waiting).toBe(true);
    const cleaned = await fetch(`${scratch.base}/api/assets/clean-up`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Dashboard-Asset": "1" },
      body: JSON.stringify({ ids: [picked.id] }),
    });
    expect(((await cleaned.json()) as { deleted: string[] }).deleted).toEqual([picked.id]);
  } finally {
    release();
    await page.unrouteAll({ behavior: "wait" });
  }

  const notice = page.getByRole("alert").filter({ hasText: "deleted from the server" });
  await expect(notice).toContainText("Your edits are kept in this browser");
  await expect(page.getByRole("status").filter({ hasText: "Not saved · file missing" })).toHaveCount(1);
  expect(await savedText(scratch)).not.toContain(picked.id);
  const drafted = () => page.evaluate((id) => Object.keys(localStorage).some((k) => k.startsWith("infopanel-dashboard:draft:") && localStorage.getItem(k)?.includes(id)), picked.id);
  expect(await drafted()).toBe(true);

  // The same file uploaded again: the same edit saves.
  expect((await upload(scratch, "picked")).id).toBe(picked.id);
  await notice.getByRole("button", { name: "Try again" }).click();
  await expect.poll(() => savedText(scratch)).toContain(picked.id);
  await expect(notice).toHaveCount(0);
  await expect.poll(drafted).toBe(false);
  expect(await status(scratch, picked.url)).toBe(200);
});

test("a refused edit can be saved without the deleted image, and nothing is asked about it again", async ({ page, scratch }) => {
  const picked = await upload(scratch, "picked");
  await openLogoFiles(page, scratch);
  await page.route("**/api/config", async (route) => {
    // Deleted on the way: after the edit, before its save is taken.
    if (route.request().method() === "POST") await fetch(`${scratch.base}${picked.url}`, { method: "DELETE", headers: { "X-Dashboard-Asset": "1" } });
    return route.continue();
  });
  await page.locator(`button:has(img[src="${picked.url}"])`).click();
  const notice = page.getByRole("alert").filter({ hasText: "deleted from the server" });
  await notice.getByRole("button", { name: "Save anyway" }).click();
  await expect.poll(() => savedText(scratch)).toContain(picked.id);
  await expect(notice).toHaveCount(0);
  // It was missing before now: the next edit saves by itself.
  const name = page.getByLabel("Widget name");
  await name.fill("Bar without its logo");
  await name.press("Enter");
  await expect.poll(() => savedText(scratch)).toContain("Bar without its logo");
  expect(await savedText(scratch)).toContain(picked.id);
  await expect(notice).toHaveCount(0);
});

test("an older save of the same edit, refused late, doesn't let the page call a newer edit saved while that save is still to come", async ({ page, scratch }) => {
  const picked = await upload(scratch, "picked");
  const other = await upload(scratch, "other");
  await openLogoFiles(page, scratch);
  // What the page itself saw, in its own order: the saves it sent, the answers it got and the picture its draft names.
  await page.evaluate(([a, b]) => {
    const order: string[] = [];
    (window as unknown as { __order: string[] }).__order = order;
    const named = (text: string) => (text.includes(b) ? "other" : text.includes(a) ? "picked" : "neither");
    const send = window.fetch;
    window.fetch = async (input, init) => {
      if (init?.method !== "POST" || !String(input).endsWith("/api/config")) return send(input, init);
      order.push(`sent ${named(String(init.body))}`);
      const answer = await send(input, init);
      order.push(`answered ${answer.status}`);
      return answer;
    };
    const keep = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      const entry = `draft ${named(value)}`;
      if (key.startsWith("infopanel-dashboard:draft:") && order.at(-1) !== entry) order.push(entry);
      keep.call(this, key, value);
    };
  }, [picked.id, other.id]);
  const seen = () => page.evaluate(() => (window as unknown as { __order: string[] }).__order);
  // Once `hold` is set, the server takes each save at once but its answer waits for its turn. The page sends one at a time,
  // so the next comes after an answer.
  let hold = false;
  const turns: { body: string; accept: boolean; status: number; go: () => void }[] = [];
  const replies: number[] = [];
  page.on("response", (r) => {
    if (r.request().method() === "POST" && r.url() === scratch.base + "/api/config") replies.push(r.status());
  });
  await page.route("**/api/config", async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.continue();
    if (hold) {
      const response = await route.fetch();
      await new Promise<void>((go) => turns.push({ body: request.postData() ?? "", accept: !!request.headers()["x-accept-missing"], status: response.status(), go }));
      return route.fulfill({ response });
    }
    await fetch(`${scratch.base}${picked.url}`, { method: "DELETE", headers: { "X-Dashboard-Asset": "1" } });
    return route.continue();
  });
  const pick = async (url: string) => (await logoFile(page, url)).click();
  const drafted = (id: string) => expect.poll(() => page.evaluate((i) => Object.keys(localStorage).some((k) => k.startsWith("infopanel-dashboard:draft:") && localStorage.getItem(k)?.includes(i)), id)).toBe(true);
  try {
    await pick(picked.url);
    const notice = page.getByRole("alert").filter({ hasText: "deleted from the server" });
    await expect(notice).toBeVisible();

    // Tried again (on its way), changed to another image (queued), undone and saved anyway (queued).
    // Freeze the debounce so no newer write can hide an incorrect acknowledgement, however slow the runner.
    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now() + 60_000));
    hold = true;
    await notice.getByRole("button", { name: "Try again" }).click();
    await expect.poll(() => turns.length).toBe(1);
    await pick(other.url);
    await drafted(other.id);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+s"); // saves now: queued behind the first
    await page.keyboard.press("Control+z");
    await drafted(picked.id);
    await notice.getByRole("button", { name: "Save anyway" }).click();
    // The first is refused. The change is taken back up just before its own save is answered.
    expect(turns[0].body).toContain(picked.id);
    expect(turns[0].accept).toBe(false);
    // The server has refused it, and the page has not heard: the newer edit was made, and taken back, in between.
    expect(turns[0].status).toBe(422);
    expect(replies).toEqual([422]);
    const newer = ["sent picked", "draft other", "draft picked"];
    expect((await seen()).slice(-3)).toEqual(newer);
    turns[0].go();
    await expect.poll(() => turns.length).toBe(2);
    expect(replies).toEqual([422, 422]);
    expect(turns[1].body).toContain(other.id);
    await page.keyboard.press("Control+y");
    await drafted(other.id);
    const savedAnyway = page.waitForResponse((r) => r.request().method() === "POST" && !!r.request().headers()["x-accept-missing"]);
    turns[1].go();
    await expect.poll(() => turns.length).toBe(3);
    expect(turns[2].body).toContain(picked.id);
    expect(turns[2].accept).toBe(true);
    await drafted(other.id);
    // The refusal came after the newer edit; that edit's own answer came once it was taken up again, with Save anyway still to be answered.
    expect((await seen()).slice(-9)).toEqual([...newer, "answered 422", "sent other", "draft other", "answered 200", "draft other", "sent picked"]);
    turns[2].go();
    expect((await savedAnyway).status()).toBe(200);
    expect(await savedText(scratch)).toContain(picked.id);
    await drafted(other.id);
    // Only the still-pending edit can cause this last write.
    await page.clock.runFor(401);
    await expect.poll(() => turns.length).toBe(4);
    expect(turns[3].body).toContain(other.id);
    expect(turns[3].accept).toBe(false);
    hold = false;
    turns[3].go();
    await expect.poll(async () => (await savedText(scratch)).includes(other.id)).toBe(true);
    expect((await savedText(scratch)).includes(picked.id)).toBe(false);
    await expect(notice).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("infopanel-dashboard:draft:")).length)).toBe(0);
    expect(replies).toEqual([422, 422, 200, 200, 200]);
  } finally {
    hold = false;
    for (const turn of turns) turn.go();
    await page.unrouteAll({ behavior: "wait" });
  }
});
