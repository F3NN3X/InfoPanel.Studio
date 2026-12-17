import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { startScratch, type Scratch } from "../../tools/perf/scratch.mjs";
import { expect, test } from "./fixtures";
import { expandGroups } from "./qa-list";

// Widget QA's Gate 1 design states (`?qa&design=<scene>`, src/qa/page/design): the redesign's target states drawn on the real page with
// fixture data. Each new control is driven here and its result read back through `window.__qa2` (the URL state, the frames) and the DOM.
// MyDefault's own Panel has cells of 155.67x41.5 px; the design states draw CodingAgents at the spans that make sense for them.

const MY_DEFAULT = "1920x550/12x12/4,4";
const FRAME = "CodingAgents@2x4";

let qa: Scratch;
test.beforeAll(async () => {
  qa = await startScratch({ env: { DASHBOARD_DEBUG: "1" } });
  fs.copyFileSync(path.resolve("src/qa/data/notes.json"), path.join(qa.dataDir, "qa-notes.json"));
});
test.afterAll(() => qa.stop());
test.use({ viewport: { width: 1600, height: 900 } });

const open = async (page: Page, scene: string, query = "") => {
  await page.goto(`${qa.base}/?qa&data=fixtures&w=CodingAgents&panel=${MY_DEFAULT}&sel=${FRAME}&design=${scene}${query}`);
  await page.waitForFunction(() => window.__qa2);
  // a tweaked frame is not checked until the tweak is saved or discarded, so there it is not waited for
  if (scene !== "tweak") await page.evaluate(() => window.__qa2!.ready());
};
const selected = (page: Page) => page.evaluate(() => window.__qa2!.state().sel);

test("the list: a red dot for unaccepted issues, amber for flags, a note marker, a tooltip with the counts", async ({ page }) => {
  await open(page, "list");
  await expandGroups(page);
  const kpi = page.locator('[data-qa2-widget="KpiTiles"]');
  await expect(kpi).toHaveAttribute("data-qa2-dot", "error");
  await expect(kpi.locator("[role=img]")).toHaveAttribute("aria-label", "3 issues · 4 flags");
  const menu = page.locator('[data-qa2-widget="MenuBar"]');
  await expect(menu).toHaveAttribute("data-qa2-dot", "warn");
  await expect(menu.locator("[data-qa2-note-marker]")).toHaveCount(1);
  // accepted findings are in the tooltip, never the dot
  await expect(page.locator('[data-qa2-widget="SystemOverview"] [role=img]')).toHaveAttribute("aria-label", "2 flags · 2 accepted");
  await expect(page.locator('[data-qa2-widget="Fans"]')).toHaveAttribute("data-qa2-dot", "ok");
});

test("the list sorts by most findings first, and back by category", async ({ page }) => {
  await open(page, "list");
  await expandGroups(page);
  const first = () => page.locator("[data-qa2-list] [data-qa2-widget]").first().getAttribute("data-qa2-widget");
  await expect(page.locator("[data-qa2-list]")).toHaveAttribute("data-qa2-sort", "category");
  expect(await first()).toBe("AppSurfaces");
  await page.getByRole("radio", { name: "Most findings" }).click();
  await expect(page.locator("[data-qa2-list]")).toHaveAttribute("data-qa2-sort", "findings");
  expect(await first()).toBe("KpiTiles");
  const order = await page.locator("[data-qa2-list] [data-qa2-widget]").evaluateAll((els) => els.slice(0, 4).map((e) => e.getAttribute("data-qa2-widget")));
  expect(order).toEqual(["KpiTiles", "CodingAgents", "ProcessList", "MenuBar"]);
  await page.getByRole("radio", { name: "By category" }).click();
  expect(await first()).toBe("AppSurfaces");
});

test("a grouped finding: the sizes it shows at select their frames, the element is named by part with its DOM path", async ({ page }) => {
  await open(page, "group");
  const card = page.locator('[data-qa2-group="g-value-bottom"]');
  await expect(card).toContainText("Value cut off 9 px at the bottom");
  await expect(card.locator("[data-qa2-part]")).toHaveText("CodingAgents › header.value");
  await expect(card).toContainText("div.relative.flex:nth-child(1)");
  await expect(card.locator("[data-qa2-group-size]")).toHaveCount(3);
  await card.locator('[data-qa2-group-size="CodingAgents@3x4"]').click();
  expect(await selected(page)).toBe("CodingAgents@3x4");
  await expect(card.locator('[data-qa2-group-size="CodingAgents@3x4"]')).toHaveAttribute("aria-pressed", "true");
  // an element with no part says so
  await expect(page.locator('[data-qa2-group="g-contrast"]')).toContainText("no part name");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: qa.base });
  await card.locator("[data-qa2-copy-path]").click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("div.relative.flex:nth-child(1) > span.tabular-nums");
});

test("Accepted: a reason, the Accepted chip, out of the red counts, and back with Reopen", async ({ page }) => {
  await open(page, "group");
  await expect(page.locator('[data-qa2-chip="issues"]')).toHaveText("Issues 2");
  await expect(page.locator('[data-qa2-chip="accepted"]')).toHaveText("Accepted 1");
  const card = page.locator('[data-qa2-group="g-label-right"]');
  await card.locator("[data-qa2-accept]").click();
  await card.locator("[data-qa2-accept-reason-input]").fill("Known: clipped on a one-row strip by design.");
  await card.locator("[data-qa2-accept-confirm]").click();
  await expect(page.locator('[data-qa2-chip="issues"]')).toHaveText("Issues 1");
  await expect(page.locator('[data-qa2-chip="accepted"]')).toHaveText("Accepted 2");
  await page.locator('[data-qa2-chip="accepted"]').click();
  const accepted = page.locator('[data-qa2-group="g-label-right"]');
  await expect(accepted.locator("[data-qa2-accepted-chip]")).toHaveText("Accepted");
  await expect(accepted.locator("[data-qa2-accept-reason]")).toHaveText("Known: clipped on a one-row strip by design.");
  await expect(page.locator("[data-qa2-group]")).toHaveCount(2);
  await accepted.locator("[data-qa2-reopen]").click();
  await expect(page.locator('[data-qa2-chip="accepted"]')).toHaveText("Accepted 1");
});

test("Esc closes the reason field without accepting", async ({ page }) => {
  await open(page, "group");
  const card = page.locator('[data-qa2-group="g-label-right"]');
  await card.locator("[data-qa2-accept]").click();
  await expect(card.locator("[data-qa2-accept-reason-input]")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(card.locator("[data-qa2-accept-reason-input]")).toHaveCount(0);
  await expect(page.locator('[data-qa2-chip="accepted"]')).toHaveText("Accepted 1");
});

test("the Copy button: a click copies this widget; the arrow offers This widget and Everything", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: qa.base });
  await open(page, "list");
  await page.locator("[data-qa2-copy]").click();
  await expect(page.locator("[data-qa2-copy]")).toHaveText("Copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("CodingAgents");
  await page.locator("[data-qa2-copy-menu]").click();
  await expect(page.getByRole("menuitem")).toHaveText([/This widget/, /Everything/]);
  // Everything is on once the page holds a finding or a note, off (with the reason as its title) before
  const held = Number(await page.locator("[data-qa2-check-all]").getAttribute("data-qa2-total"));
  if (!held) {
    await expect(page.locator("[data-qa2-copy-all]")).toHaveAttribute("aria-disabled", "true");
    await expect(page.locator("[data-qa2-copy-all]")).toHaveAttribute("title", /Nothing checked or noted yet/);
  } else {
    await page.locator("[data-qa2-copy-all]").click();
    await expect(page.locator("[data-qa2-copy]")).toHaveText("Copied");
  }
  // the two top-bar buttons it replaces are gone
  await expect(page.getByRole("button", { name: "Copy for agent" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Copy all" })).toHaveCount(0);
});

test("the picker: p enters pick mode, the part under the pointer is named, a click picks it, Esc leaves", async ({ page }) => {
  await open(page, "list");
  // the Pick button is the Inspect tab's
  await page.getByRole("tab", { name: "Inspect" }).click();
  const pick = page.locator("[data-qa2-pick]");
  await expect(pick).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("p");
  await expect(pick).toHaveAttribute("aria-pressed", "true");
  const label = page.locator(`[data-qa2-box="${FRAME}"] [data-part="num"]`).first();
  const at = (await label.boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await expect(page.locator("[data-qa2-pick-label]")).toContainText(/CodingAgents › card(\.header)?\.num/);
  await expect(page.locator("[data-qa2-pick-label]")).toContainText("×");
  await page.keyboard.press("Escape");
  await expect(pick).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("[data-qa2-pick-label]")).toHaveCount(0);
  // pick again and click: the inspector shows the element, and focus is on it
  await pick.click();
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await expect(page.locator("[data-qa2-picked]")).toHaveAttribute("data-qa2-picked", /^CodingAgents › card(\.header)?\.num$/);
  await expect(page.locator("[data-qa2-picked-heading]")).toBeFocused();
  expect(await selected(page)).toBe(FRAME);
});

test("keyboard picking: the arrow keys walk parent, child and siblings, Enter picks", async ({ page }) => {
  await open(page, "picker");
  const name = () => page.locator("[data-qa2-pick-label]").textContent();
  await page.keyboard.press("ArrowDown");
  expect(await name()).toMatch(/^CodingAgents › card · /);
  await page.keyboard.press("ArrowDown");
  const child = await name();
  expect(child).toMatch(/^CodingAgents › card\.\w+ · /);
  await page.keyboard.press("ArrowRight");
  const sibling = await name();
  expect(sibling).not.toBe(child);
  await page.keyboard.press("ArrowLeft");
  expect(await name()).toBe(child);
  await page.keyboard.press("ArrowUp");
  expect(await name()).toMatch(/^CodingAgents › card · /);
  await expect(page.locator("[data-qa2-pick-live]")).toContainText("CodingAgents › card");
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-qa2-picked]")).toHaveAttribute("data-qa2-picked", "CodingAgents › card");
  await expect(page.locator("[data-qa2-pick]")).toHaveAttribute("aria-pressed", "false");
});

test("the picked element lists its box, font, colour, padding and gap", async ({ page }) => {
  await open(page, "picker");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  const panel = page.locator("[data-qa2-picked]");
  for (const row of ["Box", "Font", "Weight", "Colour", "Padding", "Gap", "Source"]) await expect(panel.getByText(row, { exact: true })).toBeVisible();
});

test("Tab runs from the picked element on to the Tweak panel, in order", async ({ page }) => {
  await open(page, "list");
  await page.keyboard.press("p");
  const num = (await page.locator(`[data-qa2-box="${FRAME}"] [data-part="num"]`).first().boundingBox())!;
  await page.mouse.click(num.x + num.width / 2, num.y + num.height / 2);
  await expect(page.locator("[data-qa2-picked-heading]")).toBeFocused();
  // the heading holds focus; Save waits (nothing to save yet), so Tab goes Discard, then the six controls in the panel's order
  const order: string[] = [];
  for (let i = 0; i < 9; i++) {
    await page.keyboard.press("Tab");
    order.push(
      await page.evaluate(() => {
        const d = (document.activeElement as HTMLElement | null)?.dataset ?? {};
        const key = Object.keys(d).find((k) => k.startsWith("qa2Tweak"));
        return key ? `${key.slice(8).toLowerCase()}${d[key] ? `:${d[key]}` : ""}` : "?";
      }),
    );
  }
  expect(order.slice(0, 8)).toEqual(["discard", "input:font-size", "input:font-weight", "input:padding", "sides", "input:gap", "input:color", "input:hidden"]);
});

test("Tweak: two changes draw live on the frame, make a one-line diff, and Discard puts everything back", async ({ page }) => {
  await open(page, "tweak");
  await expect(page.locator("[data-qa2-tweak-panel]")).toBeVisible();
  const diff = page.locator("[data-qa2-tweak-diff]");
  await expect(diff).toContainText("num: font-size");
  await expect(diff).toContainText("card: gap");
  // the six properties and nothing more
  await expect(page.locator("[data-qa2-tweak-panel] [data-qa2-tweak-input]")).toHaveCount(6);
  await expect(page.locator("[data-qa2-tweak-sides]")).toBeVisible();
  const num = page.locator(`[data-qa2-box="${FRAME}"] [data-part="num"]`).first();
  const before = Number((await diff.textContent())!.match(/font-size (\d+)/)![1]);
  expect(await num.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBe(before + 4);
  await expect(page.locator("[data-qa2-tweak]")).toHaveCount(2);
  await page.locator("[data-qa2-tweak-discard]").click();
  await expect(page.locator("[data-qa2-tweak]")).toHaveCount(0);
  expect(await num.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBe(before);
  await expect(diff).toHaveText("No changes yet.");
});

test("Tweak: per-side padding, hide, and Save turns the changes into a note and drops them from the frame", async ({ page }) => {
  await open(page, "tweak");
  await page.locator("[data-qa2-tweak-sides]").click();
  await page.locator('[data-qa2-tweak-input="padding-top"]').fill("9");
  await page.locator('[data-qa2-tweak-input="hidden"]').check();
  await expect(page.locator("[data-qa2-tweak-diff]")).toContainText("hidden");
  await expect(page.locator("[data-qa2-tweak-diff]")).toContainText("padding");
  await page.locator("[data-qa2-tweak-save]").click();
  await expect(page.locator("[data-qa2-notice]")).toContainText("Saved as a note, with the diff: num: font-size");
  await expect(page.locator("[data-qa2-tweak]")).toHaveCount(0);
  await expect(page.locator("[data-qa2-tweak-panel]")).toHaveCount(0);
});

test("a note's box: drawn by a drag on the frame, redrawn from fractions, removable", async ({ page }) => {
  await open(page, "box");
  await expect(page.locator("[data-qa2-markup-draw-toggle]")).toHaveAttribute("aria-pressed", "true");
  const frame = page.locator(`[data-qa2-markup="${FRAME}"]`);
  const fixture = await frame.locator("[data-qa2-markup-box]").boundingBox();
  const box = (await frame.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.9, { steps: 5 });
  await page.mouse.up();
  const drawn = (await frame.locator("[data-qa2-markup-box]").boundingBox())!;
  expect(drawn.x).toBeGreaterThan(fixture!.x + 20);
  expect(drawn.width).toBeCloseTo(box.width * 0.4, -1);
  // it is fractions of the frame: the keyboard moves it too
  await frame.locator("[data-qa2-markup-box]").focus();
  await page.keyboard.press("ArrowLeft");
  expect((await frame.locator("[data-qa2-markup-box]").boundingBox())!.x).toBeLessThan(drawn.x);
  await page.locator("[data-qa2-markup-clear]").click();
  await expect(page.locator("[data-qa2-markup-box]")).toHaveCount(0);
});

test("a proposal: before and after in a slider, the one-line diff, Confirm and Reject", async ({ page }) => {
  await open(page, "proposal");
  const card = page.locator('[data-qa2-design-note="proposal"]');
  await expect(card.locator("[data-qa2-slider]")).toBeVisible();
  await expect(card.locator("[data-qa2-proof-line]")).toHaveText(/^1 finding gone · num: font-size \d+ → \d+ px · no new findings$/);
  await card.locator("[data-qa2-slider]").fill("20");
  await expect(card.locator("[data-qa2-after]")).toHaveCSS("clip-path", /inset\(0(px)? 0(px)? 0(px)? 20%\)/);
  await card.locator('[data-qa2-proof-action="reject"]').click();
  await expect(card).toContainText("Kept open.");
  await card.getByRole("button", { name: "Show the proof again" }).click();
  await card.locator('[data-qa2-proof-action="confirm"]').click();
  await expect(page.locator('[data-qa2-design-note="confirmed"]')).toBeVisible();
});

test("Sizes: the header names the rule, Fit and 100 % change the zoom, Classic sizes brings back the fixed list", async ({ page }) => {
  await open(page, "sizes");
  await expect(page.locator("[data-qa2-sizes-rule]")).toHaveText("Sizes for 156×42 cells · 2 from your screens");
  const spans = () => page.evaluate(() => window.__qa2!.frames().map((f) => f.span));
  expect(await spans()).toEqual(["1x2", "2x4", "3x4", "4x6"]);
  const fitted = Number(await page.locator("[data-qa2-zoom]").getAttribute("data-qa2-zoom"));
  expect(fitted).toBeGreaterThanOrEqual(50);
  await page.getByRole("radio", { name: "100 %" }).click();
  await expect(page.locator("[data-qa2-zoom]")).toHaveAttribute("data-qa2-zoom", "100");
  const wide = await page.locator('[data-qa2-box="CodingAgents@2x4"]').boundingBox();
  expect(wide!.width).toBeCloseTo(315.3, 0);
  await page.getByRole("switch", { name: "Classic sizes" }).click();
  await expect(page.locator("[data-qa2-sizes-rule]")).toContainText("Classic sizes");
  expect((await spans()).length).toBeGreaterThan(4);
});

test("Sizes: a frame under the widget's minimum is greyed, says what it needs, and is not checked", async ({ page }) => {
  await page.goto(`${qa.base}/?qa&data=fixtures&w=DayPlanner&panel=${MY_DEFAULT}&design=sizes`);
  await page.waitForFunction(() => window.__qa2);
  await page.getByRole("switch", { name: "Classic sizes" }).click();
  const below = page.locator("[data-qa-below]");
  await expect(below.first()).toContainText("needs 2x2");
  await expect(below.first()).toContainText("not checked");
  const under = await below.count();
  expect(under).toBeGreaterThan(0);
  await page.evaluate(() => window.__qa2!.ready());
  // not checked: no frame the page reports under its minimum
  const frames = await page.evaluate(() => window.__qa2!.frames().map((f) => f.span));
  for (const span of frames) {
    const [c, r] = span.split("x").map(Number);
    expect(c >= 2 && r >= 2).toBe(true);
  }
});

test("without design= and no frame selected there is no Pick and no fixture: the Sizes header, the groups and the Accepted chip are the engine's, at 100 %", async ({ page }) => {
  await page.goto(`${qa.base}/?qa&data=fixtures&w=CodingAgents&panel=${MY_DEFAULT}`);
  await page.waitForFunction(() => window.__qa2);
  await page.evaluate(() => window.__qa2!.ready());
  await expect(page.locator("[data-qa2-pick]")).toHaveCount(0);
  // the fixture's groups are the design widget's in a scene only
  await expect(page.locator('[data-qa2-group="g-value-bottom"]')).toHaveCount(0);
  await expect(page.locator("[data-qa2-sizes-header]")).toHaveCount(1);
  // the stage's zoom is real on every canvas: Sizes opens at its own px, and only a scene opens it fitted
  await expect(page.locator("[data-qa2-zoom]")).toHaveAttribute("data-qa2-zoom", "100");
  await expect(page.locator('[data-qa2-chip="accepted"]')).toHaveText("Accepted 0");
  // p shows no pick label with no pointer over a frame
  await page.keyboard.press("p");
  await expect(page.locator("[data-qa2-pick-label]")).toHaveCount(0);
});

test("a design value that names no scene is off: no Pick, and the list's counts are the real ones, not the fixture's", async ({ page }) => {
  for (const value of ["0", "1", "", "nonsense"]) {
    await page.goto(`${qa.base}/?qa&data=fixtures&w=CodingAgents&panel=${MY_DEFAULT}&design=${value}`);
    await page.waitForFunction(() => window.__qa2);
    await expect(page.locator("[data-qa2-widget]").first()).toBeVisible();
    await expect(page.locator("[data-qa2-pick]")).toHaveCount(0);
    await expect(page.locator('[data-qa2-group="g-value-bottom"]')).toHaveCount(0);
    // KpiTiles was never checked: the fixture's "3 issues" would read as a result
    await expect(page.locator('[data-qa2-widget="KpiTiles"]')).toHaveAttribute("data-qa2-dot", "unchecked");
  }
});

test("the note's box is drawn in the box scene only, not over the card title in the others", async ({ page }) => {
  await open(page, "list");
  await expect(page.locator("[data-qa2-markup-box]")).toHaveCount(0);
  await open(page, "box");
  await expect(page.locator("[data-qa2-markup-box]")).toHaveCount(1);
});

test("pick mode leaves the keys of a field to it: the arrows move the caret and Enter breaks the line; Esc still leaves", async ({ page }) => {
  await open(page, "list");
  await page.keyboard.press("n");
  const note = page.locator("textarea").first();
  await note.fill("one");
  // the canvas's Pick tool: a note being written keeps the Notes tab, so the Inspect tab's button is not there
  await page.locator('[data-qa2-tool="pick"]').click();
  await expect(page.locator('[data-qa2-tool="pick"]')).toHaveAttribute("aria-pressed", "true");
  await note.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.type("two");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("X");
  await expect(note).toHaveValue("one\ntwXo");
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-qa2-tool="pick"]')).toHaveAttribute("aria-pressed", "false");
});

test("a picked element's outline follows the page when it resizes", async ({ page }) => {
  await open(page, "picker");
  const target = page.locator(`[data-qa2-box="${FRAME}"] [data-part="num"]`).first();
  const at = (await target.boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  const mark = page.locator('[data-qa2-pick-mark="picked"]');
  await expect(mark).toHaveCount(1);
  await page.setViewportSize({ width: 1300, height: 760 });
  await expect(async () => {
    const m = (await mark.boundingBox())!;
    const t = (await target.boundingBox())!;
    expect(Math.abs(m.x - t.x) + Math.abs(m.y - t.y)).toBeLessThan(1.5);
  }).toPass();
});

test("a tweak does not outlive its frame: after another widget is picked the diff holds only what was changed there", async ({ page }) => {
  await page.goto(`${qa.base}/?qa&data=fixtures&w=CodingAgents&panel=${MY_DEFAULT}&sel=${FRAME}&design=tweak`);
  await page.waitForFunction(() => window.__qa2);
  await expect(page.locator("[data-qa2-tweak-diff]")).toContainText("num: font-size");
  await page.keyboard.press("j");
  await expect(page.locator("[data-qa2-tweak-panel]")).toHaveCount(0);
  await page.keyboard.press("p");
  const part = page.locator("[data-qa2-box] [data-part]").first();
  await expect(part).toBeVisible();
  const at = (await part.boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await expect(page.locator("[data-qa2-tweak-panel]")).toBeVisible();
  await expect(page.locator("[data-qa2-tweak-diff]")).toHaveText("No changes yet.");
});

test("the Tweak scene picks its element again when the frame redraws under it, until the page is used", async ({ page }) => {
  await page.goto(`${qa.base}/?qa&data=fixtures&w=CodingAgents&panel=${MY_DEFAULT}&sel=${FRAME}&design=tweak`);
  const diff = page.locator("[data-qa2-tweak-diff]");
  await expect(diff).toContainText("num: font-size");
  const first = (await diff.textContent())!;
  // a redraw of the frame: the picked element is another one now, without its tweak
  const redraw = () =>
    page.locator(`[data-qa2-box="${FRAME}"] [data-part="num"]`).first().evaluate((el) => {
      const next = el.cloneNode(true) as HTMLElement;
      next.removeAttribute("data-qa2-tweak");
      next.removeAttribute("style");
      el.replaceWith(next);
    });
  await redraw();
  await expect(page.locator(`[data-qa2-box="${FRAME}"] [data-part="num"][data-qa2-tweak]`)).toHaveCount(1);
  await expect(diff).toContainText("num: font-size");
  // the changes stay in their order, and the card's is what it was, though only the number was redrawn
  await expect(diff).toHaveText(first);
  // once the page is used the scene is over
  await page.keyboard.press("Shift");
  await redraw();
  await page.waitForTimeout(500);
  await expect(page.locator(`[data-qa2-box="${FRAME}"] [data-part="num"][data-qa2-tweak]`)).toHaveCount(0);
});

test("a frame with a tweak on it is not checked, and is checked once the tweak is discarded", async ({ page }) => {
  await page.goto(`${qa.base}/?qa&data=fixtures&w=CodingAgents&panel=${MY_DEFAULT}&sel=${FRAME}&design=tweak`);
  await page.waitForFunction(() => window.__qa2);
  await expect(page.locator("[data-qa2-tweak]")).toHaveCount(2);
  // the others settle and are checked; this one waits (the settle is 1.5 s)
  await expect(page.locator("[data-qa2-frame]:not([data-qa2-checked])")).toHaveCount(1, { timeout: 15_000 });
  await page.waitForTimeout(2500);
  await expect(page.locator(`[data-qa2-frame="${FRAME}"]`)).not.toHaveAttribute("data-qa2-checked", "");
  await page.locator("[data-qa2-tweak-discard]").click();
  await expect(page.locator(`[data-qa2-frame="${FRAME}"]`)).toHaveAttribute("data-qa2-checked", "", { timeout: 15_000 });
});
