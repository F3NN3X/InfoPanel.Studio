import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { startScratch, type Scratch } from "../../tools/perf/scratch.mjs";
import { expect, test as base } from "./fixtures";
import { expandGroups } from "./qa-list";

// Widget QA v2's notes on a built page (`?qa`, src/qa/data/notes-store.ts): the app server keeps them in its data folder
// (sidegrid-server qa_notes.rs, `<data dir>/qa-notes.json`), here a scratch one per test (DASHBOARD_DATA_DIR), never the real folder or the
// repo's notes.json. A note written on a Screen zone carries where it was seen, outlives a reload, shows on the widget's Sizes, moves
// the list's dot, is listed by All widgets, exports, and deletes; Clear fixed asks first; an import merges in; and a build whose
// server keeps no notes shows the built ones read-only. Weather's MyDefault zone checks clean, so its dot shows the note.

const MY_DEFAULT = "1920x550/12x12/4,4";
// the spans these notes were written on; the page now picks sizes from the panel
const CLASSIC = "1x1,2x1,3x1,1x2,2x2,4x2";
// MyDefault's Weather zone, 3x5 at 475x224 px on MyDefault's own grid
const WEATHER = "Weather@zone:Weather-mwkvbrjl-478";
const AT = "MyDefault 1920x550 p1 · 475x224 px";
const TEXT = "The forecast row could take a fourth day.";

// each test its own server and data folder, so none depends on what another wrote
const test = base.extend<{ qa: Scratch }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads a fixture's dependencies from this destructuring.
  qa: async ({}, use) => {
    const qa = await startScratch({ env: { DASHBOARD_DEBUG: "1" } });
    await use(qa);
    qa.stop();
  },
});
test.use({ viewport: { width: 1920, height: 1080 } });

const open = async (page: Page, qa: Scratch, query: string, kind = "app") => {
  await page.goto(`${qa.base}/?qa&data=fixtures&${query}`);
  await page.waitForFunction(() => window.__qa2);
  await expect(page.locator("[data-qa2-canvas]")).toBeVisible();
  await expect(page.locator('[aria-label="Notes"][data-qa2-notes]')).toHaveAttribute("data-qa2-notes", kind);
};
const finding = (page: Page, text: string) => page.locator("[data-qa2-finding]", { hasText: text });
const card = (page: Page, text: string) => page.locator("li").filter({ has: finding(page, text) });
// on Screen the list is the page's zones: the zone's row carries the dot
const dot = (page: Page) => page.locator(`[data-qa2-frame-row="${WEATHER}"]`);
const file = (qa: Scratch) => path.join(qa.dataDir, "qa-notes.json");
/** Writes a note on the selected frame as the page does: `n`, the text, Ctrl+Enter. */
const writeNote = async (page: Page, label: string, text: string) => {
  await page.keyboard.press("n");
  await page.getByRole("textbox", { name: `Note on ${label}` }).fill(text);
  await page.keyboard.press("Control+Enter");
  await expect(page.locator("[data-qa2-notice]")).toHaveText("Saved.");
};

test("a note on a Screen zone: written with where it was seen, kept, listed, fixed, exported and deleted", async ({ page, qa }) => {
  await open(page, qa, `canvas=screen&layout=my-default&page=1&panel=${MY_DEFAULT}`);
  await expandGroups(page);
  await expect(dot(page)).toHaveAttribute("data-qa2-status", "ok");
  await page.locator(`[data-qa2-frame="${WEATHER}"] [data-zone-id]`).click();
  await expect(page.locator('[data-qa2-add-note="frame"]')).toHaveText("Note on Weather · 3x5…");
  await writeNote(page, "Weather · 3x5", TEXT);
  await expect(finding(page, TEXT)).toContainText(`seen at ${AT}`);
  await expect(dot(page)).toHaveAttribute("data-qa2-status", "note");

  // kept in the scratch data folder, so it outlives a reload
  expect(JSON.parse(fs.readFileSync(file(qa), "utf8"))).toEqual({ Weather: { "3x5": { text: TEXT, at: AT } } });
  await page.reload();
  await page.waitForFunction(() => window.__qa2);
  await expect(card(page, TEXT)).toBeVisible();

  // All widgets lists it; its row opens Weather's Sizes with its span selected, where the note shows too
  await page.locator('[data-qa2-chip="notes"]').click();
  await page.locator("[data-qa2-all-notes]").click();
  await page.locator('[data-qa2-note-row="Weather 3x5"]').click();
  expect(await page.evaluate(() => window.__qa2!.state())).toMatchObject({ w: "Weather", canvas: "sizes", sel: "Weather@3x5" });
  await page.locator("[data-qa2-all-notes]").click();
  await expect(card(page, TEXT)).toBeVisible();

  // an edit from the card keeps where it was seen, though it is made on Sizes
  await card(page, TEXT).locator('[data-qa2-note-action="edit"]').click();
  await page.getByRole("textbox", { name: "Note on 3x5" }).fill(`${TEXT} Or five.`);
  await page.keyboard.press("Control+Enter");
  await expect(finding(page, `${TEXT} Or five.`)).toContainText(`seen at ${AT}`);

  // fixed: the dot goes back to clean; Reopen and Delete stand in its card
  await page.evaluate(() => window.__qa2!.set({ canvas: "screen", w: "" }));
  await card(page, TEXT).locator('[data-qa2-note-action="fixed"]').click();
  await expect(card(page, TEXT).locator('[data-qa2-note-action="reopen"]')).toBeVisible();
  await expect(dot(page)).toHaveAttribute("data-qa2-status", "ok");

  // Export downloads the store's file
  await page.locator("[data-qa2-menu]").click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.locator("[data-qa2-export]").click()]);
  expect(download.suggestedFilename()).toBe("qa-notes.json");
  const exported = JSON.parse(fs.readFileSync((await download.path())!, "utf8"));
  expect(exported.Weather["3x5"]).toEqual({ text: `${TEXT} Or five.`, status: "fixed", at: AT });

  await card(page, TEXT).locator('[data-qa2-note-action="delete"]').click();
  await expect(card(page, TEXT)).toHaveCount(0);
  expect(fs.readFileSync(file(qa), "utf8")).toBe("{}\n");
});

test("Clear fixed asks first, and removes only the fixed notes", async ({ page, qa }) => {
  await open(page, qa, `w=Clock&spans=${CLASSIC}&panel=${MY_DEFAULT}`);
  await page.locator('[data-qa2-frame="Clock@2x1"] [data-qa-mounted]').click();
  await writeNote(page, "2x1", "Done soon.");
  await page.locator('[data-qa2-frame="Clock@1x1"] [data-qa-mounted]').click();
  await writeNote(page, "1x1", "Still to do.");
  await card(page, "Done soon.").locator('[data-qa2-note-action="fixed"]').click();
  await expect(card(page, "Done soon.").locator('[data-qa2-note-action="reopen"]')).toBeVisible();

  // the notes were written in the Notes tab; the chips are the Findings tab's
  await page.getByRole("tab", { name: /^Findings/ }).click();
  await page.locator('[data-qa2-chip="notes"]').click();
  await page.locator("[data-qa2-all-notes]").click();
  await expect(page.locator("[data-qa2-note-row]")).toHaveCount(1);
  const clear = page.locator("[data-qa2-clear-fixed]");
  await expect(clear).toHaveText("Clear 1 fixed");
  // kept, or Esc: nothing goes, and the selection stays
  const question = page.getByRole("alertdialog", { name: "Remove the 1 fixed note?" });
  const selected = await page.evaluate(() => window.__qa2!.state().sel);
  await clear.click();
  await question.getByRole("button", { name: "Keep note" }).click();
  await expect(question).toHaveCount(0);
  await clear.click();
  await expect(question.getByRole("button", { name: "Keep note" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await expect(clear).toBeFocused();
  expect(await page.evaluate(() => window.__qa2!.state().sel)).toBe(selected);
  expect(Object.keys(JSON.parse(fs.readFileSync(file(qa), "utf8")).Clock)).toEqual(["2x1", "1x1"]);
  await clear.click();
  await question.getByRole("button", { name: "Remove note" }).click();
  await expect(page.locator("[data-qa2-notice]")).toHaveText("Cleared 1 fixed note.");
  await expect(clear).toHaveCount(0);
  expect(JSON.parse(fs.readFileSync(file(qa), "utf8"))).toEqual({ Clock: { "1x1": "Still to do." } });
});

test("an imported notes file merges in at once, the imported text winning, and says what it did", async ({ page, qa }) => {
  await open(page, qa, `w=Clock&spans=${CLASSIC}&panel=${MY_DEFAULT}`);
  await page.locator('[data-qa2-frame="Clock@2x1"] [data-qa-mounted]').click();
  await writeNote(page, "2x1", "Mine.");
  await page.locator("[data-qa2-menu]").click();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator("[data-qa2-import]").click()]);
  await chooser.setFiles({ name: "theirs.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ Clock: { "2x1": "Theirs.", "1x1": "New." }, Weather: { "*": "Whole." } })) });
  await expect(page.locator("[data-qa2-notice]")).toHaveText("Imported theirs.json: 2 added, 1 replaced (the imported text wins), 0 the same.");
  expect(JSON.parse(fs.readFileSync(file(qa), "utf8"))).toEqual({ Clock: { "2x1": "Theirs.", "1x1": "New." }, Weather: { "*": "Whole." } });
  await expect(finding(page, "Theirs.")).toBeVisible();

  // a file with a note the store refuses brings in nothing
  await page.locator("[data-qa2-menu]").click();
  const [again] = await Promise.all([page.waitForEvent("filechooser"), page.locator("[data-qa2-import]").click()]);
  await again.setFiles({ name: "bad.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ Clock: { "4x2": "Fine.", "view:x": { text: "t", at: "a".repeat(301) } } })) });
  await expect(page.locator("[data-qa2-notice]")).toHaveText("Not imported: Clock view:x: at longer than 300 characters.");
  expect(Object.keys(JSON.parse(fs.readFileSync(file(qa), "utf8")).Clock)).toEqual(["2x1", "1x1"]);
});

test("a build whose server keeps no notes shows the built notes read-only, and an action copies its JSON", async ({ page, qa }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: qa.base });
  await page.route("**/api/qa/notes", (route) => route.fulfill({ status: 404, body: "" }));
  await open(page, qa, `w=CodingAgents&spans=${CLASSIC}&panel=${MY_DEFAULT}`, "read-only");
  const built = card(page, "Room for a sparkline of today's tokens beside").first();
  await expect(built).toBeVisible();
  await expect(page.locator("[data-qa2-notes-problem]")).toHaveCount(0);
  await built.locator('[data-qa2-note-action="fixed"]').click();
  await expect(built.locator('[data-qa2-note-action="fixed"]')).toHaveText("Copy as fixed");
  await expect(page.locator("[data-qa2-notice]")).toHaveText("Copied CodingAgents's notes as JSON: paste them over its entry in src/qa/data/notes.json.");
  const copied = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
  expect(copied.CodingAgents["2x1"]).toEqual({ text: "Room for a sparkline of today's tokens beside the session count.", status: "fixed" });
  expect(fs.existsSync(file(qa))).toBe(false);
});

test("a notes file broken by hand is said, not hidden: the page reads the built notes meanwhile", async ({ page, qa }) => {
  fs.writeFileSync(file(qa), '{ "bad id": {} }');
  await open(page, qa, `w=CodingAgents&spans=${CLASSIC}&panel=${MY_DEFAULT}`, "read-only");
  await expect(page.locator("[data-qa2-notes-problem]")).toContainText("qa-notes.json is not a notes file now (bad id: not a widget id); fix it by hand first");
  // fixed by hand, the page takes the app's notes the next time it is focused
  fs.writeFileSync(file(qa), "{}\n");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.locator('[aria-label="Notes"][data-qa2-notes]')).toHaveAttribute("data-qa2-notes", "app");
  await expect(page.locator("[data-qa2-notes-problem]")).toHaveCount(0);
});
