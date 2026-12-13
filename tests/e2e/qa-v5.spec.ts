import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { startScratch, type Scratch } from "../../tools/perf/scratch.mjs";
import { expect, test as base } from "./fixtures";

// Widget QA V5 on a built page (`?qa`): the Tweak panel for real (the Look's own colour tokens, a tweak the checks ignore, Save as a
// note with its diff and `tweak` field) and watch mode (`window.__qa2.watch`, the calls Vite's hot-reload events make, so a test needs
// no Vite). Each test has its own scratch server and data folder (DASHBOARD_DATA_DIR), never the real folder. A built page has no capture
// path, so a saved tweak says it kept no pictures; its pictures are unit-tested (tests/qa/page/tweak-note.test.ts).

const MY_DEFAULT = "1920x550/12x12/4,4";
const FRAME = "CodingAgents@2x4";

const test = base.extend<{ qa: Scratch }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads a fixture's dependencies from this destructuring.
  qa: async ({}, use) => {
    const qa = await startScratch({ env: { DASHBOARD_DEBUG: "1" } });
    fs.copyFileSync(path.resolve("src/qa/data/notes.json"), path.join(qa.dataDir, "qa-notes.json"));
    await use(qa);
    qa.stop();
  },
});
test.use({ viewport: { width: 1600, height: 900 } });

const open = async (page: Page, qa: Scratch) => {
  await page.goto(`${qa.base}/?qa&data=fixtures&w=CodingAgents&panel=${MY_DEFAULT}&sel=${FRAME}&design=list`);
  await page.waitForFunction(() => window.__qa2);
  await page.evaluate(() => window.__qa2!.ready());
};

/** Picks the value part of the 2x4 frame with the picker, as an owner does. */
const pickNum = async (page: Page) => {
  await page.keyboard.press("p");
  const num = (await page.locator(`[data-qa2-box="${FRAME}"] [data-part="num"]`).first().boundingBox())!;
  await page.mouse.click(num.x + num.width / 2, num.y + num.height / 2);
  await expect(page.locator("[data-qa2-tweak-panel]")).toBeVisible();
};

const ids = (page: Page) => page.evaluate(() => window.__qa2!.findings().map((f) => f.id).sort());

const mcp = async (qa: Scratch, name: string, args: Record<string, unknown> = {}) => {
  const res = await fetch(`${qa.base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
  expect(res.status).toBe(200);
  return ((await res.json()) as { result: { isError: boolean; content: { text: string }[]; structuredContent?: Record<string, unknown> } }).result;
};

test("Tweak: the colour choices are the Look's tokens as the element reads them, and a choice draws the token", async ({ page, qa }) => {
  await open(page, qa);
  await pickNum(page);
  const select = page.locator('[data-qa2-tweak-input="color"]');
  const offered = await select.locator("option").evaluateAll((os) => (os as HTMLOptionElement[]).map((o) => o.value).filter(Boolean));
  const read = await page.evaluate((box) => {
    const el = document.querySelector(`[data-qa2-box="${box}"] [data-part="num"]`)!;
    return ["foreground", "muted-foreground", "primary", "destructive"].filter((id) => getComputedStyle(el).getPropertyValue(`--${id}`).trim() !== "");
  }, FRAME);
  expect(read.length).toBeGreaterThan(0);
  expect(offered).toEqual(read);
  const drawnBefore = await page.evaluate((box) => document.querySelector<HTMLElement>(`[data-qa2-box="${box}"] [data-part="num"]`)!.style.color, FRAME);
  await select.selectOption("primary");
  const [drawn, token] = await page.evaluate((box) => {
    const el = document.querySelector(`[data-qa2-box="${box}"] [data-part="num"]`)!;
    const probe = Object.assign(document.createElement("span"), { style: "color:hsl(var(--primary))" });
    el.append(probe);
    const want = getComputedStyle(probe).color;
    probe.remove();
    return [getComputedStyle(el).color, want];
  }, FRAME);
  expect(drawn).toBe(token);
  await expect(page.locator("[data-qa2-tweak-diff]")).toContainText("num: color");
  await expect(page.locator("[data-qa2-tweak-diff]")).toContainText("Accent");
  await expect(select).toHaveValue("primary");
  // "The Look's own" takes the tweak off: the element's own colour again (its inline one, as the widget drew it), out of the diff,
  // nothing to save
  await select.selectOption("");
  await expect(page.locator("[data-qa2-tweak-diff]")).toHaveText("No changes yet.");
  await expect(page.locator("[data-qa2-tweak]")).toHaveCount(0);
  await expect(page.locator("[data-qa2-tweak-save]")).toBeDisabled();
  expect(await page.evaluate((box) => document.querySelector<HTMLElement>(`[data-qa2-box="${box}"] [data-part="num"]`)!.style.color, FRAME)).toBe(drawnBefore);
});

test("a real page (no design scene) reaches Tweak through Pick, and the picked element's colour is told by the Look's token", async ({ page, qa }) => {
  await page.goto(`${qa.base}/?qa&data=fixtures&w=CodingAgents&panel=${MY_DEFAULT}&sel=${FRAME}`);
  await page.waitForFunction(() => window.__qa2);
  await page.evaluate(() => window.__qa2!.ready());
  await page.keyboard.press("p");
  const part = (await page.locator("[data-qa2-box] [data-part]").first().boundingBox())!;
  await page.mouse.click(part.x + part.width / 2, part.y + part.height / 2);
  await expect(page.locator("[data-qa2-tweak-panel]")).toBeVisible();
  await page.locator('[data-qa2-tweak-input="font-size"]').fill("22");
  await expect(page.locator("[data-qa2-tweak-diff]")).toContainText("font-size");
  await page.locator("[data-qa2-tweak-discard]").click();
  await expect(page.locator("[data-qa2-tweak]")).toHaveCount(0);
});

test("a tweak is not read by the checks: the frame's findings are the same with it applied, and after it is discarded", async ({ page, qa }) => {
  await open(page, qa);
  const untweaked = await ids(page);
  await pickNum(page);
  await page.locator('[data-qa2-tweak-input="font-size"]').fill("64");
  await page.locator('[data-qa2-tweak-input="gap"]').fill("40");
  await expect(page.locator("[data-qa2-tweak]")).not.toHaveCount(0);
  // long enough for a re-check to have run, were one to
  await page.waitForTimeout(600);
  expect(await ids(page)).toEqual(untweaked);
  await page.locator("[data-qa2-tweak-discard]").click();
  await expect(page.locator("[data-qa2-tweak]")).toHaveCount(0);
  await page.evaluate(() => window.__qa2!.ready());
  expect(await ids(page)).toEqual(untweaked);
});

test("another copy of the page draws a frame's tweaks as this page has them (the dev capture's and the QA window's copy), or says why not", async ({ page, qa, context }) => {
  await open(page, qa);
  await pickNum(page);
  await page.locator('[data-qa2-tweak-input="font-size"]').fill("31");
  await expect(page.locator("[data-qa2-tweak]")).not.toHaveCount(0);
  // the overlay as captureFrame sends it (src/qa/capture/overlay.ts overlayOf): each tweaked element's child path, part and style
  const overlay = await page.evaluate((key) => {
    const box = document.querySelector(`[data-qa2-box="${key}"]`)!;
    return [...box.querySelectorAll("[data-qa2-tweak]")].map((el) => {
      const path: number[] = [];
      for (let at = el; at !== box; at = at.parentElement!) path.unshift([...at.parentElement!.children].indexOf(at));
      return { path, part: el.getAttribute("data-part") ?? el.tagName.toLowerCase(), style: el.getAttribute("style") ?? "" };
    });
  }, FRAME);
  expect(overlay).toHaveLength(1);
  const copy = await context.newPage();
  await open(copy, qa);
  const size = () => copy.evaluate((key) => getComputedStyle(document.querySelector(`[data-qa2-box="${key}"] [data-part="num"]`)!).fontSize, FRAME);
  expect(await size()).not.toBe("31px");
  expect(await copy.evaluate(([key, o]) => window.__qa2!.tweak(key, o), [FRAME, overlay] as [string, typeof overlay])).toBeUndefined();
  expect(await size()).toBe("31px");
  expect(await copy.evaluate(([key, o]) => window.__qa2!.tweak(key, o), [FRAME, [{ ...overlay[0], part: "unit" }]] as [string, typeof overlay])).toBe("the tweaked unit is not drawn the same way here");
  expect(await copy.evaluate((o) => window.__qa2!.tweak("Nope@1x1", o), overlay)).toBe("Nope@1x1 is not drawn on the page now");
});

test("Save as a note: the note carries the diff and the tweak, says it is the result wanted, drops the tweaks, and Send to agent carries it to qa_inbox", async ({ page, qa }) => {
  await open(page, qa);
  await expect(page.locator("[data-qa2-relay]")).toHaveAttribute("data-qa2-relay", "open");
  await pickNum(page);
  await page.locator('[data-qa2-tweak-input="font-size"]').fill("31");
  await page.locator('[data-qa2-tweak-input="hidden"]').check();
  await page.locator("[data-qa2-tweak-save]").click();
  await expect(page.locator("[data-qa2-notice]")).toContainText("Saved as a note, with the diff: num: font-size");
  await expect(page.locator("[data-qa2-notice]")).toContainText("No pictures");
  await expect(page.locator("[data-qa2-tweak]")).toHaveCount(0);
  await expect(page.locator("[data-qa2-tweak-panel]")).toHaveCount(0);
  const file = JSON.parse(fs.readFileSync(path.join(qa.dataDir, "qa-notes.json"), "utf8")) as Record<string, Record<string, { text: string; tweak: { changes: { part: string; property: string; to: string }[]; before?: string } }>>;
  const note = file.CodingAgents["2x4"];
  expect(note.text).toContain("not CSS to paste");
  expect(note.text).toContain("num: font-size");
  expect(note.tweak.changes.map((c) => [c.part, c.property])).toEqual([["num", "font-size"], ["num", "hidden"]]);
  expect(note.tweak.before).toBeUndefined();
  // the saved note is a card on the page and goes to the agent with the diff
  await page.keyboard.press("Shift+C");
  const send = page.locator('[aria-label="Send to agent"]');
  await send.getByRole("textbox", { name: "Message to agent" }).fill("Tweaked the value.");
  await send.locator("[data-qa2-send-go]").click();
  await expect(send.locator("[data-qa2-send-said]")).toHaveText("Sent with the note on 2x4 · the agent reads it with qa_inbox");
  const read = await mcp(qa, "qa_inbox");
  expect(read.content[0].text).toContain("num: font-size");
  expect(read.content[0].text).toContain("not CSS to paste");
});

test("a size holds several notes: a second tweak, and Another note on a size with notes, each write a note of its own that the agent reads on its own", async ({ page, qa }) => {
  await open(page, qa);
  await pickNum(page);
  await page.locator('[data-qa2-tweak-input="font-size"]').fill("31");
  await page.locator("[data-qa2-tweak-save]").click();
  await expect(page.locator("[data-qa2-notice]")).toContainText("Saved as a note");
  await pickNum(page);
  await page.locator('[data-qa2-tweak-input="gap"]').fill("9");
  await page.locator("[data-qa2-tweak-save]").click();
  await expect(page.locator("[data-qa2-notice]")).toContainText("Saved as a note, with the diff: num: gap");
  // Another note on the frame: a third note, beside the others (n still opens the frame's first)
  await page.locator('[data-qa2-add-note="another"]').click();
  const box = page.getByRole("textbox", { name: /^Note on / });
  await expect(box).toHaveValue("");
  await box.fill("And the unit is cut.");
  await page.keyboard.press("Control+Enter");
  await expect(page.locator("[data-qa2-notice]")).toHaveText("Saved.");
  type Kept = { text: string; tweak?: { changes: { part: string; property: string }[] } };
  const file = JSON.parse(fs.readFileSync(path.join(qa.dataDir, "qa-notes.json"), "utf8")) as Record<string, Record<string, Kept | string>>;
  const notes = file.CodingAgents;
  expect(Object.keys(notes).filter((k) => k.startsWith("2x4"))).toEqual(["2x4", "2x4~2", "2x4~3"]);
  expect((notes["2x4"] as Kept).tweak!.changes.map((c) => c.property)).toEqual(["font-size"]);
  expect((notes["2x4~2"] as Kept).tweak!.changes.map((c) => c.property)).toEqual(["gap"]);
  expect((notes["2x4"] as Kept).text).not.toContain("gap");
  expect(notes["2x4~3"]).toBe("And the unit is cut.");
  // three cards on the frame, each with its own actions
  await expect(page.locator("[data-qa2-finding]", { hasText: "And the unit is cut." })).toHaveCount(1);
  await expect(page.locator("[data-qa2-finding]", { hasText: "Tweak, the result I want" })).toHaveCount(2);
  // Send to agent names both tweak notes, and qa_inbox lists each on its own
  await page.keyboard.press("Shift+C");
  const send = page.locator('[aria-label="Send to agent"]');
  await send.getByRole("textbox", { name: "Message to agent" }).fill("Two tweaks.");
  await send.locator("[data-qa2-send-go]").click();
  await expect(send.locator("[data-qa2-send-said]")).toHaveText("Sent with the note on 2x4 · the agent reads it with qa_inbox");
  const read = await mcp(qa, "qa_inbox");
  expect(read.content[0].text).toContain("- CodingAgents 2x4: ");
  expect(read.content[0].text).toContain("- CodingAgents 2x4~2: ");
});

test("a note with no tweak loads and exports as it was", async ({ page, qa }) => {
  const before = fs.readFileSync(path.join(qa.dataDir, "qa-notes.json"), "utf8");
  await open(page, qa);
  await expect(page.locator('[aria-label="Notes"][data-qa2-notes]')).toHaveAttribute("data-qa2-notes", "app");
  expect(fs.readFileSync(path.join(qa.dataDir, "qa-notes.json"), "utf8")).toBe(before);
});

test("watch mode: after a reload of a widget's files the page checks its frames again and tells what changed, in the strip and in qa_findings", async ({ page, qa }) => {
  await open(page, qa);
  await expect(page.locator("[data-qa2-relay]")).toHaveAttribute("data-qa2-relay", "open");
  expect(await page.evaluate(() => window.__qa2!.watch.reloaded())).toBeUndefined();
  const file = "/src/widgets/coding-agents/cards.tsx";
  await page.evaluate((f) => window.__qa2!.watch.before([f, "/src/qa/page/index.tsx"]), file);
  // the edit: the value part reads larger
  await page.addStyleTag({ content: '[data-part="num"] { font-size: 33px !important; }' });
  await page.evaluate((f) => window.__qa2!.watch.after([f]), file);
  await page.waitForFunction(() => window.__qa2!.watch.reloaded() !== undefined, undefined, { timeout: 20_000 });
  const reloaded = (await page.evaluate(() => window.__qa2!.watch.reloaded()))!;
  expect(reloaded).toMatchObject({ widget: "CodingAgents", files: ["cards.tsx"] });
  expect(reloaded.summary).toMatch(/^CodingAgents reloaded \(cards\.tsx\): /);
  expect(reloaded.changes.some((c) => c.includes("num: font 14px") || (c.includes(" num: font ") && c.includes("33px")))).toBe(true);
  await expect(page.locator("[data-qa2-strip] [data-qa2-reloaded]")).toHaveText(reloaded.summary);
  const found = await mcp(qa, "qa_findings");
  expect(found.isError).toBe(false);
  expect(found.structuredContent!.changedSinceReload).toMatchObject({ widget: "CodingAgents", summary: reloaded.summary });
  expect(found.content[0].text).toContain(`Changed since the reload: ${reloaded.summary}`);
});

test("watch mode: a reload of a widget that is not shown, or of the page's own files, tells nothing", async ({ page, qa }) => {
  await open(page, qa);
  await page.evaluate(() => window.__qa2!.watch.before(["/src/widgets/clock/Clock.tsx", "/src/qa/page/index.tsx"]));
  await page.evaluate(() => window.__qa2!.watch.after(["/src/widgets/clock/Clock.tsx"]));
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.__qa2!.watch.reloaded())).toBeUndefined();
  await expect(page.locator("[data-qa2-reloaded]")).toHaveCount(0);
});
