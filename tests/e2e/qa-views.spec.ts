import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { startScratch, type Scratch } from "../../tools/perf/scratch.mjs";
import { expect, test as base } from "./fixtures";

// Widget QA's rail screens (`?qa&view=notes|agent`, src/qa/page/NotesScreen.tsx, AgentScreen.tsx): the notes and the agent channel read
// from the data the page already holds. Each test has its own scratch server and data folder (DASHBOARD_DEBUG, DASHBOARD_DATA_DIR).

const MY_DEFAULT = "1920x550/12x12/4,4";
const test = base.extend<{ qa: Scratch }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads a fixture's dependencies from this destructuring.
  qa: async ({}, use) => {
    const qa = await startScratch({ env: { DASHBOARD_DEBUG: "1" } });
    await use(qa);
    qa.stop();
  },
});
test.use({ viewport: { width: 1600, height: 900 } });

const writeNotes = (qa: Scratch, notes: Record<string, Record<string, unknown>>) => fs.writeFileSync(path.join(qa.dataDir, "qa-notes.json"), JSON.stringify(notes));
const readNotes = (qa: Scratch) => JSON.parse(fs.readFileSync(path.join(qa.dataDir, "qa-notes.json"), "utf8"));
const rail = (page: Page, name: string) => page.getByRole("navigation", { name: "Views" }).getByRole("button", { name: new RegExp(`^${name}`) });
const mcp = async (qa: Scratch, name: string, args: Record<string, unknown>) => {
  const res = await fetch(`${qa.base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
  return ((await res.json()) as { result: { isError: boolean } }).result;
};

test("Notes: the rail opens the screen, Fixed filters it, an accepted finding is its own card, Open in QA lands on the frame", async ({ page, qa }) => {
  writeNotes(qa, { Clock: { "2x1": "The seconds clip.", "1x1": { text: "The colon drifts.", status: "fixed" }, "accept:overflow-0123abcd": { text: "Known, fine here.", status: "accepted", finding: { kind: "overflow", frameKey: "Clock@2x1" } } } });
  await page.goto(`${qa.base}/?qa&data=fixtures&w=Clock&spans=1x1,2x1`);
  await page.waitForFunction(() => window.__qa2);
  await expect(page.locator('[aria-label="Notes"][data-qa2-notes="app"]')).toBeAttached();
  await expect(rail(page, "Widgets")).toHaveAttribute("aria-current", "page");
  await expect(rail(page, "Notes").locator("[data-qa2-rail-count]")).toHaveAttribute("data-qa2-rail-count", "1");

  await rail(page, "Notes").click();
  const view = page.locator('[data-qa2-view="notes"]');
  await expect(view).toBeVisible();
  expect(page.url()).toContain("view=notes");
  await expect(rail(page, "Notes")).toHaveAttribute("aria-current", "page");
  // the top bar stays, and says what the screen is where the canvas steps were
  await expect(page.locator("[data-qa2-switcher]")).toBeVisible();
  await expect(page.locator("[data-qa2-view-title]")).toContainText("Notes");
  // Open: the one open note, its scope tag in mono, its file path, and the counts
  await expect(view.locator("[data-qa2-note-card]")).toHaveCount(1);
  await expect(view.locator('[data-qa2-note-card="Clock 2x1"]')).toContainText("The seconds clip.");
  await expect(view.locator('[data-qa2-note-card="Clock 2x1"]')).toContainText("2×1");
  await expect(view.locator('[data-qa2-note-group="Clock"]')).toContainText("src/widgets/");
  await expect(view.locator('[data-qa2-filter-status="open"]')).toContainText("1");
  await expect(view.locator('[data-qa2-filter-status="fixed"]')).toContainText("1");
  await expect(view.locator('[data-qa2-filter-status="accepted"]')).toContainText("1");

  // keys that move on a canvas wait here
  await page.keyboard.press("j");
  await page.keyboard.press("2");
  expect(await page.evaluate(() => ({ w: window.__qa2!.state().w, canvas: window.__qa2!.state().canvas }))).toEqual({ w: "Clock", canvas: "sizes" });

  await view.locator('[data-qa2-filter-status="accepted"]').click();
  const accepted = view.locator('[data-qa2-note-state="accepted"]');
  await expect(accepted).toContainText("Accepted");
  await expect(accepted).toContainText("Overflow at");
  await expect(accepted).toContainText("2×1");
  await expect(accepted).toContainText("Known, fine here.");

  await view.locator('[data-qa2-filter-status="fixed"]').click();
  await expect(view.locator("[data-qa2-note-card]")).toHaveCount(1);
  await expect(view.locator('[data-qa2-note-card="Clock 1x1"]')).toContainText("The colon drifts.");
  await view.locator('[data-qa2-note-card="Clock 1x1"] [data-qa2-note-action="reopen"]').click();
  await expect.poll(() => readNotes(qa).Clock["1x1"]).toBe("The colon drifts.");
  await view.locator('[data-qa2-filter-status="open"]').click();
  await expect(view.locator("[data-qa2-note-card]")).toHaveCount(2);

  // Open in QA: the Widgets view, at the group's first note's frame
  await view.locator('[data-qa2-open-in-qa="Clock"]').click();
  await expect(view).toHaveCount(0);
  expect(page.url()).not.toContain("view=");
  await expect(rail(page, "Widgets")).toHaveAttribute("aria-current", "page");
  expect(await page.evaluate(() => ({ w: window.__qa2!.state().w, sel: window.__qa2!.state().sel }))).toEqual({ w: "Clock", sel: "Clock@2x1" });
  // Esc on a rail screen goes back to the widgets
  await rail(page, "Notes").click();
  await expect(view).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(view).toHaveCount(0);
});

test("Notes: edit in the card, Delete, and Clear fixed", async ({ page, qa }) => {
  writeNotes(qa, { Clock: { "2x1": "The seconds clip.", "1x1": { text: "The colon drifts.", status: "fixed" } } });
  await page.goto(`${qa.base}/?qa&data=fixtures&w=Clock&spans=1x1,2x1&view=notes`);
  await page.waitForFunction(() => window.__qa2);
  const view = page.locator('[data-qa2-view="notes"]');
  const card = view.locator('[data-qa2-note-card="Clock 2x1"]');
  await card.locator('[data-qa2-note-action="edit"]').click();
  const box = view.getByRole("textbox", { name: "Note on 2×1" });
  await box.fill("The seconds clip at 2×1.");
  await page.keyboard.press("Control+Enter");
  await expect.poll(() => readNotes(qa).Clock["2x1"]).toBe("The seconds clip at 2×1.");
  await expect(card).toContainText("The seconds clip at 2×1.");
  await expect(view.locator("[data-qa2-composer]")).toHaveCount(0);
  // Esc closes the question, not the screen
  await view.locator("[data-qa2-clear-fixed]").click();
  const question = page.getByRole("alertdialog", { name: "Remove the 1 fixed note?" });
  await expect(question.getByRole("button", { name: "Keep note" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await expect(view).toBeVisible();
  await view.locator("[data-qa2-clear-fixed]").click();
  await question.getByRole("button", { name: "Remove note" }).click();
  await expect.poll(() => readNotes(qa).Clock).toEqual({ "2x1": "The seconds clip at 2×1." });
  await card.locator('[data-qa2-note-action="delete"]').click();
  await expect(view.locator("[data-qa2-notes-empty]")).toBeVisible();
  await expect(view.locator("[data-qa2-notes-kept]")).toContainText("qa-notes.json");
});

test("Agent: the setup config and command, the six tools, and a proposal from the design scene with Confirm and Reject", async ({ page, qa }) => {
  await page.goto(`${qa.base}/?qa&data=fixtures&w=CodingAgents&panel=${MY_DEFAULT}&sel=CodingAgents@2x4&design=proposal`);
  await page.waitForFunction(() => window.__qa2);
  await page.evaluate(() => window.__qa2!.ready());
  await expect(rail(page, "Agent").locator("[data-qa2-rail-count]")).toHaveAttribute("data-qa2-rail-count", "1");
  await rail(page, "Agent").click();
  const view = page.locator('[data-qa2-view="agent"]');
  await expect(view).toBeVisible();
  expect(page.url()).toContain("view=agent");
  const mcp = `http://${new URL(qa.base).host}/mcp`;
  expect(JSON.parse((await view.locator("[data-qa2-mcp-config]").textContent()) ?? "")).toEqual({ mcpServers: { "infopanel-qa": { type: "http", url: mcp } } });
  await expect(view.locator("[data-qa2-mcp-config-copy]")).toBeVisible();
  await expect(view.locator("[data-qa2-mcp-copy]")).toBeVisible();
  await expect(view.locator("[data-qa2-mcp-command]")).toHaveText(`$ claude mcp add --transport http infopanel-qa http://${new URL(qa.base).host}/mcp`);
  await expect(view.locator("[data-qa2-tool]")).toHaveText([/qa_inbox/, /qa_open/, /qa_check/, /qa_findings/, /qa_shot/, /qa_resolve/]);
  await expect(view.locator("[data-qa2-waiting]")).toHaveAttribute("data-qa2-waiting", "1");
  const proposal = view.locator('[data-qa2-design-note="proposal"]');
  await expect(proposal.locator("[data-qa2-slider]")).toBeVisible();
  await proposal.locator('[data-qa2-proof-action="reject"]').click();
  await expect(proposal).toContainText("Kept open.");
  await proposal.getByRole("button", { name: "Show the proof again" }).click();
  await proposal.locator('[data-qa2-proof-action="confirm"]').click();
  await expect(view.locator('[data-qa2-design-note="confirmed"]')).toBeVisible();
});

test("Agent: a proposal from qa_resolve is listed across widgets, and Confirm marks the note fixed", async ({ page, qa }) => {
  writeNotes(qa, { Clock: { "2x1": "The seconds clip." } });
  await page.goto(`${qa.base}/?qa&data=fixtures&w=Clock&spans=2x1`);
  await page.waitForFunction(() => window.__qa2);
  await expect(page.locator("[data-qa2-relay]")).toHaveAttribute("data-qa2-relay", "open");
  const noteId = await page.locator("[data-qa2-finding]", { hasText: "The seconds clip." }).getAttribute("data-qa2-finding");
  await rail(page, "Agent").click();
  const view = page.locator('[data-qa2-view="agent"]');
  await expect(view.locator("[data-qa2-waiting]")).toHaveAttribute("data-qa2-waiting", "0");
  expect((await mcp(qa, "qa_resolve", { widget: "Clock", span: "2x1", noteId, message: "Seconds hide below 3x1 now." })).isError).toBe(false);
  const proposal = view.locator("[data-qa2-agent-proposal]");
  await expect(proposal).toContainText("Agent says fixed: Seconds hide below 3x1 now.");
  await expect(proposal).toContainText("The seconds clip.");
  await expect(view.locator("[data-qa2-agent-activity]").first()).toContainText("Agent proposed Clock 2x1 fixed");
  await proposal.locator('[data-qa2-proposal-action="confirm"]').click();
  await expect(proposal).toHaveCount(0);
  expect(readNotes(qa)).toEqual({ Clock: { "2x1": { text: "The seconds clip.", status: "fixed" } } });
});
