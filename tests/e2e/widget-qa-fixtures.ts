import type { Page } from "@playwright/test";
import { expect } from "./fixtures";

/**
 * Mounts every frame of the old Widget QA page (`?widget-qa`, `__qaMountAll`) and fails unless the page settled: its own specs' helper,
 * which goes with the page (the other specs read `?qa` through `fixtures.ts`'s `qaReady`).
 */
export async function mountAll(page: Page): Promise<void> {
  await page.waitForFunction(() => window.__qaMountAll);
  expect(await page.evaluate(() => window.__qaMountAll?.()), "the Widget QA page settled after mounting every frame").toBe(true);
}
