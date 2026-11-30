import type { Page } from "@playwright/test";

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
