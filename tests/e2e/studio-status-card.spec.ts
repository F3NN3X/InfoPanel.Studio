import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, manifest, test } from "./fixtures";
import type { Scratch } from "../../tools/perf/scratch.mjs";

// The sidebar's status card (Live and the Data API in one popover) and the sidebar's default in Edit.

async function openStudio(page: Page, scratch: Scratch): Promise<void> {
  // A returning browser (as in studio-basics): its local copy already names the fake Data API.
  const local = fs.readFileSync(path.join(scratch.dataDir, "config.json"), "utf8");
  await page.addInitScript((value) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("infopanel-dashboard:config:v1", value);
  }, local);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(`${scratch.base}/?studio=1&profile=${manifest.profiles.light}`);
  await page.getByRole("navigation", { name: "Studio views" }).getByRole("button", { name: /^Screens/ }).waitFor();
}

const sidebar = (page: Page) => page.getByRole("complementary", { name: "Studio sidebar" });
const card = (page: Page) => sidebar(page).getByRole("button", { name: /Data API · /i });
const popover = (page: Page) => page.getByRole("dialog", { name: "Live and Data API" });

test("the status card opens one popover with every Live and Data API control", async ({ page, scratch }) => {
  await openStudio(page, scratch);
  await card(page).click();
  const pop = popover(page);
  await expect(pop.getByRole("heading", { name: "Live" })).toBeVisible();
  await expect(pop.getByRole("heading", { name: "Data API" })).toBeVisible();
  // Live
  await expect(pop.getByRole("radiogroup", { name: /^Show on .* kiosks$/ })).toBeVisible();
  await expect(pop.getByRole("switch", { name: "Rotation" })).toBeVisible();
  await expect(pop.getByRole("slider", { name: "Dim screens" })).toBeVisible();
  await expect(pop.getByRole("switch", { name: "Dynamic Island" })).toBeVisible();
  await expect(pop.getByRole("button", { name: "Reload all kiosks" })).toBeVisible();
  await expect(pop.getByRole("button", { name: "Open kiosk view" })).toBeVisible();
  // the Data API
  await expect(pop.getByLabel("Data API URL")).toBeVisible();
  await expect(pop.getByRole("button", { name: /^(Test connection|Retry now)$/ })).toBeVisible();
  await pop.getByRole("button", { name: /^Data sources/ }).click();
  await expect(popover(page)).toHaveCount(0);
  await expect(sidebar(page).getByRole("button", { name: "Data sources" })).toHaveAttribute("aria-current", "page");
});

test("each line of the card opens at its own section, and Escape returns focus to the card", async ({ page, scratch }) => {
  await openStudio(page, scratch);
  await card(page).getByText(/^Data API · /).click();
  await expect(popover(page).getByRole("heading", { name: "Data API" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(popover(page)).toHaveCount(0);
  await expect(card(page)).toBeFocused();
  await card(page).getByText(/displays? live$|^No displays live$/).click();
  await expect(popover(page).getByRole("heading", { name: "Live" })).toBeFocused();
});

test("Ctrl K's Open Live and Data > Connection open the card's popover at the right section", async ({ page, scratch }) => {
  await openStudio(page, scratch);
  const run = async (query: string) => {
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox", { name: "Command" }).fill(query);
    await page.getByRole("option", { name: query }).first().click();
  };
  await run("Open Live");
  await expect(popover(page).getByRole("heading", { name: "Live" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(popover(page)).toHaveCount(0);
  await run("Data › Connection");
  await expect(popover(page).getByRole("heading", { name: "Data API" })).toBeFocused();
});

test("Edit opens with the sidebar collapsed until the user toggles it, and the choice then holds on every view", async ({ page, scratch }) => {
  await openStudio(page, scratch);
  const nav = page.getByRole("navigation", { name: "Studio views" });
  await expect(sidebar(page).getByRole("button", { name: "Collapse sidebar" })).toBeVisible();
  await nav.getByRole("button", { name: /^Edit / }).click();
  await expect(sidebar(page).getByRole("button", { name: "Expand sidebar" })).toBeVisible();
  await sidebar(page).getByRole("button", { name: "Expand sidebar" }).click();
  await nav.getByRole("button", { name: "Screens" }).click();
  await expect(sidebar(page).getByRole("button", { name: "Collapse sidebar" })).toBeVisible();
  await nav.getByRole("button", { name: /^Edit / }).click();
  await expect(sidebar(page).getByRole("button", { name: "Collapse sidebar" })).toBeVisible();
});
