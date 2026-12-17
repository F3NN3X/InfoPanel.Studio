import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { startScratch, type Scratch } from "../../tools/perf/scratch.mjs";
import { expect, test as base } from "./fixtures";
import { png } from "./qa-png";

// Widget QA v2's the agent channel on a built page (`?qa`, src/qa/page/use-agent.ts): the app server's inbox, the page's relay and the
// proposals (sidegrid-server qa_channel.rs), driven here as an agent session drives them, over MCP (`POST /mcp`, qa_mcp.rs). Each test
// has its own scratch server and data folder (DASHBOARD_DATA_DIR), never the real folder or ~/.agent.

const test = base.extend<{ qa: Scratch }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads a fixture's dependencies from this destructuring.
  qa: async ({}, use) => {
    const qa = await startScratch({ env: { DASHBOARD_DEBUG: "1" } });
    await use(qa);
    qa.stop();
  },
});
test.use({ viewport: { width: 1920, height: 1080 } });

interface ToolResult {
  isError: boolean;
  content: { type: string; text: string; data?: string; mimeType?: string }[];
  structuredContent?: Record<string, unknown>;
}

/** A tool call as an MCP client makes it: JSON-RPC over POST, no browser headers. */
const mcp = async (qa: Scratch, name: string, args: Record<string, unknown> = {}): Promise<ToolResult> => {
  const res = await fetch(`${qa.base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
  expect(res.status).toBe(200);
  return ((await res.json()) as { result: ToolResult }).result;
};

/** Opens the page and waits for its relay to the app server to be open. */
const open = async (page: Page, qa: Scratch, query: string) => {
  await page.goto(`${qa.base}/?qa&data=fixtures&${query}`);
  await page.waitForFunction(() => window.__qa2);
  await expect(page.locator("[data-qa2-canvas]")).toBeVisible();
  await expect(page.locator("[data-qa2-relay]")).toHaveAttribute("data-qa2-relay", "open");
};

test("Send to agent: the message and the page's context land in the inbox, which qa_inbox reads and marks read", async ({ page, qa }) => {
  await open(page, qa, "w=Clock&spans=1x1,2x1");
  await page.keyboard.press("Shift+C");
  const send = page.locator('[aria-label="Send to agent"]');
  await expect(send).toHaveAttribute("data-qa2-send", "on");
  const context = send.locator("[data-qa2-send-context]");
  await expect(context).toContainText("Widget QA · Clock · Sizes");
  await expect(context).toContainText("Repro: node tools/qa/report.mjs --module Clock --spans 1x1,2x1");
  await send.getByRole("textbox", { name: "Message to agent" }).fill("The seconds clip at 1x1.");
  // a message alone here: the note it would keep is the next test's
  await send.locator("[data-qa2-send-keep]").uncheck();
  await send.locator("[data-qa2-send-go]").click();
  await expect(send.locator("[data-qa2-send-said]")).toHaveText("Sent · the agent reads it with qa_inbox");
  await expect(send.locator("[data-qa2-sent]")).toHaveAttribute("data-qa2-sent", "unread");

  const read = await mcp(qa, "qa_inbox");
  expect(read.isError).toBe(false);
  expect(read.content[0].text).toContain("The seconds clip at 1x1.");
  expect(read.content[0].text).toContain("Widget QA · Clock · Sizes");
  expect((await mcp(qa, "qa_inbox")).content[0].text).toBe("Nothing new from the owner.");
  // the page shows it read, and the strip that the agent read it
  await page.keyboard.press("Escape");
  await page.locator("[data-qa2-send-open]").click();
  await expect(send.locator("[data-qa2-sent]")).toHaveAttribute("data-qa2-sent", "read");
  await expect(page.locator("[data-qa2-strip]")).toContainText("The agent read what you sent");
});

test("qa_inbox brings the notes a message is about with their anchor, markup and pictures: the text, and the before and reference images", async ({ page, qa }) => {
  await open(page, qa, "w=CodingAgents&spans=2x4&panel=1920x550/12x12/4,4&sel=CodingAgents@2x4");
  // a note as the page writes one, put in the app's store the way the page does (only a browser page's write is taken)
  const kept = await page.evaluate(
    async ([before, reference]) => {
      const headers = { "Content-Type": "application/json", "X-QA-Notes": "1" };
      const put = async (png: string) => ((await (await fetch("/api/qa/images", { method: "POST", headers, body: JSON.stringify({ png }) })).json()) as { hash: string }).hash;
      const hashes = [await put(before), await put(reference)];
      const note = {
        text: "The number reads small.",
        anchor: { part: "CodingAgents › card.num", box: [0.1, 0.2, 0.3, 0.4], styles: { fontSize: "14px", color: "rgb(1, 2, 3)" }, src: "src/widgets/coding-agents/view.tsx:12" },
        markup: { boxes: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.4 }], arrows: [{ x1: 0.5, y1: 0.5, x2: 0.8, y2: 0.2 }] },
        images: [hashes[1]],
        before: { hash: hashes[0], path: "native" },
      };
      const res = await fetch("/api/qa/notes", { method: "POST", headers, body: JSON.stringify({ module: "CodingAgents", key: "2x4", note }) });
      return { status: res.status, hashes };
    },
    [png(120, 80, 1).toString("base64"), png(90, 60, 2).toString("base64")],
  );
  expect(kept.status).toBe(200);
  // the page reads the store when it opens
  await open(page, qa, "w=CodingAgents&spans=2x4&panel=1920x550/12x12/4,4&sel=CodingAgents@2x4");
  await expect(page.locator("[data-qa2-note-anchor]")).toContainText("CodingAgents › card.num");

  await page.keyboard.press("Shift+C");
  const send = page.locator('[aria-label="Send to agent"]');
  await send.getByRole("textbox", { name: "Message to agent" }).fill("Make the number bigger.");
  // the frame holds a note: the send goes with it, and keeps no second one
  await expect(send.locator("[data-qa2-send-held]")).toContainText("2x4");
  await expect(send.locator("[data-qa2-send-keep]")).toHaveCount(0);
  await send.locator("[data-qa2-send-go]").click();
  await expect(send.locator("[data-qa2-send-said]")).toHaveText("Sent with the note on 2x4 · the agent reads it with qa_inbox");

  const read = await mcp(qa, "qa_inbox");
  expect(read.isError).toBe(false);
  const text = read.content[0].text;
  expect(text).toContain("Make the number bigger.");
  expect(text).toContain("About the note: widget CodingAgents, span 2x4. When it is fixed, propose it with qa_resolve on that widget and span.");
  expect(text).toContain('- CodingAgents 2x4: "The number reads small."');
  expect(text).toContain("anchor: CodingAgents › card.num · box 10% 20% 30% 40% (left, top, width, height) of the frame · src/widgets/coding-agents/view.tsx:12");
  expect(text).toContain("styles: fontSize 14px · color rgb(1, 2, 3)");
  expect(text).toContain("markup (fractions of the frame): a box at 10% 20%, 30% × 40%; an arrow from 50%, 50% to 80%, 20% · before image (native): image 1");
  expect(text).toContain("reference images: reference 1: image 2");
  // each picture is MCP image content, labelled, and the whole answer stays inside the result cap
  const images = read.content.filter((c) => c.type === "image");
  expect(images).toHaveLength(2);
  expect(images.every((i) => i.mimeType === "image/png" && Buffer.from(i.data!, "base64").subarray(1, 4).toString() === "PNG")).toBe(true);
  expect(read.content.filter((c) => c.type === "text" && c.text.startsWith("Image: CodingAgents 2x4:")).map((c) => c.text)).toEqual(["Image: CodingAgents 2x4: before image (native)", "Image: CodingAgents 2x4: reference 1"]);
  expect(read.content.reduce((n, c) => n + (c.text?.length ?? 0) + (c.data?.length ?? 0), 0)).toBeLessThan(64 * 1024 + 4096);
  expect(read.structuredContent).toMatchObject({ notes: [{ widget: "CodingAgents", key: "2x4", note: { anchor: { part: "CodingAgents › card.num" }, images: [kept.hashes[1]] } }] });
  expect((await mcp(qa, "qa_inbox")).content[0].text).toBe("Nothing new from the owner.");
});

test("qa_open moves the page and the strip shows it; qa_check and qa_findings answer from the page's own checks", async ({ page, qa }) => {
  await open(page, qa, "w=Weather&spans=2x2");
  await expect(page.locator("[data-qa2-strip]")).toHaveCount(0);
  const opened = await mcp(qa, "qa_open", { widget: "Clock", canvas: "sizes" });
  expect(opened.isError).toBe(false);
  expect(opened.structuredContent).toMatchObject({ w: "Clock", canvas: "sizes" });
  expect(await page.evaluate(() => window.__qa2!.state())).toMatchObject({ w: "Clock", canvas: "sizes" });
  const strip = page.locator("[data-qa2-strip]");
  await expect(strip).toHaveAttribute("data-qa2-agent", "connected");
  await expect(strip.locator('[data-qa2-activity="qa_open"]')).toHaveText("Agent opened Clock · Sizes");

  const checked = await mcp(qa, "qa_check");
  expect(checked.isError).toBe(false);
  const summary = (checked.structuredContent as { summary: { total: number; byKind: Record<string, number> } }).summary;
  expect(summary.byKind).toHaveProperty("overflow");
  await expect(strip.locator('[data-qa2-activity="qa_check"]')).toHaveText(/^Agent ran checks · \d+ issues?$/);

  const found = await mcp(qa, "qa_findings");
  expect(found.isError).toBe(false);
  expect(found.content[0].text).toMatch(/^Widget QA · Clock · Sizes/);
  expect(Array.isArray(found.structuredContent!.findings)).toBe(true);
  // a widget that is not there is the tool's error
  const bad = await mcp(qa, "qa_open", { widget: "NoSuchWidget" });
  expect(bad.isError).toBe(true);
  expect(bad.content[0].text).toBe("no widget NoSuchWidget");
  const shot = await mcp(qa, "qa_shot");
  expect((shot.structuredContent as { command: string }).command).toContain("node tools/qa/report.mjs --module Clock");
  // a browser tab of the app has no capture: each frame says why, and the command stays (images come from the app's QA window or dev)
  const shots = (shot.structuredContent as { shots: { frameKey: string; none?: string }[] }).shots;
  expect(shots.length).toBeGreaterThan(0);
  expect(shots.every((s) => s.frameKey.startsWith("Clock@") && s.none?.startsWith("no image here"))).toBe(true);
  expect(shot.content.map((c) => c.type)).toEqual(["text"]);
  expect(shot.content[0].text).toContain("no image here");
  const asked = await mcp(qa, "qa_shot", { frames: [shots[0].frameKey] });
  expect((asked.structuredContent as { shots: { frameKey: string }[] }).shots.map((s) => s.frameKey)).toEqual([shots[0].frameKey]);
});

test("qa_resolve shows a proposal on the note's card, and Confirm marks the note fixed", async ({ page, qa }) => {
  const file = path.join(qa.dataDir, "qa-notes.json");
  fs.writeFileSync(file, JSON.stringify({ Clock: { "2x1": "The seconds clip." } }));
  await open(page, qa, "w=Clock&spans=2x1");
  const card = page.locator("li").filter({ has: page.locator("[data-qa2-finding]", { hasText: "The seconds clip." }) });
  await expect(card).toBeVisible();
  const noteId = await card.locator("[data-qa2-finding]").getAttribute("data-qa2-finding");

  const proposed = await mcp(qa, "qa_resolve", { widget: "Clock", span: "2x1", noteId, message: "Seconds hide below 3x1 now." });
  expect(proposed.isError).toBe(false);
  // the page's proof: the note's frame, with why a tab takes no after image, and the diff since the page first read it
  const proof = (proposed.structuredContent as { proof: { frames: { frameKey: string; none?: string }[]; diff: { summary: string } } }).proof;
  expect(proof.frames).toEqual([{ frameKey: "Clock@2x1", none: expect.stringContaining("no image here") }]);
  expect(proof.diff.summary).toContain("no new findings");
  expect(proposed.content[0].text).toContain("Proof: 0 of 1 after images");
  // a proposal writes no note: The agent proposes; the owner confirms in the page
  expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ Clock: { "2x1": "The seconds clip." } });
  await expect(card.locator("[data-qa2-proposal]")).toContainText("Agent says fixed: Seconds hide below 3x1 now.");
  await card.locator('[data-qa2-proposal-action="confirm"]').click();
  await expect(card.locator('[data-qa2-note-action="reopen"]')).toBeVisible();
  await expect(card.locator("[data-qa2-proposal]")).toHaveCount(0);
  expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ Clock: { "2x1": { text: "The seconds clip.", status: "fixed" } } });
});

test("Send keeps the message as a note on the selected frame: a client that reads only the JSON gets it, and the agent can propose it fixed", async ({ page, qa }) => {
  await open(page, qa, "w=Clock&spans=2x1&sel=Clock@2x1");
  await page.keyboard.press("Shift+C");
  const send = page.locator('[aria-label="Send to agent"]');
  await expect(send.locator("[data-qa2-send-keep]")).toBeChecked();
  await send.getByRole("textbox", { name: "Message to agent" }).fill("The seconds clip.");
  await send.locator("[data-qa2-send-go]").click();
  await expect(send.locator("[data-qa2-send-said]")).toContainText("kept as a note");
  expect(JSON.stringify(readNotes(qa).Clock["2x1"])).toContain("The seconds clip.");

  // Some clients show structuredContent in place of the text: the message, the note it names and how to close it are there too
  const read = await mcp(qa, "qa_inbox");
  const json = read.structuredContent as { text: string; items: { text: string; notes: { widget: string; key: string }[] }[] };
  expect(json.items[0].text).toContain("The seconds clip.");
  expect(json.items[0].notes).toEqual([{ widget: "Clock", key: "2x1" }]);
  expect(json.text).toContain("propose it with qa_resolve on that widget and span");
  expect(json.text).toBe(read.content[0].text);

  expect((await mcp(qa, "qa_resolve", { widget: "Clock", span: "2x1", noteId: "n", message: "Seconds hide below 3x1 now." })).isError).toBe(false);
  await page.keyboard.press("Escape");
  const card = noteCard(page, "The seconds clip.");
  await expect(card.locator("[data-qa2-proposal]")).toContainText("Agent says fixed: Seconds hide below 3x1 now.");
  await card.locator('[data-qa2-proposal-action="confirm"]').click();
  await expect(card.locator('[data-qa2-note-action="reopen"]')).toBeVisible();
  expect(JSON.stringify(readNotes(qa).Clock["2x1"])).toContain('"status":"fixed"');
});

/** Writes the scratch server's notes file before the page reads it. */
const writeNotes = (qa: Scratch, notes: Record<string, Record<string, unknown>>) => fs.writeFileSync(path.join(qa.dataDir, "qa-notes.json"), JSON.stringify(notes));
const readNotes = (qa: Scratch) => JSON.parse(fs.readFileSync(path.join(qa.dataDir, "qa-notes.json"), "utf8"));
const noteCard = (page: Page, text: string) => page.locator("li").filter({ has: page.locator("[data-qa2-finding]", { hasText: text }) });

test("qa_check scope all starts Check all and answers at once; qa_findings tells its progress, then its counts", async ({ page, qa }) => {
  test.setTimeout(90_000);
  await open(page, qa, "w=Clock&spans=1x1");
  const started = Date.now();
  const check = await mcp(qa, "qa_check", { scope: "all" });
  expect(Date.now() - started).toBeLessThan(5_000);
  expect(check.isError).toBe(false);
  expect(check.structuredContent).toMatchObject({ scope: "all", started: true });
  await expect(page.locator('[data-qa2-activity="qa_check"]')).toHaveText("Agent started Check all");
  type All = { state: string; running: boolean; done: number; total: number; summary: { total: number } };
  const allNow = async () => ((await mcp(qa, "qa_findings")).structuredContent as { all: All }).all;
  // never a clean finish before it has run: starting or running until every frame has a result
  expect(await allNow()).toMatchObject({ running: true });
  await expect.poll(async () => (await allNow()).state, { timeout: 80_000, intervals: [1000] }).toBe("done");
  const all = await allNow();
  expect(all.total).toBeGreaterThan(0);
  expect(all.done).toBe(all.total);
  expect(all.summary.total).toBe(await page.evaluate(() => window.__qa2!.findings().length));
  // another Panel is a scope Check all did not check: its run no longer reads as done
  expect((await mcp(qa, "qa_open", { panel: "1024x600/12x6" })).isError).toBe(false);
  expect(await allNow()).toMatchObject({ state: "idle", running: false, done: 0, total: 0 });
});

test("a proposal off screen is listed in the strip and goes to its note; Reject keeps the note open", async ({ page, qa }) => {
  writeNotes(qa, { Weather: { "2x2": "The rows are cut." } });
  await open(page, qa, "w=Clock&spans=2x2");
  expect((await mcp(qa, "qa_resolve", { widget: "Weather", span: "2x2", noteId: "n", message: "Rows wrap now." })).isError).toBe(false);
  const go = page.locator('[data-qa2-proposal-go="Weather 2x2"]');
  await expect(page.locator("[data-qa2-proposals]")).toHaveAttribute("data-qa2-proposals", "1");
  await go.click();
  expect(await page.evaluate(() => window.__qa2!.state())).toMatchObject({ w: "Weather", sel: "Weather@2x2" });
  // a proposal click opens the agent tab, where the proposal is, with its proof and Confirm and Reject
  const proposal = page.locator("[data-qa2-agent-proposal] [data-qa2-proposal]");
  await expect(proposal).toContainText("Agent says fixed: Rows wrap now.");
  await proposal.locator('[data-qa2-proposal-action="reject"]').click();
  await expect(proposal).toHaveCount(0);
  await expect(page.locator("[data-qa2-proposals]")).toHaveCount(0);
  await page.getByRole("tab", { name: /^Findings/ }).click();
  const card = noteCard(page, "The rows are cut.");
  await expect(card.locator('[data-qa2-note-action="fixed"]')).toBeVisible();
  expect(readNotes(qa)).toEqual({ Weather: { "2x2": "The rows are cut." } });

  // a proposal on a note with no card here is rejected from the strip itself
  await page.evaluate(() => window.__qa2!.set({ w: "Clock" }));
  await mcp(qa, "qa_resolve", { widget: "Weather", span: "2x2", noteId: "n", message: "Again." });
  await page.locator('[data-qa2-proposal-reject="Weather 2x2"]').click();
  await expect(page.locator("[data-qa2-proposals]")).toHaveCount(0);
  // one whose note the owner marks fixed by hand goes on its own
  await mcp(qa, "qa_resolve", { widget: "Weather", span: "2x2", noteId: "n", message: "Once more." });
  await expect(page.locator("[data-qa2-proposals]")).toHaveAttribute("data-qa2-proposals", "1");
  await page.evaluate(() => window.__qa2!.set({ w: "Weather" }));
  await card.locator('[data-qa2-note-action="fixed"]').click();
  await expect(page.locator("[data-qa2-proposals]")).toHaveCount(0);
  expect(readNotes(qa)).toEqual({ Weather: { "2x2": { text: "The rows are cut.", status: "fixed" } } });
});

test("the answer to Reject takes away that proposal only, not one that came before the answer", async ({ page, qa }) => {
  writeNotes(qa, { Weather: { "2x2": "The rows are cut." } });
  await open(page, qa, "w=Clock&spans=2x2");
  const count = page.locator("[data-qa2-proposals]");
  // The server has settled it and told the page's stream; the answer itself is slow. (Held in the page: the server takes a settle from it only.)
  await page.evaluate(() => {
    const send = window.fetch;
    const held = new Promise<void>((resolve) => ((window as unknown as { __release: () => void }).__release = resolve));
    window.fetch = async (input, init) => {
      const answer = await send(input, init);
      if (init?.method === "POST" && String(input).endsWith("/api/qa/proposals")) await held;
      return answer;
    };
  });
  await mcp(qa, "qa_resolve", { widget: "Weather", span: "2x2", noteId: "n", message: "Rows wrap now." });
  await page.locator('[data-qa2-proposal-reject="Weather 2x2"]').click();
  await expect(count).toHaveCount(0);
  await mcp(qa, "qa_resolve", { widget: "Weather", span: "2x2", noteId: "n", message: "Again." });
  await expect(count).toHaveAttribute("data-qa2-proposals", "1");
  await page.evaluate(() => (window as unknown as { __release: () => void }).__release());
  await expect(page.getByText("Kept Weather 2x2 open.")).toBeVisible();
  await expect(count).toHaveAttribute("data-qa2-proposals", "1");
});

test("a note rewritten after the proposal: Confirm is refused, and once the page has the new note the proposal shows stale", async ({ page, qa }) => {
  writeNotes(qa, { Clock: { "2x1": "The seconds clip." } });
  await open(page, qa, "w=Clock&spans=2x1");
  await mcp(qa, "qa_resolve", { widget: "Clock", span: "2x1", noteId: "n", message: "Seconds hide below 3x1 now." });
  // the owner's rewrite lands in the store another way (as another tab would write it) before this page's store hears of it
  const rewrite = await page.evaluate(async () => (await fetch("/api/qa/notes", { method: "POST", headers: { "Content-Type": "application/json", "X-QA-Notes": "1" }, body: JSON.stringify({ module: "Clock", key: "2x1", note: "The date wraps." }) })).status);
  expect(rewrite).toBe(200);
  const card = noteCard(page, "The seconds clip.");
  await card.locator('[data-qa2-proposal-action="confirm"]').click();
  await expect(page.locator("[data-qa2-notice]")).toContainText("changed after the agent proposed it fixed");
  expect(readNotes(qa)).toEqual({ Clock: { "2x1": "The date wraps." } });
  await page.reload();
  await page.waitForFunction(() => window.__qa2);
  const stale = noteCard(page, "The date wraps.").locator("[data-qa2-proposal]");
  await expect(stale).toHaveAttribute("data-qa2-stale", "");
  await expect(stale.locator('[data-qa2-proposal-action="confirm"]')).toBeDisabled();
});

test("qa_open with other data answers first, then the page loads again on it and its relay comes back", async ({ page, qa }) => {
  await open(page, qa, "w=Clock&spans=2x1");
  const opened = await mcp(qa, "qa_open", { data: "stress" });
  expect(opened.isError).toBe(false);
  expect(opened.structuredContent).toMatchObject({ data: "stress", reloading: true });
  await page.waitForURL(/data=stress/);
  await page.waitForFunction(() => window.__qa2?.state().data === "stress");
  await expect(page.locator("[data-qa2-relay]")).toHaveAttribute("data-qa2-relay", "open");
  expect((await mcp(qa, "qa_open", { widget: "Weather" })).structuredContent).toMatchObject({ w: "Weather", data: "stress" });
});
