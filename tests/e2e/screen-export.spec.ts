import fs from "node:fs";
import type { Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { expect, manifest, saveConfig, test, watchErrors } from "./fixtures";
import type { Scratch } from "../../tools/perf/scratch.mjs";

// Export this screen against the real server: the file it saves holds the screen's images, and importing it on a server
// that no longer has them puts each back in its place.

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+yRZkAAAAASUVORK5CYII=", "base64");
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#22d3ee"/></svg>';

interface Placed {
  module: string;
  settings?: Record<string, unknown>;
}
interface Config {
  profiles: { id: string; name: string; background?: { src?: string }; pages: { placements: Placed[] }[] }[];
}

const upload = async (scratch: Scratch, type: string, body: Buffer<ArrayBuffer> | string): Promise<string> => {
  const res = await fetch(`${scratch.base}/api/assets`, { method: "POST", headers: { "Content-Type": type, "X-Dashboard-Asset": "1" }, body });
  expect(res.status).toBe(200);
  return ((await res.json()) as { url: string }).url;
};
const config = async (scratch: Scratch) => (await (await fetch(`${scratch.base}/api/config`)).json()) as Config;
const bytes = async (scratch: Scratch, url: string) => Buffer.from(await (await fetch(`${scratch.base}${url}`)).arrayBuffer());

/** The heavy screen with a background of its own and a logo on its Status Bar. */
async function withImages(scratch: Scratch): Promise<{ background: string; logo: string }> {
  const background = await upload(scratch, "image/png", Buffer.concat([PNG, Buffer.alloc(200_000, 7)]));
  const logo = await upload(scratch, "image/svg+xml", SVG);
  const c = await config(scratch);
  const screen = c.profiles.find((p) => p.id === manifest.profiles.heavy)!;
  screen.background = { ...screen.background, type: "image", src: background } as Config["profiles"][number]["background"];
  const bar = screen.pages.flatMap((p) => p.placements).find((p) => p.module === "StatusBar")!;
  bar.settings = { ...bar.settings, logoImage: logo };
  expect((await saveConfig(scratch.base, c)).status).toBe(200);
  return { background, logo };
}

async function openExport(page: Page, scratch: Scratch) {
  await page.goto(`${scratch.base}/?studio=1&profile=${manifest.profiles.heavy}`);
  await page.getByRole("navigation", { name: "Studio views" }).getByRole("button", { name: /^Screens/ }).click();
  await page.getByRole("button", { name: "Import, export and back up" }).click();
  await page.getByRole("menuitem", { name: "Export & back up…" }).click();
  return page.getByRole("region", { name: "Export this screen" });
}

test("a screen's file carries its images, and its import puts them back where they were", async ({ page, context, scratch }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const { errors } = watchErrors(page);
  const was = await withImages(scratch);
  const files = { background: await bytes(scratch, was.background), logo: await bytes(scratch, was.logo) };
  const row = await openExport(page, scratch);
  const [download] = await Promise.all([page.waitForEvent("download"), row.getByRole("button", { name: "Export screen" }).click()]);
  const text = fs.readFileSync(await download.path(), "utf8");
  await row.getByRole("button", { name: "Copy JSON" }).click();
  await expect(row.getByRole("button", { name: "Copied" })).toBeVisible();
  // Windows' clipboard gives line breaks back as it keeps them
  expect((await page.evaluate(() => navigator.clipboard.readText())).replaceAll("\r\n", "\n")).toBe(text);
  const { assets } = JSON.parse(text) as { assets: { id: string; data: string }[] };
  for (const [url, file] of [[was.background, files.background], [was.logo, files.logo]] as const) {
    expect(Buffer.from(assets.find((a) => url.endsWith(a.id))!.data, "base64").equals(file)).toBe(true);
  }
  await page.keyboard.press("Escape");

  // as on another PC: the server has neither image
  for (const url of [was.background, was.logo]) {
    expect((await fetch(`${scratch.base}${url}`, { method: "DELETE", headers: { "X-Dashboard-Asset": "1" } })).ok).toBe(true);
    expect((await fetch(`${scratch.base}${url}`)).status).toBe(404);
  }
  const before = (await config(scratch)).profiles.length;
  await page.getByRole("button", { name: "Import, export and back up" }).click();
  await page.getByRole("menuitem", { name: "Import", exact: true }).click();
  const door = page.getByRole("dialog", { name: "Import" });
  await door.getByLabel("Choose files to import").setInputFiles({ name: "screen.json", mimeType: "application/json", buffer: Buffer.from(text) });
  await door.getByRole("button", { name: /^Import/ }).last().click();
  await expect.poll(async () => (await config(scratch)).profiles.length).toBe(before + 1);
  const back = (await config(scratch)).profiles.at(-1)!;
  const logo = back.pages.flatMap((p) => p.placements).find((p) => p.module === "StatusBar")!.settings!.logoImage as string;
  expect((await bytes(scratch, back.background!.src!)).equals(files.background)).toBe(true);
  expect((await bytes(scratch, logo)).equals(files.logo)).toBe(true);
  expect(back.background!.src).toContain(createHash("sha256").update(files.background).digest("hex"));
  expect(errors.filter((e) => !e.includes("404"))).toEqual([]);
});

test("the sheet tells an image that couldn't be read from one that is gone, and Try again reads it", async ({ page, scratch }) => {
  const { background, logo } = await withImages(scratch);
  await page.route(`**${background}`, (route) => route.fulfill({ status: 503 }));
  await page.route(`**${logo}`, (route) => route.fulfill({ status: 404 }));
  const row = await openExport(page, scratch);
  await expect(row).toContainText("Left out: an image that couldn’t be read · an image no longer on the server");
  await page.unroute(`**${background}`);
  await row.getByRole("button", { name: "Try again" }).click();
  await expect(row).toContainText("Left out: an image no longer on the server");
  // the keyboard goes on from the row
  await expect(row).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(row.getByRole("button", { name: "Export screen" })).toBeFocused();
  await expect(row.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await page.unroute(`**${logo}`);
});
