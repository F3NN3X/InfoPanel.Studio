import { expect, type Page } from "@playwright/test";

/**
 * Opens a fold of the builder or the gauge editor (a titled group that starts closed: Style, Layout, Shows when, Details, Sizes,
 * Snippets, Advanced, Range and zones) unless it is open already. A fold that is not on the page is left alone, so a step can name
 * the fold its field lives in before it picks the block that has one. The open state lasts for the page's session.
 */
export async function openFold(page: Page, title: string): Promise<void> {
  const head = page.locator(`[data-fold="${title}"] > button`).first();
  if ((await head.count()) === 0) return;
  if ((await head.getAttribute("aria-expanded")) === "false") await head.click();
}

/** Picks an item of the recipe bar's ⋯ menu (Export, Discard changes). */
export async function pickRecipeAction(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: "More recipe actions" }).click();
  await page.getByRole("menuitem", { name }).click();
}

/**
 * Saves the open recipe's edits and waits until the page has taken the save's answer. "Saved <name>" alone may be the save before's: the
 * message stays for a few seconds, so a second save read what the server held before it.
 */
export async function saveRecipe(page: Page, name: string): Promise<void> {
  const chip = page.getByText("Recipe · saved", { exact: true });
  await expect(chip).toHaveCount(0);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(chip).toBeVisible();
  await expect(page.getByText(`Saved ${name}`).first()).toBeVisible();
}
