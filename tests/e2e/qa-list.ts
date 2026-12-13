import type { Page } from "@playwright/test";

/**
 * Opens every collapsed group of Widget QA's widget list (the groups start collapsed but the current widget's), so a spec can reach a row
 * of any widget. A search opens them all too; this is for the specs that read or click rows without one.
 */
export async function expandGroups(page: Page): Promise<void> {
  const closed = page.locator('[data-qa2-list] button[aria-expanded="false"]');
  while (await closed.count()) await closed.first().click();
}
