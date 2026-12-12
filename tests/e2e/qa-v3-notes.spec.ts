import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { startScratch, type Scratch } from "../../tools/perf/scratch.mjs";
import { expect, test as base } from "./fixtures";
import { png } from "./qa-png";

// Widget QA v3's notes on a built page (`?qa`): pick an element and a note written then is anchored to it (4.1), a box and an arrow
// drawn on the frame are kept as fractions of it (4.2), and pictures pasted, dropped or chosen are kept with the note and travel with its
// export (4.4). Each test has its own scratch server and data folder (DASHBOARD_DATA_DIR), never the real folder or the repo's notes.json.
// A built page in a browser tab has no capture path (src/qa/capture), so a note's markup keeps its coordinates and says no image was taken.

const MY_DEFAULT = "1920x550/12x12/4,4";
const FRAME = "CodingAgents@2x4";

const test = base.extend<{ qa: Scratch }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads a fixture's dependencies from this destructuring.
  qa: async ({}, use) => {
    const qa = await startScratch({ env: { DASHBOARD_DEBUG: "1" } });
    await use(qa);
    qa.stop();
  },
});
test.use({ viewport: { width: 1600, height: 900 } });

const open = async (page: Page, qa: Scratch) => {
  await page.goto(`${qa.base}/?qa&data=fixtures&w=CodingAgents&panel=${MY_DEFAULT}&spans=2x4&sel=${FRAME}`);
  await page.waitForFunction(() => window.__qa2);
  await page.evaluate(() => window.__qa2!.ready());
  await expect(page.locator('[aria-label="Notes"][data-qa2-notes]')).toHaveAttribute("data-qa2-notes", "app");
};
const notesOf = (qa: Scratch) => JSON.parse(fs.readFileSync(path.join(qa.dataDir, "qa-notes.json"), "utf8")).CodingAgents["2x4"];
const composer = (page: Page) => page.locator("[data-qa2-composer]");
const saveWith = async (page: Page, text: string) => {
  await composer(page).getByRole("textbox").fill(text);
  await page.keyboard.press("Control+Enter");
};
/** Picks the `num` part of the frame: Pick mode, the pointer over it, a click. */
const pickNum = async (page: Page) => {
  await page.keyboard.press("p");
  const at = (await page.locator(`[data-qa2-box="${FRAME}"] [data-part="num"]`).first().boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await expect(page.locator("[data-qa2-picked]")).toHaveAttribute("data-qa2-picked", /^CodingAgents › card(\.header)?\.num$/);
};
/** A drag on the frame between two points given as fractions of it. */
const drag = async (page: Page, from: [number, number], to: [number, number]) => {
  const box = (await page.locator(`[data-qa2-markup="${FRAME}"]`).boundingBox())!;
  await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * to[0], box.y + box.height * to[1], { steps: 6 });
  await page.mouse.up();
};

test("a note written with an element picked is anchored to it: part, box, styles, and no source in a build", async ({ page, qa }) => {
  await open(page, qa);
  await pickNum(page);
  // a build has no data-src: the inspector says so, where `npm run dev` shows the file and line
  await expect(page.locator("[data-qa2-picked]")).toContainText("none (only under npm run dev)");
  await page.keyboard.press("n");
  await expect(page.locator("[data-qa2-anchor]")).toContainText("Anchored to CodingAgents ›");
  await saveWith(page, "The number reads small.");
  await expect(page.locator("[data-qa2-notice]")).toHaveText("Saved.");
  const note = notesOf(qa);
  expect(note.text).toBe("The number reads small.");
  expect(note.anchor.part).toMatch(/^CodingAgents › card(\.header)?\.num$/);
  expect(note.anchor.box).toHaveLength(4);
  for (const n of note.anchor.box) expect(n).toBeGreaterThanOrEqual(0);
  expect(note.anchor.box[0] + note.anchor.box[2]).toBeLessThanOrEqual(1.01);
  expect(note.anchor.styles.fontSize).toMatch(/px$/);
  expect(note.anchor.src).toBeUndefined();
  await expect(page.locator("[data-qa2-note-anchor]")).toContainText("CodingAgents › card");
});

test("the anchor can be taken off before the note is saved, and a note with no pick has none", async ({ page, qa }) => {
  await open(page, qa);
  await page.keyboard.press("n");
  await expect(page.locator("[data-qa2-anchor]")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await pickNum(page);
  await page.keyboard.press("n");
  await page.locator("[data-qa2-anchor-toggle]").click();
  await expect(composer(page)).toContainText("Not anchored to the picked element");
  await saveWith(page, "Plain.");
  await expect(page.locator("[data-qa2-notice]")).toHaveText("Saved.");
  expect(notesOf(qa)).toBe("Plain.");
});

test("a box and an arrow are drawn on the frame, kept as fractions, and say no image was taken where no capture path exists", async ({ page, qa }) => {
  await open(page, qa);
  await page.keyboard.press("n");
  await page.locator("[data-qa2-markup-draw-toggle]").click();
  await drag(page, [0.1, 0.2], [0.5, 0.6]);
  await page.locator("[data-qa2-markup-arrow-toggle]").click();
  await expect(page.locator("[data-qa2-markup-arrow-toggle]")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-qa2-markup-draw-toggle]")).toHaveAttribute("aria-pressed", "false");
  await drag(page, [0.6, 0.7], [0.9, 0.3]);
  await expect(page.locator("[data-qa2-markup-box]")).toHaveCount(1);
  // the arrow is a tab stop: the keyboard moves it, and the box too
  const arrow = page.locator("[data-qa2-markup-arrow]");
  const was = await arrow.getAttribute("aria-label");
  await arrow.focus();
  await page.keyboard.press("ArrowLeft");
  expect(await arrow.getAttribute("aria-label")).not.toBe(was);
  await page.locator("[data-qa2-markup-arrow-toggle]").click();
  await saveWith(page, "The label belongs here.");
  await expect(page.locator("[data-qa2-notice]")).toContainText("Saved. No image was taken");
  const { markup, before } = notesOf(qa);
  expect(before).toBeUndefined();
  expect(markup.boxes).toHaveLength(1);
  expect(markup.boxes[0].x).toBeCloseTo(0.1, 1);
  expect(markup.boxes[0].w).toBeCloseTo(0.4, 1);
  expect(markup.arrows).toHaveLength(1);
  expect(markup.arrows[0].x2).toBeCloseTo(0.9, 1);
  await expect(page.locator("[data-qa2-note-markup]")).toContainText("a box and an arrow. No image was taken.");
  // writing the note again draws its markup back on the frame, and Remove takes one off
  await page.keyboard.press("n");
  await expect(page.locator("[data-qa2-markup-box]")).toHaveCount(1);
  await expect(page.locator("[data-qa2-markup-arrow]")).toHaveCount(1);
  await page.locator("[data-qa2-markup-arrow-clear]").click();
  await expect(page.locator("[data-qa2-markup-arrow]")).toHaveCount(0);
  await page.locator("[data-qa2-markup-clear]").click();
  await saveWith(page, "The label belongs here.");
  await expect(page.locator("[data-qa2-notice]")).toHaveText("Saved.");
  expect(notesOf(qa)).toBe("The label belongs here.");
});

test("pictures pasted, dropped or chosen are kept with the note, capped at 4, removable, and shown on its card", async ({ page, qa }) => {
  await open(page, qa);
  await page.keyboard.press("n");
  await page.locator("[data-qa2-image-file]").setInputFiles({ name: "sketch.png", mimeType: "image/png", buffer: png(40, 30, 1) });
  await expect(composer(page).locator("[data-qa2-note-image]")).toHaveCount(1);
  const give = (kind: "paste" | "drop", b64: string) =>
    page.evaluate(
      ([how, data]) => {
        const dt = new DataTransfer();
        dt.items.add(new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], "x.png", { type: "image/png" }));
        const to = how === "paste" ? document.querySelector("[data-qa2-composer] textarea")! : document.querySelector("[data-qa2-composer]")!;
        to.dispatchEvent(how === "paste" ? new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }) : new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
      },
      [kind, b64] as const,
    );
  await give("paste", png(41, 30, 2).toString("base64"));
  await expect(composer(page).locator("[data-qa2-note-image]")).toHaveCount(2);
  await give("drop", png(42, 30, 3).toString("base64"));
  await expect(composer(page).locator("[data-qa2-note-image]")).toHaveCount(3);
  // a fourth fits; two more at once do not
  await page.locator("[data-qa2-image-file]").setInputFiles([4, 5, 6].map((i) => ({ name: `s${i}.png`, mimeType: "image/png", buffer: png(40 + i, 30, i) })));
  await expect(composer(page).locator("[data-qa2-note-image]")).toHaveCount(4);
  await expect(page.locator("[data-qa2-image-problem]")).toContainText("Only 1 of the 3 pictures fit");
  await expect(page.locator("[data-qa2-image-add]")).toBeDisabled();
  await composer(page).locator("[data-qa2-note-image-remove]").first().click();
  await expect(composer(page).locator("[data-qa2-note-image]")).toHaveCount(3);
  await saveWith(page, "Like this sketch.");
  await expect(page.locator("[data-qa2-notice]")).toHaveText("Saved.");
  const { images } = notesOf(qa);
  expect(images).toHaveLength(3);
  // the store holds each, and the card shows them
  const kept = await page.evaluate(async (names) => Promise.all(names.map(async (h: string) => (await fetch(`/api/qa/images/${h}`, { headers: { "X-QA-Notes": "1" } })).status)), images);
  expect(kept).toEqual([200, 200, 200]);
  await expect(page.locator("[data-qa2-note-detail] [data-qa2-note-image]")).toHaveCount(3);
  await expect.poll(() => page.locator("[data-qa2-note-detail] img").first().evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
});

test("an export carries the note's pictures and an import brings them into another store", async ({ page, qa }) => {
  await open(page, qa);
  await page.keyboard.press("n");
  const sent = png(40, 30, 9);
  await page.locator("[data-qa2-image-file]").setInputFiles({ name: "sketch.png", mimeType: "image/png", buffer: sent });
  await expect(composer(page).locator("[data-qa2-note-image]")).toHaveCount(1);
  await saveWith(page, "Carry me.");
  await expect(page.locator("[data-qa2-notice]")).toHaveText("Saved.");
  const [hash] = notesOf(qa).images as string[];
  await page.locator("[data-qa2-menu]").click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.locator("[data-qa2-export]").click()]);
  const exported = JSON.parse(fs.readFileSync((await download.path())!, "utf8"));
  expect(Object.keys(exported.$images)).toEqual([hash]);
  expect(Buffer.from(exported.$images[hash], "base64").equals(sent)).toBe(true);
  expect(exported.CodingAgents["2x4"].images).toEqual([hash]);

  const other = await startScratch({ env: { DASHBOARD_DEBUG: "1" } });
  try {
    await open(page, other);
    await page.locator("[data-qa2-import-file]").setInputFiles((await download.path())!);
    await expect(page.locator("[data-qa2-notice]")).toContainText("1 added");
    const status = await page.evaluate(async (h) => (await fetch(`/api/qa/images/${h}`, { headers: { "X-QA-Notes": "1" } })).status, hash);
    expect(status).toBe(200);
    expect(notesOf(other).images).toEqual([hash]);
    expect(JSON.parse(fs.readFileSync(path.join(other.dataDir, "qa-notes.json"), "utf8")).$images).toBeUndefined();
  } finally {
    other.stop();
  }
});
