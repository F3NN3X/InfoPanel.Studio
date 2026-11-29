import { expect, openFixture, shoot, test } from "./harness";

// The shell after Declutter D2: the status bar is gone from the desktop editor, and what the kiosks show is the screen icon
// of the page bar's tab and the line in All pages. The sliders button is gone with its job in the breadcrumb's dropdown.

test("the kiosk line is in All pages, not in a status bar, and there is no status bar", async ({ page, scratch }) => {
  await openFixture(page, scratch.base, "screen");
  await expect(page.locator("footer")).toHaveCount(0);
  await expect(page.getByTestId("page-bar")).toBeVisible();
  await shoot(page, "page-bar");
  await page.getByRole("button", { name: "All pages" }).click();
  await expect(page.getByRole("dialog", { name: /^All pages in/ }).getByRole("status")).toHaveText(/Kiosks show|No kiosk shows/);
  await shoot(page, "all-pages");
});

test("the breadcrumb has Screen settings… and no sliders button", async ({ page, scratch }) => {
  await openFixture(page, scratch.base, "screen");
  await expect(page.locator("header").getByRole("button", { name: /settings$/ })).toHaveCount(0);
  await page.getByTitle("Switch screen or page").click();
  const entry = page.getByRole("button", { name: "Screen settings…" });
  await expect(entry).toBeVisible();
  await shoot(page, "breadcrumb");
  await entry.click();
  // The drawer is a modal dialog: the page behind it is inert until Esc closes it.
  await expect(page.getByLabel("Screen details")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Studio views" }).getByRole("button", { name: /^Edit / })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("navigation", { name: "Studio views" }).getByRole("button", { name: /^Edit / })).toBeVisible();
});
