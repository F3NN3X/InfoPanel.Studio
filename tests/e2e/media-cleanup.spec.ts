import fs from "node:fs";
import path from "node:path";
import { expect, manifest, test } from "./fixtures";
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

const status = async (scratch: Scratch, url: string) => (await fetch(`${scratch.base}${url}`)).status;

test("clean up keeps an image another editor, a draft or a migration backup started to use after the list was read", async ({ page, context, scratch }) => {
  const orphan = await upload(scratch, "orphan");
  const saved = await upload(scratch, "saved");
  const drafted = await upload(scratch, "drafted");
  const backedUp = await upload(scratch, "backed up");
  // A widget's image setting (the status bar's logo) has the popover.
  await page.goto(`${scratch.base}/?studio=1&profile=${manifest.profiles.heavy}`);
  await page.getByRole("navigation", { name: "Studio views" }).getByRole("button", { name: /^Edit / }).click();
  await page.locator('[data-zone-id="perf-statusbar"]').click();
  await page.getByRole("button", { name: "Logo", exact: true }).click();
  await page.getByTitle("Uploaded files").click();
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
